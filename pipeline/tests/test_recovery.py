"""Deciding a stage died, and which one to run again."""

import pytest

from musictutor import recovery
from musictutor.recovery import CLAIM_STATUS, WATCHED, input_path, next_stage, patience, stalled_for

USER = "11111111-1111-4111-8111-111111111111"
JOB = "22222222-2222-4222-8222-222222222222"


def job(**overrides):
    """A job with every output present. Tests take away what they are about."""
    full = {
        "status": "ready",
        "duration_sec": "60.00",
        "source_path": f"{USER}/{JOB}/source.mp4",
        "audio_path": f"{USER}/{JOB}/audio.wav",
        "stem_paths": {"guitar": {"path": f"{USER}/{JOB}/stems/guitar.wav"}},
        "picked_stem": "guitar",
        "transcription": {"note_count": 12},
    }
    return {**full, **overrides}


# ---- which stage should run ----


def test_the_first_missing_output_is_the_stage_to_run():
    assert next_stage(job(audio_path=None)) == "extract"
    assert next_stage(job(stem_paths=None)) == "separate"
    assert next_stage(job(transcription=None)) == "transcribe"


def test_a_job_with_everything_wants_the_stage_after_the_last_one():
    assert next_stage(job()) == "arrange"


def test_a_split_clip_with_no_pick_is_waiting_on_a_person():
    """Not a stage to re-run. No amount of retrying chooses a part."""
    assert next_stage(job(picked_stem=None, transcription=None)) is None


def test_the_stage_is_read_from_outputs_and_not_from_status():
    """A status is what a container managed to write. Outputs are what happened."""
    lying = job(status="ready", stem_paths=None, transcription=None)
    assert next_stage(lying) == "separate"


# ---- when a stage is presumed dead ----


@pytest.mark.parametrize("stage", ["extract", "separate", "transcribe"])
def test_patience_is_longer_than_the_work_could_take(stage):
    assert patience(300, stage) > recovery.stage_seconds(300, stage)


def test_patience_grows_with_the_clip():
    assert patience(300, "separate") > patience(10, "separate")


def test_patience_covers_a_cold_start_even_for_the_shortest_clip():
    """A stage declared dead while its image is still downloading would retry
    into the same wait, and the retry would be the one that gets blamed."""
    assert patience(0, "separate") >= recovery.COLD_START_SECONDS


def test_a_stage_that_just_wrote_is_not_stalled():
    assert stalled_for(job(status="separating"), silent_seconds=1) is None


def test_a_silent_stage_is_named():
    assert stalled_for(job(status="separating"), silent_seconds=10_000) == "separate"


@pytest.mark.parametrize("status", ["awaiting_pick", "ready", "failed"])
def test_a_job_that_is_not_working_never_stalls(status):
    """Waiting on a person is not being stuck, however long it goes on."""
    assert stalled_for(job(status=status), silent_seconds=10_000_000) is None


@pytest.mark.parametrize(
    ("status", "stage"), [("extracted", "separate"), ("transcribed", "arrange")]
)
def test_a_job_queued_for_a_stage_can_stall_too(status, stage):
    """`extracted` means something should have picked this up and did not, and
    `transcribed` is the same failure one stage later: both are a job sitting
    with its input ready and nothing coming for it."""
    assert stalled_for(job(status=status), silent_seconds=10_000) == stage


def test_a_row_with_no_duration_still_gets_a_verdict():
    """duration_sec is null until extraction writes it, and the stage before
    that is exactly one that can die."""
    assert stalled_for(job(status="extracting", duration_sec=None), silent_seconds=10_000)


# ---- what a stage reads ----


def test_each_stage_names_the_object_it_reads():
    assert input_path(job(), "extract") == f"{USER}/{JOB}/source.mp4"
    assert input_path(job(), "separate") == f"{USER}/{JOB}/audio.wav"
    assert input_path(job(), "transcribe") == f"{USER}/{JOB}/stems/guitar.wav"


def test_a_stage_with_nothing_to_read_says_so_rather_than_guessing():
    assert input_path(job(picked_stem="bagpipes"), "transcribe") == ""
    assert input_path(job(audio_path=None), "separate") == ""
    assert input_path(job(), "arrange") == ""


# ---- the two mappings have to agree ----


def test_every_watched_status_names_a_stage_something_can_run():
    """Except arranging, which is watched so a stuck job is spotted, and has
    nowhere to go until DAR-10 exists."""
    for status, stage in WATCHED.items():
        assert stage in CLAIM_STATUS or stage == "arrange", status
