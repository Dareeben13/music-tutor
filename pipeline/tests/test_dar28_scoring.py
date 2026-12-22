"""Tests for the DAR-28 scoring logic.

The benchmark exists to replace guesswork with numbers, so a bug in here would be
worse than having no numbers at all: it would produce confident wrong ones. These
cover the parts that decide what counts as right, built from hand-made note lists
where the answer is known by construction. Nothing here touches Modal or the
network, and the functions under test do not import either.
"""

import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "spikes"))

from dar28_benchmark import (
    choose_tracks,
    classify_errors,
    proxy_metrics,
    read_reference_notes,
    summarise,
    track_player,
    track_style,
)


class TestTrackNames:
    @pytest.mark.parametrize(
        ("track", "style"),
        [
            ("00_BN1-129-Eb_solo", "BN"),
            ("01_Funk1-97-C_comp", "Funk"),
            ("02_Jazz3-150-C_solo", "Jazz"),
            ("03_Rock1-130-A_solo", "Rock"),
            ("04_SS2-88-F_comp", "SS"),
            ("nonsense", "unknown"),
            ("05_Mystery9-100-C_solo", "unknown"),
        ],
    )
    def test_style_from_filename(self, track, style):
        assert track_style(track) == style

    def test_player_from_filename(self):
        assert track_player("05_Rock1-130-A_solo") == "05"


class TestChooseTracks:
    def _catalogue(self):
        return [
            f"0{player}_{style}1-100-C_{kind}"
            for player in range(3)
            for style in ("BN", "Rock", "Jazz")
            for kind in ("solo", "comp")
        ]

    def test_filters_by_style(self):
        chosen = choose_tracks(self._catalogue(), "solo", 9)
        assert len(chosen) == 9
        assert all(t.endswith("_solo") for t in chosen)

    def test_spreads_over_players_and_styles(self):
        """The whole point: six tracks must not be one guitarist playing rock."""
        chosen = choose_tracks(self._catalogue(), "solo", 6)
        assert len({track_player(t) for t in chosen}) == 3
        assert len({track_style(t) for t in chosen}) == 3

    def test_deterministic(self):
        catalogue = self._catalogue()
        assert choose_tracks(catalogue, "solo", 5) == choose_tracks(catalogue, "solo", 5)

    def test_limit_above_supply_returns_everything_available(self):
        chosen = choose_tracks(self._catalogue(), "solo", 500)
        assert len(chosen) == 9

    def test_no_matching_style_is_empty(self):
        assert choose_tracks(self._catalogue(), "nothing", 10) == []


class TestReadReferenceNotes:
    def _jams(self, tmp_path, annotations):
        path = tmp_path / "track.jams"
        path.write_text(json.dumps({"annotations": annotations}))
        return str(path)

    def test_reads_notes_from_every_string(self, tmp_path):
        path = self._jams(
            tmp_path,
            [
                {
                    "namespace": "note_midi",
                    "annotation_metadata": {"data_source": "0"},
                    "data": [{"time": 1.0, "duration": 0.5, "value": 64.0}],
                },
                {
                    "namespace": "note_midi",
                    "annotation_metadata": {"data_source": "5"},
                    "data": [{"time": 0.25, "duration": 0.5, "value": 40.2}],
                },
            ],
        )
        notes = read_reference_notes(path)
        assert notes == [(0.25, 0.75, 40.2, 5), (1.0, 1.5, 64.0, 0)]

    def test_ignores_other_namespaces(self, tmp_path):
        """A GuitarSet file also carries beats, chords, key and pitch contours."""
        path = self._jams(
            tmp_path,
            [
                {
                    "namespace": "pitch_contour",
                    "annotation_metadata": {"data_source": "0"},
                    "data": [{"time": 0.0, "duration": 0.0, "value": {"frequency": 440}}],
                },
                {"namespace": "beat_position", "data": [{"time": 0.0, "duration": 0.0}]},
                {
                    "namespace": "note_midi",
                    "annotation_metadata": {"data_source": "2"},
                    "data": [{"time": 0.0, "duration": 1.0, "value": 55.0}],
                },
            ],
        )
        assert read_reference_notes(path) == [(0.0, 1.0, 55.0, 2)]

    def test_keeps_fractional_pitch(self, tmp_path):
        """GuitarSet follows bends, so a pitch is not always on a fret."""
        path = self._jams(
            tmp_path,
            [
                {
                    "namespace": "note_midi",
                    "annotation_metadata": {"data_source": "1"},
                    "data": [{"time": 0.0, "duration": 0.3, "value": 59.75}],
                }
            ],
        )
        assert read_reference_notes(path)[0][2] == pytest.approx(59.75)

    def test_missing_data_source_does_not_crash(self, tmp_path):
        path = self._jams(
            tmp_path,
            [{"namespace": "note_midi", "data": [{"time": 0.0, "duration": 0.1, "value": 60.0}]}],
        )
        assert read_reference_notes(path) == [(0.0, 0.1, 60.0, -1)]


