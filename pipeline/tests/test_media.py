"""What we ask ffmpeg for, and what we accept back from ffprobe."""

import json

import pytest

from musictutor import media


class TestCommands:
    def test_commands_are_argument_lists(self):
        # Never a shell string. A filename with a space or a semicolon in it has
        # to stay one argument.
        for command in (
            media.probe_command("/tmp/a b;rm -rf /.mp4"),
            media.extract_audio_command("/tmp/a b.mp4", "/tmp/out.wav"),
        ):
            assert all(isinstance(part, str) for part in command)
            assert "/tmp/a b;rm -rf /.mp4" in command or "/tmp/a b.mp4" in command

    def test_probe_asks_for_json(self):
        command = media.probe_command("/tmp/clip.mp4")
        assert command[0] == "ffprobe"
        assert "json" in command

    def test_probe_asks_for_duration_and_stream_kinds(self):
        entries = media.probe_command("/tmp/clip.mp4")
        index = entries.index("-show_entries")
        assert entries[index + 1] == "format=duration:stream=codec_type"

    def test_extract_drops_the_video(self):
        assert "-vn" in media.extract_audio_command("/tmp/in.mp4", "/tmp/out.wav")

    def test_extract_matches_what_the_spikes_measured(self):
        # DAR-28's accuracy figures were measured on 44.1 kHz audio. If this
        # changes, those figures stop describing the pipeline.
        command = media.extract_audio_command("/tmp/in.mp4", "/tmp/out.wav")
        assert command[command.index("-ar") + 1] == "44100"
        assert command[command.index("-ac") + 1] == "2"
        assert command[command.index("-c:a") + 1] == "pcm_s16le"

    def test_extract_does_not_read_stdin(self):
        # Without this ffmpeg can take the parent's stdin and hang a container.
        assert "-nostdin" in media.extract_audio_command("/tmp/in.mp4", "/tmp/out.wav")

    def test_extract_writes_where_it_was_told(self):
        command = media.extract_audio_command("/tmp/in.mp4", "/tmp/out.wav")
        assert command[-1] == "/tmp/out.wav"
        assert command[command.index("-i") + 1] == "/tmp/in.mp4"


def probe_json(duration=None, kinds=("video", "audio")):
    report = {"streams": [{"codec_type": k} for k in kinds]}
    if duration is not None:
        report["format"] = {"duration": duration}
    return json.dumps(report)


class TestParseProbe:
    def test_reads_duration_and_finds_audio(self):
        probe = media.parse_probe(probe_json("42.5"))
        assert probe.duration_seconds == pytest.approx(42.5)
        assert probe.has_audio

    def test_notices_a_file_with_no_audio_stream(self):
        assert not media.parse_probe(probe_json("42.5", kinds=("video",))).has_audio

    def test_an_audio_only_file_is_fine(self):
        assert media.parse_probe(probe_json("42.5", kinds=("audio",))).has_audio

    @pytest.mark.parametrize(
        "stdout",
        [
            "",
            "not json at all",
            "[]",
            '"a string"',
            probe_json(None),  # no format block
            probe_json("N/A"),  # ffprobe's own way of saying it cannot tell
            probe_json("0"),
            probe_json("-3"),
        ],
    )
    def test_refuses_anything_it_cannot_read_a_length_from(self, stdout):
        with pytest.raises(media.UnreadableMedia):
            media.parse_probe(stdout)

    def test_survives_streams_that_are_not_objects(self):
        report = json.dumps({"streams": ["video", None], "format": {"duration": "10"}})
        assert not media.parse_probe(report).has_audio


class TestCheckProbe:
    def test_accepts_a_normal_clip(self):
        media.check_probe(media.Probe(duration_seconds=90.0, has_audio=True))

    def test_accepts_the_exact_bounds(self):
        media.check_probe(media.Probe(duration_seconds=media.MIN_SECONDS, has_audio=True))
        media.check_probe(media.Probe(duration_seconds=media.MAX_SECONDS, has_audio=True))

    def test_refuses_a_silent_film(self):
        with pytest.raises(media.UnreadableMedia):
            media.check_probe(media.Probe(duration_seconds=90.0, has_audio=False))

    def test_refuses_something_too_short_to_teach(self):
        with pytest.raises(media.WrongLength):
            media.check_probe(media.Probe(duration_seconds=2.0, has_audio=True))

    def test_refuses_a_whole_album(self):
        with pytest.raises(media.WrongLength) as caught:
            media.check_probe(media.Probe(duration_seconds=3600.0, has_audio=True))
        # The uploader reads this, so it says minutes rather than seconds.
        assert "minutes" in str(caught.value)

    def test_the_no_audio_answer_wins_over_the_length_one(self):
        # A 90-minute file with no audio should be told what is actually wrong
        # with it, not sent away to trim it down first.
        with pytest.raises(media.UnreadableMedia):
            media.check_probe(media.Probe(duration_seconds=5400.0, has_audio=False))
