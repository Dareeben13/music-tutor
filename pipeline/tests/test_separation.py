"""What the separator's output becomes before it reaches the picker screen."""

import math
import struct
import wave

import pytest

from musictutor import separation
from musictutor.separation import FLOOR_DB, SILENCE_DB, WAVE_BARS, summarise, to_db

USER = "11111111-1111-4111-8111-111111111111"
JOB = "22222222-2222-4222-8222-222222222222"


def report(rms: dict, bars: dict | None = None) -> dict:
    """summarise with the two ids filled in and flat waveforms by default."""
    bars = {name: [value] * WAVE_BARS for name, value in rms.items()} if bars is None else bars
    return summarise(user_id=USER, job_id=JOB, rms=rms, bars=bars)


# ---- to_db ----


def test_to_db_matches_the_definition():
    assert to_db(1.0) == 0.0
    assert to_db(0.1) == -20.0
    assert to_db(0.001) == -60.0


@pytest.mark.parametrize("value", [0.0, -0.5, float("nan"), float("inf")])
def test_to_db_floors_anything_that_has_no_answer(value):
    """log10(0) has no answer, and a negative RMS is a bug upstream, not audio."""
    assert to_db(value) == FLOOR_DB or math.isclose(to_db(value), FLOOR_DB)


def test_to_db_never_goes_below_the_floor():
    assert to_db(1e-30) == FLOOR_DB


# ---- which stems survive ----


def test_silent_sources_are_dropped():
    """Demucs returns all six sources whatever is in the clip, so a solo guitar
    recording comes back with a vocals stem made of rounding noise."""
    stems = report({"guitar": 0.2, "vocals": 1e-6, "drums": 0.0})
    assert set(stems) == {"guitar"}


def test_a_stem_exactly_on_the_floor_is_dropped():
    """The floor is the line, not the first value above it."""
    on_the_line = 10 ** (SILENCE_DB / 20)
    assert report({"guitar": on_the_line}) == {}
    assert set(report({"guitar": on_the_line * 1.2})) == {"guitar"}


def test_everything_silent_gives_nothing():
    """app.separate_stems reads an empty result as a clip with no sound in it."""
    assert report({"guitar": 0.0, "bass": 0.0}) == {}


def test_stems_come_back_in_a_stable_order():
    """Sorted, so two runs of the same clip write the same row. The picker does
    its own ordering by instrument."""
    stems = report({"vocals": 0.3, "guitar": 0.4, "bass": 0.2})
    assert list(stems) == ["bass", "guitar", "vocals"]


# ---- what each stem says ----


def test_each_stem_carries_its_path_loudness_and_waveform():
    stems = report({"guitar": 0.1})
    assert stems["guitar"] == {
        "path": f"{USER}/{JOB}/stems/guitar.wav",
        "rms_db": -20.0,
        "waveform": [1.0] * WAVE_BARS,
    }


def test_paths_sit_under_the_owners_folder():
    """Every path in the bucket starts with the owner's id, because that is what
    the storage policies compare against. A stem written anywhere else is one
    the browser cannot play back."""
    for stem in report({"guitar": 0.3, "bass": 0.2}).values():
        assert stem["path"].startswith(f"{USER}/{JOB}/")


def test_a_source_name_that_is_not_a_plain_word_is_refused():
    """Source names come from the model. One with a separator in it would be a
    path built out of something nobody checked."""
    with pytest.raises(ValueError):
        report({"gui/tar": 0.3})


# ---- waveforms ----


def test_waveforms_share_one_scale_across_a_clip():
    """A quiet part has to look quiet next to a loud one. Normalised on its own
    it would fill the picker as completely as the lead guitar."""
    stems = report(
        {"guitar": 0.4, "bass": 0.1},
        {"guitar": [0.4] * WAVE_BARS, "bass": [0.1] * WAVE_BARS},
    )
    assert stems["guitar"]["waveform"][0] == 1.0
    assert stems["bass"]["waveform"][0] == 0.25


