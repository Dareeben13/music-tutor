"""Tests for the DAR-28 degradation harness.

The same split as test_dar28_scoring: everything here is a pure function, so the
path building, the ffmpeg recipes and the per-setting cost arithmetic get checked
without touching Modal, a GPU, or a wav file.

The recipe tests are deliberately about shape rather than about ffmpeg's exact
flags. They exist to catch a destination written to the wrong place or a stage
dropped from a chain, which is the kind of mistake that quietly produces a number
rather than an error.
"""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "spikes"))

import dar28_degradation as deg

VOL = deg.VOL


class TestCompPartner:
    def test_solo_maps_to_its_comp_take(self):
        assert deg.comp_partner("05_SS3-98-C_solo") == "05_SS3-98-C_comp"

    def test_comp_has_no_partner(self):
        assert deg.comp_partner("05_SS3-98-C_comp") is None

    def test_only_the_suffix_is_replaced(self):
        # "solo" appears inside the stem as well, so a blind replace would corrupt it.
        assert deg.comp_partner("01_solo_Rock1-130-A_solo") == "01_solo_Rock1-130-A_comp"


class TestPaths:
    def test_clean_reads_the_untouched_recording(self):
        path = deg.prepared_path("clean", "05_SS3-98-C_solo")
        assert path == f"{VOL}/guitarset/audio_mono-mic/05_SS3-98-C_solo_mic.wav"

    def test_clean_is_scored_from_the_same_file(self):
        track = "05_SS3-98-C_solo"
        assert deg.scored_path("clean", track) == deg.prepared_path("clean", track)

    def test_degraded_audio_lands_under_its_recipe(self):
        assert deg.prepared_path("phone", "x_solo") == f"{VOL}/degraded/phone/x_solo.wav"

    def test_separated_conditions_are_scored_from_the_stem(self):
        assert deg.scored_path("phone_demucs", "x_solo") == f"{VOL}/stems/phone_demucs/x_solo.wav"

    def test_demucs_prepares_from_source_but_scores_a_stem(self):
        # The condition that separates clean audio has no ffmpeg stage at all, so its
        # input is the original file and only its output is new.
        track = "x_solo"
        assert deg.prepared_path("demucs", track).endswith("_mic.wav")
        assert deg.scored_path("demucs", track) == f"{VOL}/stems/demucs/{track}.wav"

    def test_conditions_sharing_a_recipe_share_a_file(self):
        # phone and phone_demucs must read the same degraded wav, or the two are not
        # measuring the same degradation.
        assert deg.prepared_path("phone", "t") == deg.prepared_path("phone_demucs", "t")


class TestRecipesFor:
    def test_the_untouched_recipe_needs_no_work(self):
        assert deg.recipes_for(["clean", "demucs"]) == []

    def test_each_recipe_is_listed_once(self):
        assert deg.recipes_for(["phone", "phone_demucs"]) == ["phone"]

    def test_order_follows_the_conditions_asked_for(self):
        got = deg.recipes_for(["compmix", "phone", "codec", "phone_demucs"])
        assert got == ["compmix", "phone", "codec"]

    def test_every_condition_is_covered(self):
        recipes = deg.recipes_for(list(deg.CONDITIONS))
        assert set(recipes) == {"codec", "phone", "compmix"}


class TestPrepCommands:
    def test_codec_encodes_then_decodes(self):
        commands = deg.prep_commands("codec", "t_solo", "/work")
        assert len(commands) == 2
        assert "aac" in commands[0]
        assert commands[0][-1].endswith(".m4a")
        # The second stage must read what the first wrote.
        assert commands[1][commands[1].index("-i") + 1] == commands[0][-1]
        assert commands[-1][-1] == f"{VOL}/degraded/codec/t_solo.wav"

    def test_phone_ends_at_the_right_destination(self):
        commands = deg.prep_commands("phone", "t_solo", "/work")
        assert commands[-1][-1] == f"{VOL}/degraded/phone/t_solo.wav"

    def test_phone_applies_the_chain_before_the_codec(self):
        commands = deg.prep_commands("phone", "t_solo", "/work")
        assert len(commands) == 3
        graph = commands[0][commands[0].index("-filter_complex") + 1]
        assert deg.PHONE_CHAIN in graph
        assert "loudnorm" in graph
        # Encoding has to come after the filtering, not before it.
        assert "aac" not in commands[0]
        assert "aac" in commands[1]

    def test_phone_mixes_in_a_noise_floor(self):
        commands = deg.prep_commands("phone", "t_solo", "/work")
        assert any("anoisesrc" in str(arg) for arg in commands[0])
        graph = commands[0][commands[0].index("-filter_complex") + 1]
        # normalize=0 matters: amix halves the signal by default, which would make
        # the phone condition quieter rather than noisier.
        assert "normalize=0" in graph

    def test_compmix_reads_both_takes(self):
        commands = deg.prep_commands("compmix", "05_SS3-98-C_solo", "/work")
        assert len(commands) == 1
        inputs = [commands[0][i + 1] for i, a in enumerate(commands[0]) if a == "-i"]
        assert inputs[0].endswith("05_SS3-98-C_solo_mic.wav")
        assert inputs[1].endswith("05_SS3-98-C_comp_mic.wav")

    def test_compmix_keeps_the_solo_louder(self):
        commands = deg.prep_commands("compmix", "05_SS3-98-C_solo", "/work")
        graph = commands[0][commands[0].index("-filter_complex") + 1]
        assert f"volume={deg.COMP_GAIN}" in graph
        assert deg.COMP_GAIN < 1.0

    def test_compmix_matches_the_solo_length(self):
        # The comp take is a different recording and can run longer. The annotations
        # belong to the solo, so the mix has to stop when the solo does.
        commands = deg.prep_commands("compmix", "05_SS3-98-C_solo", "/work")
        graph = commands[0][commands[0].index("-filter_complex") + 1]
        assert "duration=first" in graph

    def test_compmix_declines_a_comp_track(self):
        # A comp take has no comp take of its own, and returning no commands is what
        # makes prepare() report it instead of writing a silent half-mix.
        assert deg.prep_commands("compmix", "05_SS3-98-C_comp", "/work") == []

    def test_track_ids_are_arguments_not_shell_text(self):
        for recipe in ("codec", "phone", "compmix"):
            for command in deg.prep_commands(recipe, "05_SS3-98-C_solo", "/work"):
                assert command[0] == "ffmpeg"
                assert all(isinstance(arg, str) for arg in command)

    def test_unknown_recipe_is_an_error(self):
        with pytest.raises(ValueError, match="unknown recipe"):
            deg.prep_commands("telephone", "t_solo", "/work")


