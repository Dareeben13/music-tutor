"""Getting a job moving again after a stage stopped without saying so.

A stage that raises writes `failed` and a reason a person can read. A stage
whose container is killed writes nothing at all: Modal preempts it, the timeout
fires, the machine goes away, or `modal serve` notices a file change and
reloads. The process is gone before any `except` runs, so the row still says
`separating` while nothing is separating anything. It will say that forever.

Two questions have to be answered to fix one of those, and they are different
questions:

  Which stage should run now?  From the outputs that exist, never from the
  status. A status is what a container last managed to write; the outputs are
  what actually happened. `next_stage` below is the same rule the web applies
  in fromRow.ts to decide which stage a failed job stopped in.

  Is it safe to start it?  A stage that is genuinely still working must not be
  started a second time. There is no way to ask Modal from here whether a
  container is alive, so this goes on the clock: a stage that has not touched
  the row in several times as long as it has ever taken is presumed dead.

What this costs when the guess is wrong is worth saying plainly. Two containers
on the same stage both read the same input and write the same output to the
same path, so the row ends up where it was going anyway and the bill is for one
wasted container. The alternative to guessing is storing Modal's call id on the
row and cancelling it before a retry, which is the right fix and a bigger one.
"""

from __future__ import annotations

from collections.abc import Mapping


# Roughly how long each stage takes, for a clip of `duration_sec`. The web has
# the same numbers in stageSeconds (web/src/lib/pipeline/fromRow.ts) and the two
# have to agree: the screen offers the retry this module decides whether to
# accept, and a screen offering a button that is always refused is worse than no
# button. `separate` is measured, from the DAR-3 spike. The rest are estimates.
def stage_seconds(duration_sec: float, stage: str) -> float:
    clip = max(5.0, duration_sec)
    return {
        "extract": 6 + clip / 20,
        "separate": 20 + clip / 8,
        "transcribe": 8 + clip / 6,
        "arrange": 4.0,
    }[stage]


# How far past the estimate a stage goes before it is presumed dead.
#
# Three times, which sounds generous until you remember what the estimate is
# for: moving a progress bar. A stage running at three times its estimate is not
# slow, it is a stage whose container is not there.
OVERRUN = 3.0

# On top of that, flat, because none of the estimates include getting a
# container in the first place. A cold start that has to pull the GPU image is
# minutes, and a stage wrongly declared dead while its image is still coming
# down the wire would retry into exactly the same wait.
COLD_START_SECONDS = 180.0


def patience(duration_sec: float, stage: str) -> float:
    """Seconds of silence before `stage` is presumed to have died."""
    return stage_seconds(duration_sec, stage) * OVERRUN + COLD_START_SECONDS


# Which stage a job in each status is waiting on. A status not in here is one
# where nothing is supposed to be running: `awaiting_pick` waits on a person and
# can sit for a week, and `ready` is finished.
#
# The waiting statuses are in here with the stage that comes next, not the one
# that just finished. `extracted` means a job has its audio and something should
# have picked it up; a job sitting there is a spawn that went missing, which is
# the same failure as a container that died, one step earlier.
WATCHED: Mapping[str, str] = {
    "uploaded": "extract",
    "extracting": "extract",
    "extracted": "separate",
    "separating": "separate",
    "transcribing": "transcribe",
    "transcribed": "arrange",
    "arranging": "arrange",
}

# What the row has to say for a stage to pick the job up. Each stage checks this
# itself and quits if it does not match, which is what stops two containers
# working the same job: the status is the lock, so a retry has to hand the lock
# back before it spawns anything.
#
# They are not all the status before the stage. `extract_audio` takes a job in
# any state, because `start_job` has already decided; `separate_stems` claims
# `extracted` and moves it on itself, and `arrange_notes` claims `transcribed`
# the same way; `transcribe_stem` is handed a job already moved on by
# `/pick_stem`, because a learner who has picked should not watch a screen still
# asking them to pick.
CLAIM_STATUS: Mapping[str, str] = {
    "extract": "extracting",
    "separate": "extracted",
    "transcribe": "transcribing",
    "arrange": "transcribed",
}


def next_stage(job: Mapping) -> str | None:
    """Which stage should run now, read from the outputs that exist.

    None for the two jobs with nothing to run: one that has been split and not
    picked from is waiting on a person, and no amount of retrying is going to
    choose a part, and one with an arrangement has been all the way through.
    The caller can tell those apart by whether a part was picked.
    """
    if not job.get("audio_path"):
        return "extract"
    if not job.get("stem_paths"):
        return "separate"
    if not job.get("picked_stem"):
        return None
    if not job.get("transcription"):
        return "transcribe"
    if not job.get("arrangement"):
        return "arrange"
    return None


def input_path(job: Mapping, stage: str) -> str:
    """The object a stage reads, so a retry can check it is still there.

    Returns "" when the row does not name one, which is itself an answer: a
    stage with no input to read is not a stage that can be run again.
    """
    if stage == "extract":
        return job.get("source_path") or ""
    if stage == "separate":
        return job.get("audio_path") or ""
    if stage == "transcribe":
        picked = job.get("picked_stem") or ""
        stem = (job.get("stem_paths") or {}).get(picked) or {}
        return stem.get("path") or ""
    if stage == "arrange":
        return (job.get("transcription") or {}).get("notes_path") or ""
    return ""


def stalled_for(job: Mapping, *, silent_seconds: float) -> str | None:
    """The stage this job is stuck in, or None if it is not stuck.

    `silent_seconds` is how long the row has gone without being written to,
    which the caller works out from `updated_at` rather than this module, so
    that nothing here has to agree with anyone about clocks.
    """
    stage = WATCHED.get(job.get("status") or "")
    if stage is None:
        return None
    duration = float(job.get("duration_sec") or 0)
    return stage if silent_seconds > patience(duration, stage) else None
