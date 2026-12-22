"""Turning one job's audio into the parts a learner picks from.

The separator hands back a waveform per source. What the picker screen needs is
smaller and different: a name, a loudness, and ninety bars to draw. This module
is the translation, kept apart from `musictutor.app` so it can be tested without
torch in the room.

Nothing here does arithmetic on audio. The container does the work that has to
run over millions of samples, because torch does it on the GPU in one pass, and
hands the results down as two small mappings. This module decides what becomes a
stem, what gets thrown away, and what the row ends up saying. It also writes the
stem files, but only in the sense that it puts a header on bytes it never looks
at.
"""

from __future__ import annotations

import math
import wave
from collections.abc import Mapping, Sequence
from pathlib import Path

from musictutor import storage

# Six stems rather than four, settled by the DAR-3 spike: htdemucs puts the
# guitar in `other` along with the keys, and on a clip where the guitar is
# buried the two models disagree about the notes by a factor of nine. See
# docs/dar3-transcription-spike.md. The weights are research-licensed, which is
# a problem for a paid product and not for a private prototype (DAR-26).
MODEL = "htdemucs_6s"

# How many bars the picker draws per part, from web/src/lib/pipeline/synth.ts.
# The two have to agree: the screen draws whatever arrives, so a different
# number here is a waveform at the wrong resolution rather than an error.
WAVE_BARS = 90

# Quieter than this and the part is not in the clip at all. Demucs always
# returns all six sources, so a solo guitar recording comes back with a `vocals`
# stem made of rounding noise. Storing and listing those would mean a picker
# offering six parts of which four are silence, and six uploads to pay for.
#
# -60 dBFS is roughly a thousandth of full scale: inaudible on anything, and far
# below the quietest real part in the spike's seven clips.
SILENCE_DB = -60.0

# What `rms_db` says when a stem is digitally silent. log10(0) has no answer and
# a float that deep is not worth carrying around.
FLOOR_DB = -120.0


def to_db(rms: float) -> float:
    """One linear RMS reading as dBFS, rounded to a tenth."""
    if rms <= 0 or not math.isfinite(rms):
        return FLOOR_DB
    return max(FLOOR_DB, round(20 * math.log10(rms), 1))


def write_wav(path: Path, frames: bytes, *, channels: int, samplerate: int) -> None:
    """Write 16-bit PCM frames out as a wav file.

    Demucs saves stems by calling `torchaudio.save`, which in recent versions
    passes the writing on to torchcodec and raises ImportError when that package
    is not installed. Installing it would mean another wheel pinned to both
    torch's version and the image's ffmpeg, in order to produce a file the
    standard library can write in four lines. Sixteen-bit PCM is the most
    boring format there is, so the stems no longer depend on which backend
    torchaudio prefers this year.

    `frames` is interleaved and little-endian, which is the layout wav wants.
    Nothing here looks at it: the arithmetic that produces it runs in
    `musictutor.app`, on the GPU, millions of samples at a time.
    """
    with wave.open(str(path), "wb") as out:
        out.setnchannels(channels)
        out.setsampwidth(2)
        out.setframerate(samplerate)
        out.writeframes(frames)


def summarise(
    *,
    user_id: str,
    job_id: str,
    rms: Mapping[str, float],
    bars: Mapping[str, Sequence[float]],
) -> dict[str, dict]:
    """Build the `stem_paths` value for one job, dropping the silent parts.

    `rms` is the whole-stem reading per source and `bars` is the same reading
    taken WAVE_BARS times across it, both linear rather than in dB. The result
    is what goes in the jsonb column, keyed by the source name the model used:

        {"guitar": {"path": ..., "rms_db": -17.2, "waveform": [0.0, ...]}}

    Returning the paths of only the parts worth keeping is deliberate: the
    caller uploads exactly what is in here, so there is one decision about which
    stems exist rather than two that can drift.
    """
    keeping = sorted(source for source in rms if to_db(rms[source]) > SILENCE_DB)

    # Scaled so the loudest bar of any kept part is 1, rather than per part.
    # Shared scaling is what makes the picker readable: a quiet part has to look
    # quiet next to a loud one, and a part normalised on its own looks as full as
    # the lead guitar no matter how little is in it.
    loudest = max((max(bars.get(s, [0.0]), default=0.0) for s in keeping), default=0.0)
    scale = 1 / loudest if loudest > 0 else 0.0

    report: dict[str, dict] = {}
    for source in keeping:
        report[source] = {
            # Raises on a source name that is not alphanumeric. The names come
            # from the model rather than from a request, so this is a guard
            # against a future model with a dot in a stem name, not against input.
            "path": storage.stem_path(user_id, job_id, source),
            "rms_db": to_db(rms[source]),
            "waveform": _waveform(bars.get(source, ()), scale),
        }
    return report


def _waveform(values: Sequence[float], scale: float) -> list[float]:
    """One part's bars, scaled and trimmed to the width the picker draws.

    Padded rather than raising if the container sent fewer bars than expected,
    which happens when a clip is shorter than WAVE_BARS samples. A short
    waveform would make the screen draw a part of a shape and look broken.
    """
    scaled = [round(min(1.0, max(0.0, v * scale)), 3) for v in values[:WAVE_BARS]]
    return scaled + [0.0] * (WAVE_BARS - len(scaled))