class TestChunk:
    def test_splits_evenly(self):
        assert deg.chunk([1, 2, 3, 4], 2) == [[1, 2], [3, 4]]

    def test_last_batch_is_short(self):
        assert deg.chunk([1, 2, 3], 2) == [[1, 2], [3]]

    def test_nothing_in_nothing_out(self):
        assert deg.chunk([], 10) == []

    def test_every_item_survives(self):
        items = list(range(57))
        assert [i for batch in deg.chunk(items, 10) for i in batch] == items

    def test_zero_size_is_an_error(self):
        with pytest.raises(ValueError, match="at least 1"):
            deg.chunk([1], 0)


def _row(condition: str, params: str, f1: float, recall: float, **extra) -> dict:
    row = {
        "track": extra.pop("track", "t"),
        "condition": condition,
        "params": params,
        "f1": f1,
        "precision": extra.pop("precision", f1),
        "recall": recall,
        "onset_f1": extra.pop("onset_f1", f1),
        "ref_notes": extra.pop("ref_notes", 100),
        "est_notes": extra.pop("est_notes", 100),
        "missed_outright": extra.pop("missed_outright", 0),
    }
    row.update(extra)
    return row


class TestSummariseConditions:
    def test_cost_is_measured_against_clean(self):
        rows = [
            _row("clean", "balanced", 0.8, 0.8),
            _row("phone", "balanced", 0.6, 0.6),
        ]
        summary = deg.summarise_conditions(rows)
        assert summary["clean/balanced"]["f1_cost_vs_clean"] == 0.0
        assert summary["phone/balanced"]["f1_cost_vs_clean"] == pytest.approx(-0.2)

    def test_each_setting_gets_its_own_baseline(self):
        # A single global baseline would price a degradation against whichever
        # setting happened to be loosest, which is the bug this guards.
        rows = [
            _row("clean", "balanced", 0.80, 0.80),
            _row("clean", "default", 0.60, 0.60),
            _row("phone", "balanced", 0.70, 0.70),
            _row("phone", "default", 0.55, 0.55),
        ]
        summary = deg.summarise_conditions(rows)
        assert summary["phone/balanced"]["f1_cost_vs_clean"] == pytest.approx(-0.10)
        assert summary["phone/default"]["f1_cost_vs_clean"] == pytest.approx(-0.05)

    def test_recall_cost_is_reported_separately(self):
        # Recall is the number that cannot be recovered downstream, so it is tracked
        # on its own rather than folded into F1.
        rows = [
            _row("clean", "balanced", 0.8, 0.9),
            _row("demucs", "balanced", 0.7, 0.6),
        ]
        summary = deg.summarise_conditions(rows)
        assert summary["demucs/balanced"]["recall_cost_vs_clean"] == pytest.approx(-0.3)

    def test_averages_over_tracks(self):
        rows = [
            _row("clean", "balanced", 0.6, 0.6, track="a"),
            _row("clean", "balanced", 0.8, 0.8, track="b"),
        ]
        summary = deg.summarise_conditions(rows)
        assert summary["clean/balanced"]["tracks"] == 2
        assert summary["clean/balanced"]["f1"] == pytest.approx(0.7)

    def test_kept_ratio_pools_notes_rather_than_averaging_ratios(self):
        # A busy track and a sparse one must not count equally: the ratio is over all
        # the notes, not the mean of per-track ratios.
        rows = [
            _row("clean", "balanced", 0.8, 0.8, track="a", ref_notes=10, est_notes=20),
            _row("clean", "balanced", 0.8, 0.8, track="b", ref_notes=90, est_notes=90),
        ]
        summary = deg.summarise_conditions(rows)
        assert summary["clean/balanced"]["kept_ratio"] == pytest.approx(1.1)

    def test_missed_share_is_over_reference_notes(self):
        rows = [
            _row("clean", "balanced", 0.8, 0.8, ref_notes=200, missed_outright=50),
        ]
        summary = deg.summarise_conditions(rows)
        assert summary["clean/balanced"]["missed_outright_share"] == pytest.approx(0.25)

    def test_failed_rows_are_left_out(self):
        rows = [
            _row("clean", "balanced", 0.8, 0.8),
            {"track": "b", "condition": "clean", "params": "balanced", "error": "boom"},
        ]
        summary = deg.summarise_conditions(rows)
        assert summary["clean/balanced"]["tracks"] == 1

    def test_a_condition_with_no_clean_baseline_reports_zero_cost(self):
        # Scoring one condition on its own is legitimate; it just has nothing to be
        # priced against, and must not invent a comparison.
        summary = deg.summarise_conditions([_row("phone", "balanced", 0.6, 0.6)])
        assert summary["phone/balanced"]["f1_cost_vs_clean"] == 0.0