def test_the_loudest_bar_of_a_clip_is_one():
    stems = report({"guitar": 0.5}, {"guitar": [0.1, 0.8] + [0.2] * (WAVE_BARS - 2)})
    assert max(stems["guitar"]["waveform"]) == 1.0


def test_a_silent_stem_does_not_set_the_scale():
    """It is dropped before the maximum is taken, so a clip of near-silence plus
    one real part is scaled by the real part."""
    stems = report(
        {"guitar": 0.2, "vocals": 1e-7},
        {"guitar": [0.2] * WAVE_BARS, "vocals": [9.0] * WAVE_BARS},
    )
    assert stems["guitar"]["waveform"][0] == 1.0


def test_waveforms_are_always_the_width_the_picker_draws():
    """Short in means padded, long in means trimmed. A part-width waveform would
    make the screen draw half a shape and look broken."""
    short = report({"guitar": 0.3}, {"guitar": [0.3, 0.3]})
    assert len(short["guitar"]["waveform"]) == WAVE_BARS
    assert short["guitar"]["waveform"][-1] == 0.0

    long = report({"guitar": 0.3}, {"guitar": [0.3] * (WAVE_BARS * 2)})
    assert len(long["guitar"]["waveform"]) == WAVE_BARS


def test_a_missing_waveform_still_gives_a_drawable_stem():
    """The container computes these; a source it somehow left out should cost a
    flat line rather than a failed job."""
    stems = report({"guitar": 0.3, "bass": 0.2}, {"guitar": [0.3] * WAVE_BARS})
    assert stems["bass"]["waveform"] == [0.0] * WAVE_BARS


def test_waveform_values_stay_inside_the_range_the_screen_expects():
    stems = report({"guitar": 0.3}, {"guitar": [-0.5, 0.3] + [0.0] * (WAVE_BARS - 2)})
    assert all(0.0 <= v <= 1.0 for v in stems["guitar"]["waveform"])


# ---- the model ----


def test_the_six_stem_model_is_what_ships():
    """Four stems put the guitar in `other` with the keys. DAR-3 measured the two
    disagreeing about the notes by a factor of nine on a band clip."""
    assert separation.MODEL == "htdemucs_6s"


# ---- writing a stem out ----


def read_back(path):
    """Every wav file has a header; this is what a player reads out of ours."""
    with wave.open(str(path), "rb") as source:
        return {
            "channels": source.getnchannels(),
            "width": source.getsampwidth(),
            "rate": source.getframerate(),
            "frames": source.getnframes(),
            "audio": source.readframes(source.getnframes()),
        }


def test_write_wav_round_trips(tmp_path):
    """What goes in comes back out, sample for sample, byte for byte."""
    audio = struct.pack("<8h", 0, 1, -1, 32767, -32768, 100, -100, 7)
    path = tmp_path / "guitar.wav"

    separation.write_wav(path, audio, channels=2, samplerate=44100)

    assert read_back(path) == {
        "channels": 2,
        "width": 2,
        "rate": 44100,
        # Eight samples of a two channel part is four frames, not eight.
        "frames": 4,
        "audio": audio,
    }


def test_write_wav_writes_mono_when_told_to(tmp_path):
    path = tmp_path / "bass.wav"

    separation.write_wav(path, struct.pack("<4h", 1, 2, 3, 4), channels=1, samplerate=22050)

    back = read_back(path)
    assert (back["channels"], back["rate"], back["frames"]) == (1, 22050, 4)


def test_write_wav_leaves_a_file_a_player_can_open(tmp_path):
    """A header with no audio under it is still a wav file, and still silent.

    Worth having because the model can return a part that survived the silence
    floor and is nearly empty, and an unreadable file would surface as a broken
    picker rather than a quiet one.
    """
    path = tmp_path / "drums.wav"

    separation.write_wav(path, b"", channels=2, samplerate=44100)

    assert read_back(path)["frames"] == 0
