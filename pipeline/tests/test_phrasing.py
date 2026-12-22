"""What the phrase splitter is supposed to do (DAR-15).

The claims worth testing are the ones a guitarist would make: a rest ends a
phrase, a run that turns around is two phrases, the hand jumping five frets is
a new idea, and nothing comes back so short or so long that it cannot be
practised. The arithmetic underneath is here to serve those, so each test is
named after the claim rather than after the function.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from musictutor import phrasing

FIXTURE = Path(__file__).parent / "fixtures" / "tab.json"


def note(onset: float, pitch: int, *, fret: int = 5, string: int = 2, confidence: float = 0.9):
    """One placed note, the shape the arranger writes."""
    return {
        "onset": round(onset, 4),
        "duration": 0.22,
        "pitch": pitch,
        "string": string,
        "fret": fret,
        "finger": 1,
        "confidence": confidence,
    }


def riff(pitches, *, start: float = 0.0, gap: float = 0.25, fret: int = 5):
    """A run of single notes, evenly spaced."""
    return [note(start + i * gap, p, fret=fret) for i, p in enumerate(pitches)]


def test_a_chord_is_one_event_and_the_top_note_carries_it():
    chord = [
        note(1.0, 52, string=4, fret=2),
        note(1.004, 56, string=3, fret=1),
        note(1.008, 59, string=2, fret=0),
    ]
    events = phrasing.events(chord)

    assert len(events) == 1
    assert events[0]["size"] == 3
    # The melody of a chord is on top, and the line is what phrasing follows.
    assert events[0]["pitch"] == 59


def test_an_open_string_says_nothing_about_where_the_hand_is():
    # Fretted at the 7th, then nothing but open strings. An open string needs no
    # finger, so the hand has not moved to the nut and must not be read as if
    # it had, or every lick that touches an open string reads as two shifts.
    notes = [note(0.0, 62, string=4, fret=7), note(0.25, 64, string=1, fret=0)]
    events = phrasing.events(notes)

    assert [e["anchor"] for e in events] == [7, 7]


def test_a_rest_ends_a_phrase():
    notes = riff([60, 62, 64, 65]) + riff([67, 65, 64, 62], start=2.0)
    found = phrasing.phrases(notes)

    assert len(found) == 2
    assert found[1]["starts_on"] == "rest"
    assert found[0]["count"] == 4
    assert found[1]["count"] == 4


def test_what_counts_as_a_rest_follows_the_clip_pace():
    slow = phrasing.events(riff([60, 62, 64, 65, 67], gap=1.0))
    fast = phrasing.events(riff([60, 62, 64, 65, 67], gap=0.1))

    # A third of a second is nothing in a slow clip and a chasm in a fast one,
    # so the threshold cannot be one number.
    assert phrasing.rest_threshold(slow) > phrasing.rest_threshold(fast)
    assert phrasing.rest_threshold(fast) == pytest.approx(phrasing.REST_SEC)


def test_a_run_that_turns_around_is_two_phrases():
    # Up five, then down five, with no rest anywhere.
    notes = riff([60, 62, 64, 65, 67, 65, 64, 62, 60, 59])
    found = phrasing.phrases(notes)

    assert len(found) == 2
    assert found[1]["starts_on"] == "turn"
    # The top note belongs to the climb that reached it.
    assert found[0]["count"] == 5


def test_a_short_wiggle_is_not_a_turn():
    # Up two, down two, up two. Nothing here ran long enough to be a gesture,
    # so cutting at every change of direction would make scraps of it.
    notes = riff([60, 62, 64, 62, 60, 62, 64, 65])
    found = phrasing.phrases(notes)

    assert len(found) == 1


def test_the_hand_jumping_up_the_neck_starts_something_new():
    low = riff([60, 62, 64, 65], fret=3)
    high = riff([76, 77, 79, 81], start=1.0, fret=12)
    found = phrasing.phrases(low + high)

    assert len(found) == 2
    assert found[1]["starts_on"] == "shift"


def test_a_reach_within_the_hand_is_not_a_shift():
    notes = riff([60, 62], fret=5) + riff([64, 65], start=0.5, fret=8)
    found = phrasing.phrases(notes)

    assert len(found) == 1


def test_a_phrase_nobody_could_hold_gets_cut_at_its_quietest_moment():
    # Thirty notes, no rest long enough to cut at and no turn in it, but one
    # gap twice the size of the others.
    notes = riff(list(range(50, 68)), gap=0.12)
    notes += riff(list(range(68, 80)), start=notes[-1]["onset"] + 0.3, gap=0.12)
    found = phrasing.phrases(notes)

    assert len(found) > 1
    assert all(p["count"] <= phrasing.MAX_EVENTS for p in found)
    assert found[1]["starts_on"] in {"length", "rest"}


def test_an_even_run_with_no_gap_in_it_splits_down_the_middle():
    """Nothing to cut at means cut in the middle, and mean it.

    Forty notes evenly spaced have no widest gap. Comparing the gaps as floats
    found one anyway, out of accumulated rounding error, and put the cut at an
    arbitrary place that moved if the clip started a millisecond later.
    """
    found = phrasing.phrases(riff(list(range(40, 80)), gap=0.4))

    assert len(found) == 2
    assert found[0]["count"] == found[1]["count"]


def test_nothing_comes_back_longer_than_a_learner_can_hold():
    notes = riff(list(range(40, 80)), gap=0.4)
    found = phrasing.phrases(notes)

    assert all(p["end"] - p["start"] <= phrasing.MAX_SEC + 1e-6 for p in found)


def test_a_scrap_joins_the_phrase_it_was_closer_to():
    # A phrase, a rest, a phrase, then two notes hard on the end of the second.
    notes = riff([60, 62, 64, 65]) + riff([67, 69, 71], start=2.0) + riff([72, 74], start=2.75)
    found = phrasing.phrases(notes)

    assert len(found) == 2
    assert found[1]["count"] == 5


def test_two_notes_walled_in_by_silence_stay_two_notes():
    # Gluing them onto either neighbour would teach a phrase that was never
    # played, which is worse than a phrase that is shorter than we would like.
    notes = riff([60, 62, 64, 65]) + riff([71, 72], start=3.0) + riff([60, 62, 64], start=6.0)
    found = phrasing.phrases(notes)

    assert len(found) == 3
    assert found[1]["count"] == 2
    assert found[1]["starts_on"] == "rest"


def test_faster_is_harder():
    slow = phrasing.events(riff([60, 62, 64, 65, 67], gap=0.5))
    fast = phrasing.events(riff([60, 62, 64, 65, 67], gap=0.1))

    assert phrasing.rate(fast, 0, 5)["score"] > phrasing.rate(slow, 0, 5)["score"]


def test_jumping_about_is_harder_than_going_stepwise():
    steps = phrasing.events(riff([60, 61, 62, 63, 64]))
    leaps = phrasing.events(riff([60, 72, 61, 73, 62]))

    assert phrasing.rate(leaps, 0, 5)["score"] > phrasing.rate(steps, 0, 5)["score"]


def test_a_chord_counts_once_towards_speed():
    # Six notes at once is one pluck. Counting them separately read a strummed
    # chord as twenty-five notes a second, which is not a thing anyone plays.
    chord = [note(1.0 + i * 0.004, 52 + i, string=6 - i, fret=2) for i in range(6)]
    spread = riff([52, 53, 54, 55, 56, 57], start=1.0, gap=0.08)

    one = phrasing.rate(phrasing.events(chord), 0, 1)
    many = phrasing.rate(phrasing.events(spread), 0, 6)
    assert one["parts"]["speed"] < many["parts"]["speed"]


def test_a_bend_is_named_even_when_the_phrase_is_easy():
    notes = riff([60, 62, 64])
    notes[1]["bend"] = 2
    rating = phrasing.rate(phrasing.events(notes), 0, 3)

    assert rating["bends"] == 1
    assert any("bend" in line for line in phrasing.why(rating))


def test_an_unremarkable_phrase_still_gets_told_why():
    rating = phrasing.rate(phrasing.events(riff([60, 62, 64, 65])), 0, 4)

    assert phrasing.why(rating) == ["Steady, and inside one hand position."]


def test_the_practice_tempo_slows_down_as_a_phrase_gets_harder():
    assert phrasing.tempo(0.0) == 1.0
    assert phrasing.tempo(1.0) == pytest.approx(phrasing.SLOWEST)
    assert phrasing.tempo(0.5) < phrasing.tempo(0.2)
    # Round numbers only: nobody can hear the difference between 73 and 75.
    assert all(round(phrasing.tempo(s / 20) * 100) % 5 == 0 for s in range(21))


def test_the_bands_line_up_with_the_numbers():
    assert phrasing.band(0.0) == "easy"
    assert phrasing.band(phrasing.EASY_BELOW) == "moderate"
    assert phrasing.band(phrasing.HARD_ABOVE) == "hard"
    assert phrasing.band(1.0) == "hard"


def test_the_phrases_cover_every_note_exactly_once():
    notes = riff([60, 62, 64, 65, 67, 65, 64]) + riff([72, 74, 76], start=3.0, fret=12)
    found = phrasing.phrases(notes)

    covered = []
    for phrase in found:
        covered.extend(range(phrase["first"], phrase["first"] + phrase["count"]))
    assert covered == list(range(len(notes)))


def test_the_practice_order_is_easiest_first():
    notes = riff([60, 62, 64, 65], gap=0.6) + riff([72, 60, 73, 61, 74], start=4.0, gap=0.08)
    found = phrasing.phrases(notes)
    by_order = sorted(found, key=lambda p: p["order"])

    assert sorted(p["order"] for p in found) == list(range(1, len(found) + 1))
    assert [p["difficulty"] for p in by_order] == sorted(p["difficulty"] for p in found)


def test_nothing_at_all_produces_nothing():
    assert phrasing.phrases([]) == []
    assert phrasing.summarise([]) == {"phrase_count": 0}


def test_one_note_is_its_own_phrase_rather_than_an_error():
    found = phrasing.phrases([note(0.0, 60)])

    assert len(found) == 1
    assert found[0]["count"] == 1
    assert found[0]["starts_on"] == "start"


def test_the_summary_says_where_to_begin():
    notes = riff([60, 62, 64, 65], gap=0.6) + riff([72, 60, 73, 61, 74], start=4.0, gap=0.08)
    found = phrasing.phrases(notes)
    summary = phrasing.summarise(found)

    assert summary["phrase_count"] == len(found)
    assert summary["start_with"] == next(p["index"] for p in found if p["order"] == 1)
    assert summary["hardest_phrase"] == max(found, key=lambda p: p["difficulty"])["index"]


def test_it_runs_on_what_the_arranger_actually_writes():
    """The real thing, start to finish.

    `tab.json` is a hand-written phrase put through the real arranger, so this
    is the only test here that sees the fields in the shape and the order the
    pipeline produces them. A split that works on neat test data and falls over
    on the arranger's own output is the failure worth catching.
    """
    tab = json.loads(FIXTURE.read_text(encoding="utf-8"))
    found = phrasing.phrases(tab["notes"])

    assert found
    assert sum(p["count"] for p in found) == len(tab["notes"])
    assert [p["first"] for p in found] == sorted(p["first"] for p in found)
    for phrase in found:
        assert phrase["count"] >= 1
        assert phrase["end"] >= phrase["start"]
        assert 0.0 <= phrase["difficulty"] <= 1.0
        assert phrase["band"] in {"easy", "moderate", "hard"}
        assert phrasing.SLOWEST <= phrase["practice_tempo"] <= 1.0
        assert phrase["why"]
