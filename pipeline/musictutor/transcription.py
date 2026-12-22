"""Turning one picked stem into the notes everything downstream reads.

Basic Pitch hands back a tuple per note. What the arranger, the correction
screen and the tutor all read is a JSON document, and this module is the
translation between them. The JSON is the canonical form of a transcription
(DAR-9): the MIDI file beside it is for players and editors, and nothing in
this product reads it back.

Nothing here runs the model. That happens in `musictutor.app`, inside a
container with basic-pitch installed, so the shaping of its output can be
tested without a 200 MB dependency in the room.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping

# Settled by the DAR-3 spike and confirmed by ear on 2026-12-16. Every value is
# at or above Basic Pitch's own default, so each can only remove notes:
#
#   onset 0.6    default 0.5, so an onset needs more evidence to count
#   frame 0.4    default 0.3, so a note has to stay audible to survive
#
# The length floor is left at Basic Pitch's default on purpose. The spike's
# `strict` setting raised it to 190 ms, which measured better and was then
# heard dropping real playing: median note length on the test clips is 220 ms
# and the busiest of them plays every 139 ms. The frequency window is a guitar's
# range, give or take: 60 Hz sits just under B1, the low string on a seven
# string, and 1400 Hz just over the 24th fret of the high E. A note an octave
# below the low string is not a quiet note, it is a wrong one.
#
# See docs/dar3-transcription-spike.md before changing any of these.
PARAMS = {
    "onset_threshold": 0.6,
    "frame_threshold": 0.4,
    "minimum_note_length": 127.7,
    "minimum_frequency": 60.0,
    "maximum_frequency": 1400.0,
}

# Which model produced a transcription, recorded in the file. A later run with
# different weights has to be told apart from this one, and a note list with no
# provenance is a note list nobody can check.
MODEL = "basic-pitch-icassp-2022"

# Times and confidences to a tenth of a millisecond. Further than that is noise
# from a model that reads audio in frames of about 11 ms, and every digit is
# paid for in a file the browser downloads.
PLACES = 4


def note_list(raw: Iterable[tuple]) -> list[dict]:
    """Basic Pitch's note tuples as the records that go in the JSON.

    Each tuple is (onset, offset, midi pitch, confidence, bends), where bends
    is one value per analysis frame of the note in Basic Pitch's own units, or
    absent when the model was asked not to produce them.

    Sorted by onset and then by pitch, which makes two runs of the same stem
    comparable line by line. Basic Pitch's own order is the order its decoder
    happened to find the notes in.
    """
    notes = []
    for onset, offset, pitch, confidence, *rest in raw:
        duration = float(offset) - float(onset)
        # A note that ends before it starts is not a quiet note or a short one,
        # it is a decoder that disagreed with itself. Keeping it would put a
        # negative duration in front of an arranger that has no answer for one.
        if duration <= 0:
            continue
        notes.append(
            {
                "pitch": int(pitch),
                "onset": round(float(onset), PLACES),
                "duration": round(duration, PLACES),
                "confidence": round(float(confidence), PLACES),
                "bend": [int(value) for value in (rest[0] or ())] if rest else [],
            }
        )
    notes.sort(key=lambda note: (note["onset"], note["pitch"]))
    return notes


def document(notes: list[dict], *, stem: str, params: Mapping | None = None) -> dict:
    """The whole transcription file: the notes, and what produced them.

    An object rather than a bare array because the settings matter as much as
    the notes do. The spike changed thresholds four times and the only way to
    tell two note lists apart afterwards was to remember which run wrote which
    file. A transcription that cannot say how it was made cannot be argued with.
    """
    return {
        "model": MODEL,
        "params": dict(PARAMS if params is None else params),
        "stem": stem,
        "notes": notes,
    }


def summarise(notes: list[dict], *, notes_path: str, midi_path: str) -> dict:
    """What the job row carries about a transcription.

    Only the paths and a count. The notes themselves stay in storage: the row
    is re-read every couple of seconds while a job is running, and a busy solo
    is a few hundred kilobytes of note data to send down the wire each time for
    a screen that wants to know one number.
    """
    return {
        "notes_path": notes_path,
        "midi_path": midi_path,
        "note_count": len(notes),
    }