class TestClassifyErrors:
    def test_octave_double_sits_on_top_of_a_found_note(self):
        """We got the note right and then added its octave. DAR-10 can drop these."""
        ref = [(1.0, 1.5, 52.0)]
        est = [(1.0, 1.5, 52.0), (1.01, 1.4, 64.0)]
        counts = classify_errors(ref, est, matches=[(0, 0)])
        assert counts["octave_double"] == 1
        assert counts["octave_substitute"] == 0
        assert counts["missed_outright"] == 0

    def test_octave_substitute_replaces_a_missed_note(self):
        """Worse than a double: the real note is gone and its octave is there."""
        ref = [(1.0, 1.5, 52.0)]
        est = [(1.0, 1.5, 64.0)]
        counts = classify_errors(ref, est, matches=[])
        assert counts["octave_substitute"] == 1
        assert counts["octave_double"] == 0
        assert counts["missed_to_octave"] == 1
        assert counts["missed_outright"] == 0

    def test_wrong_pitch_is_not_an_octave(self):
        ref = [(1.0, 1.5, 52.0)]
        est = [(1.0, 1.5, 57.0)]
        counts = classify_errors(ref, est, matches=[])
        assert counts["wrong_pitch"] == 1
        assert counts["octave_substitute"] == 0
        assert counts["missed_outright"] == 1

    def test_spurious_is_a_note_where_nothing_was_played(self):
        ref = [(1.0, 1.5, 52.0)]
        est = [(1.0, 1.5, 52.0), (8.0, 8.4, 70.0)]
        counts = classify_errors(ref, est, matches=[(0, 0)])
        assert counts["spurious"] == 1
        assert counts["wrong_pitch"] == 0

    def test_missed_outright_is_the_number_no_threshold_can_fix(self):
        ref = [(1.0, 1.5, 52.0), (2.0, 2.5, 55.0)]
        est = [(1.0, 1.5, 52.0)]
        counts = classify_errors(ref, est, matches=[(0, 0)])
        assert counts["missed_outright"] == 1
        assert counts["missed_to_octave"] == 0

    def test_a_perfect_transcription_has_no_errors(self):
        ref = [(1.0, 1.5, 52.0), (2.0, 2.5, 55.0)]
        counts = classify_errors(ref, list(ref), matches=[(0, 0), (1, 1)])
        assert sum(counts.values()) == 0

    def test_octave_window_is_tight(self):
        """Eleven semitones is a wrong note, not an octave error."""
        ref = [(1.0, 1.5, 52.0)]
        est = [(1.0, 1.5, 63.0)]
        counts = classify_errors(ref, est, matches=[])
        assert counts["octave_substitute"] == 0
        assert counts["wrong_pitch"] == 1

    def test_onset_window_is_tight(self):
        """An octave half a second later is a different event, not a double."""
        ref = [(1.0, 1.5, 52.0)]
        est = [(1.0, 1.5, 52.0), (1.6, 2.0, 64.0)]
        counts = classify_errors(ref, est, matches=[(0, 0)])
        assert counts["octave_double"] == 0
        assert counts["spurious"] == 1

    def test_empty_estimate_counts_every_note_as_missed(self):
        ref = [(1.0, 1.5, 52.0), (2.0, 2.5, 55.0)]
        counts = classify_errors(ref, [], matches=[])
        assert counts["missed_outright"] == 2


