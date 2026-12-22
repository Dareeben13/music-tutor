"""The ffmpeg commands against real ffmpeg, not just against expectations.

Skipped where ffmpeg is not installed, so it costs nothing on a runner without
it. The unit tests check what we ask for; this checks ffmpeg agrees.
"""

import json
import shutil
import struct
import subprocess
import wave

import pytest

from musictutor import media

pytestmark = pytest.mark.skipif(
    not (shutil.which("ffmpeg") and shutil.which("ffprobe")),
    reason="needs ffmpeg and ffprobe on PATH",
)

CLIP_SECONDS = 12


def run(command: list[str]) -> str:
    done = subprocess.run(command, capture_output=True, text=True, check=False)
    assert done.returncode == 0, done.stderr
    return done.stdout


@pytest.fixture(scope="module")
def video(tmp_path_factory):
    """A short silent-ish test video: a colour pattern and a 440 Hz tone."""
    path = tmp_path_factory.mktemp("media") / "clip.mp4"
    run(
        [
            "ffmpeg", "-nostdin", "-v", "error", "-y",
            "-f", "lavfi", "-i", f"testsrc=size=320x240:rate=25:duration={CLIP_SECONDS}",
            "-f", "lavfi", "-i", f"sine=frequency=440:duration={CLIP_SECONDS}",
            "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest",
            str(path),
        ]
    )  # fmt: skip
    return path


@pytest.fixture(scope="module")
def silent_video(tmp_path_factory):
    """Video with no audio track at all, which has to be refused."""
    path = tmp_path_factory.mktemp("media") / "silent.mp4"
    run(
        [
            "ffmpeg", "-nostdin", "-v", "error", "-y",
            "-f", "lavfi", "-i", f"testsrc=size=160x120:rate=10:duration={CLIP_SECONDS}",
            "-c:v", "libx264", "-pix_fmt", "yuv420p", str(path),
        ]
    )  # fmt: skip
    return path


def test_probe_command_runs_and_parses(video):
    probe = media.parse_probe(run(media.probe_command(str(video))))
    assert probe.has_audio
    assert probe.duration_seconds == pytest.approx(CLIP_SECONDS, abs=0.5)
    media.check_probe(probe)


def test_a_video_with_no_audio_is_caught(silent_video):
    probe = media.parse_probe(run(media.probe_command(str(silent_video))))
    assert not probe.has_audio
    with pytest.raises(media.UnreadableMedia):
        media.check_probe(probe)


def test_extract_produces_the_audio_the_pipeline_expects(video, tmp_path):
    out = tmp_path / "audio.wav"
    run(media.extract_audio_command(str(video), str(out)))

    with wave.open(str(out)) as handle:
        assert handle.getframerate() == media.SAMPLE_RATE
        assert handle.getnchannels() == media.CHANNELS
        assert handle.getsampwidth() == 2  # pcm_s16le
        frames = handle.getnframes()
        assert frames / handle.getframerate() == pytest.approx(CLIP_SECONDS, abs=0.5)

        # Not just the right shape: there is actually a signal in it. An all-zero
        # wav of the right length would pass every check above.
        handle.setpos(frames // 2)
        samples = struct.unpack(f"<{1000 * media.CHANNELS}h", handle.readframes(1000))
        assert max(abs(s) for s in samples) > 1000


def test_probe_of_the_extracted_audio_still_reads_as_audio(video, tmp_path):
    # The next stage probes whatever we hand it, so the output has to survive
    # the same check the input went through.
    out = tmp_path / "audio.wav"
    run(media.extract_audio_command(str(video), str(out)))
    probe = media.parse_probe(run(media.probe_command(str(out))))
    media.check_probe(probe)
    assert probe.has_audio


def test_ffprobe_reports_no_video_stream_in_the_output(video, tmp_path):
    out = tmp_path / "audio.wav"
    run(media.extract_audio_command(str(video), str(out)))
    report = json.loads(run(media.probe_command(str(out))))
    kinds = {s["codec_type"] for s in report["streams"]}
    assert kinds == {"audio"}
