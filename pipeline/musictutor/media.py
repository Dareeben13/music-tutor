"""Reading an upload with ffmpeg: what to ask it, and what to accept back.

The commands are built as argument lists and never as shell strings, so a
filename can never be read as part of a command. Nothing here runs anything:
these are the pure pieces, which is what makes them testable without ffmpeg.

The audio we hand to the rest of the pipeline is 44.1 kHz stereo 16-bit wav,
which is what the DAR-3 spike fed Demucs and so what DAR-28's accuracy figures
were measured on. Changing it means those numbers no longer describe us.
"""

from __future__ import annotations

import json
from dataclasses import dataclass

SAMPLE_RATE = 44100
CHANNELS = 2

# The upload screen asks for 30 seconds to 5 minutes. Five minutes is the real
# ceiling: separation and transcription both cost GPU time per second of audio,
# and nobody learns a solo longer than that in one sitting. The floor is far
# below 30 seconds on purpose, because a 12-second phrase is a perfectly good
# thing to want taught and the copy is guidance, not a rule worth enforcing.
MIN_SECONDS = 5.0
MAX_SECONDS = 300.0


class UnreadableMedia(Exception):
    """ffmpeg could make nothing of the upload, or it holds no audio."""


class WrongLength(Exception):
    """The upload is outside the length the pipeline will take on."""


@dataclass(frozen=True)
class Probe:
    """What ffprobe found in an upload."""

    duration_seconds: float
    has_audio: bool


def probe_command(path: str) -> list[str]:
    """Ask ffprobe for the length and the kind of each stream, as JSON."""
    return [
        "ffprobe",
        "-v",
        "error",
        "-show_entries",
        "format=duration:stream=codec_type",
        "-of",
        "json",
        "-i",
        path,
    ]


def parse_probe(stdout: str) -> Probe:
    """Read ffprobe's JSON. Raises `UnreadableMedia` if it says nothing useful.

    A missing or unparseable duration is the same answer as a refusal: we cannot
    tell how long this is, so we will not spend a GPU finding out.
    """
    try:
        report = json.loads(stdout)
    except json.JSONDecodeError as exc:
        raise UnreadableMedia("ffprobe returned no JSON") from exc

    if not isinstance(report, dict):
        raise UnreadableMedia("ffprobe returned no report")

    streams = report.get("streams") or []
    has_audio = any(
        isinstance(s, dict) and s.get("codec_type") == "audio" for s in streams
    )

    raw = (report.get("format") or {}).get("duration")
    try:
        duration = float(raw)
    except (TypeError, ValueError) as exc:
        raise UnreadableMedia("ffprobe reported no duration") from exc
    if duration <= 0:
        raise UnreadableMedia("ffprobe reported a duration of zero")

    return Probe(duration_seconds=duration, has_audio=has_audio)


def check_probe(probe: Probe) -> None:
    """Raise if this upload is not something the pipeline should take on."""
    if not probe.has_audio:
        raise UnreadableMedia("this file has no audio track")
    if probe.duration_seconds < MIN_SECONDS:
        raise WrongLength(f"too short to teach from, {probe.duration_seconds:.0f}s")
    if probe.duration_seconds > MAX_SECONDS:
        raise WrongLength(
            f"{probe.duration_seconds / 60:.0f} minutes long, the limit is "
            f"{MAX_SECONDS / 60:.0f}"
        )


def extract_audio_command(src: str, dst: str) -> list[str]:
    """Pull the audio out of an upload and write it as wav.

    `-nostdin` matters: without it ffmpeg can swallow the parent process's stdin
    and hang a container that nobody is watching.
    """
    return [
        "ffmpeg",
        "-nostdin",
        "-v",
        "error",
        "-y",
        "-i",
        src,
        "-vn",
        "-ac",
        str(CHANNELS),
        "-ar",
        str(SAMPLE_RATE),
        "-c:a",
        "pcm_s16le",
        dst,
    ]