class TestProxyMetrics:
    def test_an_in_key_phrase_scores_near_zero_out_of_key(self):
        c_major = [(i * 0.5, i * 0.5 + 0.4, p) for i, p in enumerate([60, 62, 64, 65, 67, 69, 71])]
        assert proxy_metrics(c_major)["out_of_key_share"] == pytest.approx(0.0, abs=1e-6)

    def test_chromatic_runs_score_out_of_key(self):
        chromatic = [(i * 0.5, i * 0.5 + 0.4, 60 + i) for i in range(12)]
        assert proxy_metrics(chromatic)["out_of_key_share"] > 0.3

    def test_octave_pairs_need_to_overlap_in_time(self):
        overlapping = [(1.0, 2.0, 52.0), (1.1, 1.9, 64.0)]
        sequential = [(1.0, 2.0, 52.0), (3.0, 4.0, 64.0)]
        assert proxy_metrics(overlapping)["octave_pair_share"] == 1.0
        assert proxy_metrics(sequential)["octave_pair_share"] == 0.0

    def test_empty_input_is_zero_not_a_crash(self):
        assert proxy_metrics([]) == {"out_of_key_share": 0.0, "octave_pair_share": 0.0}


class TestSummarise:
    def _row(self, **overrides):
        row = {
            "track": "00_Rock1-130-A_solo",
            "params": "balanced",
            "ref_notes": 100,
            "est_notes": 90,
            "f1": 0.7,
            "precision": 0.75,
            "recall": 0.66,
            "onset_f1": 0.8,
            "octave_double": 10,
            "octave_substitute": 5,
            "wrong_pitch": 3,
            "spurious": 2,
            "missed_outright": 20,
            "missed_to_octave": 5,
            "est_out_of_key_share": 0.05,
            "est_octave_pair_share": 0.15,
            "ref_out_of_key_share": 0.01,
            "ref_octave_pair_share": 0.08,
        }
        row.update(overrides)
        return row

    def test_error_shares_add_up_to_one(self):
        summary = summarise([self._row()])["balanced"]
        total = (
            summary["share_octave_double"]
            + summary["share_octave_substitute"]
            + summary["share_wrong_pitch"]
            + summary["share_spurious"]
        )
        assert total == pytest.approx(1.0, abs=0.01)

    def test_missed_share_is_against_what_was_played(self):
        summary = summarise([self._row()])["balanced"]
        assert summary["missed_outright_share"] == pytest.approx(0.2)

    def test_rows_with_errors_are_excluded(self):
        rows = [self._row(), {"track": "bad", "params": "balanced", "error": "no audio"}]
        assert summarise(rows)["balanced"]["tracks"] == 1

    def test_settings_are_kept_apart(self):
        rows = [self._row(), self._row(params="default", f1=0.5)]
        summary = summarise(rows)
        assert summary["balanced"]["f1"] == 0.7
        assert summary["default"]["f1"] == 0.5

    def test_correlation_needs_at_least_three_tracks(self):
        rows = [self._row(track="a"), self._row(track="b")]
        assert summarise(rows)["balanced"]["corr_octave_proxy_vs_f1"] == 0.0

    def test_correlation_finds_a_real_relationship(self):
        """More octave pairs, lower F1. If the proxy works, this is what it looks like."""
        rows = [
            self._row(track="a", est_octave_pair_share=0.05, f1=0.9),
            self._row(track="b", est_octave_pair_share=0.15, f1=0.7),
            self._row(track="c", est_octave_pair_share=0.25, f1=0.5),
        ]
        assert summarise(rows)["balanced"]["corr_octave_proxy_vs_f1"] == pytest.approx(
            -1.0, abs=0.01
        )
