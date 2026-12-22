"""Writes tab.json, the fixture the web player is tested against.

Run from the pipeline directory:

    .venv/bin/python tests/fixtures/make_tab.py

The two halves of this pipeline are written in different languages and ship
separately, so the only thing keeping them agreeing about the tab file is that
one of them reads a file the other one wrote. This makes that file. The web
side reads it in web/src/lib/lesson/realTab.test.ts, and a field renamed here
fails there rather than on a learner's screen.

The notes are written out by hand rather than generated, because the fixture is
only worth having if it makes the arranger do every interesting thing it can
do. A random walk was the first attempt and it never left the first four frets,
so it proved the field names and nothing else. This one moves the hand between
two positions, holds a chord, bends a note, and hands over three notes that
cannot be played, one for each reason the arranger has for saying no.

Deterministic, so regenerating it is a no-op unless the arranger's output has
actually changed, and then the diff says what moved.
"""

import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2]))

from musictutor import arrangement, phrasing

STEP_SEC = 0.25
NOTE_SEC = 0.22

# A minor pentatonic, box 1 at the 5th fret, up and back down. Every guitarist
# alive plays this in one hand position, which is the claim DAR-10 is really
# about.
BOX_ONE = [57, 60, 62, 64, 67, 69, 72, 69, 67, 64, 62, 60, 57]
# Then up to box 2 at the 8th, which the hand has to move for.
BOX_TWO = [69, 72, 74, 76, 79, 81, 79, 76]
# An open E major: a bare E, its octave and its double octave are three of its
# six notes, so this is the shape that proves the octave rule does not gut a
# chord.
OPEN_E = [40, 47, 52, 56, 59, 64]
# A rising pitch contour, in thirds of a semitone, which is what Basic Pitch
# hands back and what merge_bends reads. Six thirds is two semitones.
BEND = [0, 1, 3, 4, 6, 6]


def note(pitch: int, onset: float, *, confidence: float = 0.9, bend: list[int] | None = None) -> dict:
    return {
        "pitch": pitch,
        "onset": round(onset, 4),
        "duration": NOTE_SEC,
        "confidence": confidence,
        "bend": list(bend or ()),
    }


def notes() -> list[dict]:
    out: list[dict] = []
    at = 0.0

    for pitch in BOX_ONE:
        # One note in each phrase is left unsure, so the player has a dashed
        # ring to draw and DAR-18 has something to correct.
        out.append(note(pitch, at, confidence=0.55 if pitch == 67 else 0.93))
        at += STEP_SEC

    at += STEP_SEC
    for pitch in BOX_TWO:
        out.append(note(pitch, at))
        at += STEP_SEC

    # A bend: the note's own pitch climbs two semitones into the one after it,
    # and the arranger folds the pair into one pluck.
    at += STEP_SEC
    out.append(note(76, at, bend=BEND))
    out.append(note(78, at + NOTE_SEC))
    at += STEP_SEC * 2

    # The chord, struck together.
    at += STEP_SEC
    for i, pitch in enumerate(OPEN_E):
        out.append(note(pitch, at + i * 0.004, confidence=0.88))
    at += STEP_SEC * 3

    # One of each thing the arranger refuses, so every reason the player can
    # print has a note behind it in the fixture.
    out.append(note(35, at))  # below the low E: out_of_range
    at += STEP_SEC
    out.append(note(69, at))  # a note and its own octave, alone: octave_double
    out.append(note(81, at + 0.004))
    at += STEP_SEC
    # Seven notes at once, which is one more than a guitar has strings.
    for i, pitch in enumerate([52, 55, 59, 62, 64, 67, 71]):
        out.append(note(pitch, at + i * 0.004, confidence=0.9 - i * 0.02))

    out.sort(key=lambda n: (n["onset"], -n["pitch"]))
    return out


def main() -> None:
    placed, dropped, shifts = arrangement.arrange(notes())
    found = phrasing.phrases(placed)
    document = arrangement.document(
        placed, dropped, stem="guitar", shifts=shifts, phrases=found
    )
    path = pathlib.Path(__file__).with_name("tab.json")
    path.write_text(json.dumps(document, indent=1, sort_keys=True) + "\n")
    reasons = sorted({n["reason"] for n in dropped})
    print(f"{len(placed)} notes, {len(dropped)} dropped {reasons}, {shifts} shifts -> {path}")
    print(f"{len(found)} phrases: " + ", ".join(f"{p['count']}n {p['band']}" for p in found))


if __name__ == "__main__":
    main()
