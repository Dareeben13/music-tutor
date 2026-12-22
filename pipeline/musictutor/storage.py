"""Where an uploaded clip and everything derived from it live in storage.

Every path starts with the owner's user id, because the storage policies in
`supabase/migrations/0001_jobs.sql` compare the first folder of the object name
against `auth.uid()`. A path built any other way is one the browser cannot read
back, so the layout is not a convention here, it is the access rule.

The browser never chooses a path. It sends a filename, `create_job` keeps the
extension and builds the rest, so a caller cannot write outside their own folder
or name a file anything the rest of the pipeline has to defend against.
"""

from __future__ import annotations

import re
from pathlib import PurePosixPath

BUCKET = "media"

# What we accept from an upload. A song is as useful as a video of someone
# playing, so audio is in. Anything not on the list is refused by extension
# alone, before a byte is read: cheap, and it keeps ffmpeg away from surprises.
VIDEO_SUFFIXES = frozenset({".mp4", ".mov", ".m4v", ".webm", ".mkv", ".avi"})
AUDIO_SUFFIXES = frozenset({".wav", ".mp3", ".m4a", ".aac", ".flac", ".ogg", ".opus"})
ALLOWED_SUFFIXES = VIDEO_SUFFIXES | AUDIO_SUFFIXES

# Job and user ids are Postgres uuids. Matching the shape here means a path is
# never assembled out of whatever arrived in a request body.
_UUID = re.compile(
    r"\A[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\Z",
    re.IGNORECASE,
)


class UnsupportedMedia(Exception):
    """The upload's extension is not one we can read."""


def is_id(value: str) -> bool:
    """True if `value` is shaped like the uuids Postgres hands out."""
    return bool(_UUID.match(value))


def suffix_for(filename: str) -> str:
    """The lowercased extension to store an upload under.

    Raises `UnsupportedMedia` for anything off the allowlist, which also
    disposes of names with no extension, with a trailing dot, or with a
    directory separator smuggled into them.
    """
    suffix = PurePosixPath(filename.strip()).suffix.lower()
    if suffix not in ALLOWED_SUFFIXES:
        raise UnsupportedMedia(f"cannot read {suffix or 'a file with no extension'}")
    return suffix


def job_prefix(user_id: str, job_id: str) -> str:
    """The folder holding one job's files. Everything else hangs off this."""
    if not is_id(user_id) or not is_id(job_id):
        raise ValueError("job_prefix needs two uuids")
    return f"{user_id}/{job_id}"


def source_path(user_id: str, job_id: str, suffix: str) -> str:
    """The upload itself, exactly as it arrived."""
    if suffix not in ALLOWED_SUFFIXES:
        raise UnsupportedMedia(f"cannot read {suffix!r}")
    return f"{job_prefix(user_id, job_id)}/source{suffix}"


def audio_path(user_id: str, job_id: str) -> str:
    """The audio ffmpeg pulled out of the upload. Always wav (DAR-6)."""
    return f"{job_prefix(user_id, job_id)}/audio.wav"


def stem_path(user_id: str, job_id: str, stem: str) -> str:
    """One separated part, named for its instrument (DAR-7)."""
    if not stem.isalnum():
        raise ValueError(f"stem names come from the model, not from input: {stem!r}")
    return f"{job_prefix(user_id, job_id)}/stems/{stem}.wav"


def notes_path(user_id: str, job_id: str) -> str:
    """The transcription itself, which is the canonical one (DAR-9)."""
    return f"{job_prefix(user_id, job_id)}/notes.json"


def midi_path(user_id: str, job_id: str) -> str:
    """The same notes as a MIDI file, for players and editors to open.

    Written beside the JSON rather than instead of it. Nothing in the pipeline
    reads it back: MIDI has nowhere to put a per-note confidence, which is the
    one thing the correction screen and the tutor both need.
    """
    return f"{job_prefix(user_id, job_id)}/notes.mid"


def tab_path(user_id: str, job_id: str) -> str:
    """The arrangement: every note with a string and a fret on it (DAR-10).

    Beside notes.json rather than inside it. The two answer different questions
    and a correction to either re-runs a different stage: editing a note is a
    new arrangement, changing the tuning is a new arrangement, and neither is a
    new transcription. Keeping them apart is what lets the arranger run again
    without the model running again.
    """
    return f"{job_prefix(user_id, job_id)}/tab.json"


def owned_by(path: str, user_id: str) -> bool:
    """True if `path` sits in `user_id`'s folder.

    The pipeline reads `jobs.source_path` back out of the database and hands it
    to storage. This is the check that it still points where it should, so a row
    edited by any means cannot aim a download at another account's files.
    """
    head, _, rest = path.partition("/")
    return bool(rest) and head == user_id
