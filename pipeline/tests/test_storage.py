"""Storage paths: the browser's filename goes in, a safe path comes out."""

import pytest

from musictutor import storage

USER = "11111111-2222-3333-4444-555555555555"
JOB = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"


class TestIsId:
    def test_accepts_a_uuid(self):
        assert storage.is_id(USER)

    def test_accepts_upper_case(self):
        assert storage.is_id(USER.upper())

    def test_rejects_near_misses(self):
        for value in ("", "1234", USER[:-1], USER + "a", USER.replace("-", ""), "../" + USER):
            assert not storage.is_id(value), value


class TestSuffixFor:
    @pytest.mark.parametrize("name", ["clip.mp4", "clip.MOV", "song.mp3", "take.wav"])
    def test_accepts_media_we_can_read(self, name):
        assert storage.suffix_for(name).startswith(".")

    def test_lowercases(self):
        assert storage.suffix_for("CLIP.MP4") == ".mp4"

    def test_keeps_only_the_last_extension(self):
        assert storage.suffix_for("my.solo.take.mov") == ".mov"

    def test_tolerates_surrounding_space(self):
        assert storage.suffix_for("  clip.mp4  ") == ".mp4"

    @pytest.mark.parametrize(
        "name",
        [
            "notes.txt",
            "payload.sh",
            "clip",
            "clip.",
            ".mp4",  # a dotfile named .mp4 has no extension at all
            "clip.mp4.exe",
            "clip.mp4/../../etc/passwd",
        ],
    )
    def test_refuses_anything_else(self, name):
        with pytest.raises(storage.UnsupportedMedia):
            storage.suffix_for(name)

    def test_a_directory_separator_cannot_smuggle_a_suffix_through(self):
        # The suffix is read from the last segment, so this is ".txt", not
        # ".mp4". If it ever reads as .mp4 the path builder gets a traversal.
        with pytest.raises(storage.UnsupportedMedia):
            storage.suffix_for("clip.mp4/notes.txt")


class TestPaths:
    def test_every_path_starts_with_the_owner(self):
        # This is the storage policy's rule, not a naming preference: the first
        # folder is compared against auth.uid().
        for path in (
            storage.source_path(USER, JOB, ".mp4"),
            storage.audio_path(USER, JOB),
            storage.stem_path(USER, JOB, "guitar"),
            storage.notes_path(USER, JOB),
            storage.midi_path(USER, JOB),
            storage.tab_path(USER, JOB),
        ):
            assert path.startswith(f"{USER}/")

    def test_a_job_keeps_its_files_together(self):
        prefix = storage.job_prefix(USER, JOB)
        assert storage.audio_path(USER, JOB).startswith(f"{prefix}/")
        assert storage.stem_path(USER, JOB, "bass").startswith(f"{prefix}/")

    def test_source_keeps_the_extension(self):
        assert storage.source_path(USER, JOB, ".mov").endswith("/source.mov")

    def test_audio_is_always_wav(self):
        assert storage.audio_path(USER, JOB).endswith("/audio.wav")

    def test_a_transcription_is_two_files_with_one_name(self):
        """The JSON is the canonical one; the MIDI is beside it for players."""
        assert storage.notes_path(USER, JOB).endswith("/notes.json")
        assert storage.midi_path(USER, JOB).endswith("/notes.mid")

    def test_the_tab_sits_beside_the_notes_rather_than_inside_them(self):
        """Editing a note re-arranges and does not re-transcribe (DAR-10, DAR-18)."""
        assert storage.tab_path(USER, JOB).endswith("/tab.json")

    def test_a_transcription_cannot_land_on_the_audio_or_a_stem(self):
        paths = {
            storage.audio_path(USER, JOB),
            storage.stem_path(USER, JOB, "guitar"),
            storage.notes_path(USER, JOB),
            storage.midi_path(USER, JOB),
            storage.tab_path(USER, JOB),
        }
        assert len(paths) == 5

    def test_paths_refuse_ids_that_are_not_ids(self):
        with pytest.raises(ValueError):
            storage.job_prefix("../etc", JOB)
        with pytest.raises(ValueError):
            storage.job_prefix(USER, "../../other-user/job")

    def test_source_refuses_a_suffix_off_the_allowlist(self):
        with pytest.raises(storage.UnsupportedMedia):
            storage.source_path(USER, JOB, ".sh")

    def test_stem_names_must_be_plain(self):
        # Stem names come from the model's source list. Anything else would be
        # a bug upstream, and a bug that writes outside the job's folder.
        with pytest.raises(ValueError):
            storage.stem_path(USER, JOB, "../source")


class TestOwnedBy:
    def test_true_for_the_owner(self):
        assert storage.owned_by(storage.audio_path(USER, JOB), USER)

    def test_false_for_anyone_else(self):
        assert not storage.owned_by(storage.audio_path(USER, JOB), JOB)

    def test_false_for_a_bare_name_in_the_bucket_root(self):
        # No folder means no owner, so nobody owns it.
        assert not storage.owned_by(USER, USER)

    def test_a_prefix_of_the_owner_is_not_the_owner(self):
        assert not storage.owned_by(f"{USER}extra/{JOB}/audio.wav", USER)
