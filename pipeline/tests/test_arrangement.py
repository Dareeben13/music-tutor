"""Where the arranger puts each note, and what it refuses to put anywhere.

Most of these are playability claims rather than code claims: the point of
DAR-10 is not that every note gets a fret, it is that the frets it gets are the
ones a guitarist would use. So the assertions are mostly about whole phrases.
"""

import pytest

from musictutor import arrangement
from musictutor.arrangement import (
    arrange,
    bend_rise,
    candidates,
    document,
    group_events,
    in_reach,
    merge_bends,
    place,
    summarise,
    voices,
)


def note(pitch, onset, duration=0.2, confidence=0.8, bend=None):
    """One note the way musictutor.transcription writes it."""
    return {
        "pitch": pitch,
        "onset": onset,
        "duration": duration,
        "confidence": confidence,
        "bend": list(bend or ()),
    }


def phrase(pitches, *, step=0.15, **kwargs):
    """A run of notes, one every `step` seconds."""
    return [note(p, round(i * step, 4), **kwargs) for i, p in enumerate(pitches)]


def shape(placed):
    """The placements as a guitarist would read them: string/fret per note."""
    return [(n["string"], n["fret"]) for n in placed]


# ---- candidates ----


def test_candidates_finds_every_place_a_pitch_lives():
    """E4 is the open high E and four fretted spellings below it."""
    assert candidates(64) == [(1, 0), (2, 5), (3, 9), (4, 14), (5, 19), (6, 24)]


def test_candidates_numbers_string_1_as_the_high_e():
    """The tab convention, not the way the neck looks. Everything downstream assumes it."""
    assert candidates(40) == [(6, 0)]
    assert arrangement.TUNING[0] == 64


def test_candidates_is_empty_below_the_low_e():
    """The transcription window runs under a guitar on purpose: a bass lives there."""
    assert candidates(39) == []


def test_candidates_is_empty_above_the_last_fret():
    """One past the 24th fret of the high E."""
    assert candidates(89) == []


def test_candidates_respects_a_shorter_neck():
    """Most guitars stop at 21 or 22, and a caller may say so."""
    assert candidates(64, max_fret=12) == [(1, 0), (2, 5), (3, 9)]


# ---- in_reach ----


@pytest.mark.parametrize("fret", [5, 6, 7, 8, 9])
def test_in_reach_covers_the_span_from_the_position(fret):
    assert in_reach(fret, 5)


@pytest.mark.parametrize("fret", [4, 10])
def test_in_reach_stops_at_the_span(fret):
    assert not in_reach(fret, 5)


def test_an_open_string_is_reachable_from_anywhere():
    """It costs no finger, so the hand does not have to be anywhere in particular."""
    assert in_reach(0, 17)


# ---- group_events ----


def test_notes_struck_together_are_one_event():
    assert group_events([note(40, 0.0), note(47, 0.01), note(52, 0.02)]) == [[0, 1, 2]]


def test_a_run_is_one_event_per_note():
    assert group_events(phrase([60, 62, 64])) == [[0], [1], [2]]


def test_a_fast_run_cannot_chain_itself_into_one_event():
    """Measured from the first onset, not the previous one. Otherwise forty
    notes 40 ms apart would arrive as a single forty-note chord."""
    fast = [note(60 + i, round(i * 0.04, 4)) for i in range(6)]

    assert len(group_events(fast)) > 1


# ---- voices ----


def test_a_note_and_its_octave_alone_are_one_voice():
    """The shape a ghost takes: Basic Pitch doubling a note it already found."""
    notes = [note(57, 0.0), note(69, 0.004)]

    assert voices(notes, [0, 1]) == [[0, 1]]


def test_a_chord_keeps_its_octaves():
    """An open E major is E, B, E, G#, B, E. Collapsing the octaves inside it
    deletes two of its six notes, which an earlier version of this did."""
    notes = [note(p, 0.0) for p in (40, 47, 52, 56, 59, 64)]

    assert voices(notes, [0, 1, 2, 3, 4, 5]) == [[0], [1], [2], [3], [4], [5]]


def test_an_octave_chain_is_followed():
    """Two octaves up is still the same pitch class and still one thing to play."""
    notes = [note(45, 0.0), note(57, 0.002), note(69, 0.004)]

    assert voices(notes, [0, 1, 2]) == [[0, 1, 2]]


def test_voices_beyond_six_lose_the_quietest():
    """A guitar has six strings, so a seventh voice is the model hearing harmonics."""
    notes = [note(40 + i * 2, 0.0, confidence=0.9) for i in range(7)]
    notes[3]["confidence"] = 0.1

    kept = voices(notes, list(range(7)))

    assert len(kept) == 6
    assert [3] not in kept


# ---- place, as a guitarist would judge it ----


def test_a_pentatonic_run_comes_out_as_the_box_at_the_fifth_fret():
    """The one claim this ticket is really about. A minor pentatonic from A3 to
    C5 and back is played in one position by every guitarist alive, and a
    per-note arranger takes the cheapest spelling of each note in turn and
    leaves the hand somewhere the next note cannot be reached from."""
    placed, dropped, shifts = place(phrase([57, 60, 62, 64, 67, 69, 72, 69, 67, 64, 62, 60, 57]))

    assert shifts == 0
    assert dropped == []
    assert shape(placed) == [
        (4, 7), (3, 5), (3, 7), (2, 5), (2, 8), (1, 5), (1, 8),
        (1, 5), (2, 8), (2, 5), (3, 7), (3, 5), (4, 7),
    ]  # fmt: skip


def test_a_run_up_the_neck_does_not_drop_onto_an_open_string():
    """The failure the open-string cost exists for. An open string is free of
    fingers and not free of anything else: it breaks the shape the hand is
    holding and it cannot be bent, which on a solo is most of the expression."""
    placed, _, _ = place(phrase([65, 67, 69, 71, 72]))

    assert all(n["fret"] > 0 for n in placed)


def test_an_open_chord_is_fingered_as_an_open_chord():
    """E major: low E open, A and D at the 2nd, G at the 1st, B and high E open."""
    placed, dropped, _ = place([note(p, 0.0, duration=1.0) for p in (40, 47, 52, 56, 59, 64)])

    assert dropped == []
    assert sorted(shape(placed)) == [(1, 0), (2, 0), (3, 1), (4, 2), (5, 2), (6, 0)]


def test_two_notes_of_one_event_never_share_a_string():
    """A string sounds one note at a time, whatever a cost model would prefer."""
    placed, _, _ = place([note(p, 0.0, duration=0.8) for p in (52, 55, 59, 64)])

    strings = [n["string"] for n in placed]
    assert len(strings) == len(set(strings))


def test_the_hand_moves_when_the_music_moves():
    """Four notes at the nut and four near the 20th fret is two positions, and
    pretending otherwise would mean dropping half of them."""
    _, dropped, shifts = place(phrase([40, 41, 43, 45, 83, 84, 83, 84]))

    assert dropped == []
    assert shifts >= 1


def test_a_leap_for_one_note_does_not_drag_the_phrase_with_it():
    """The hand goes up for the high note and comes straight back, rather than
    the rest of the run being rewritten around it."""
    placed, _, _ = place(phrase([57, 60, 62, 88, 62, 60, 57]))

    assert [n["fret"] for n in placed[:3]] == [n["fret"] for n in reversed(placed[4:])]


def test_the_octave_ghost_is_the_copy_that_goes():
    """DAR-28: octave substitution is under 1%, so the real note is the one that
    is also there, and the copy can go without risking it."""
    run = []
    for i, pitch in enumerate([57, 60, 62, 64]):
        run.append(note(pitch, round(i * 0.15, 4)))
        run.append(note(pitch + 12, round(i * 0.15 + 0.004, 4), confidence=0.6))

    placed, dropped, _ = place(run)

    assert [n["pitch"] for n in placed] == [57, 60, 62, 64]
    assert {d["reason"] for d in dropped} == {"octave_double"}


def test_a_note_below_the_low_e_says_so_rather_than_vanishing():
    """A learner comparing the tab against the recording will hear it missing,
    and should find out from the file rather than wonder."""
    _, dropped, _ = place([note(35, 0.0), note(57, 0.3)])

    assert [(d["pitch"], d["reason"]) for d in dropped] == [(35, "out_of_range")]


def test_a_note_with_no_string_left_is_not_called_an_octave_double():
    """Seven chromatic notes at once nearly all live on the low E alone. They
    are unplayable, which is a different thing from being deduplicated."""
    _, dropped, _ = place([note(40 + i, 0.0, duration=0.5) for i in range(7)])

    assert {d["reason"] for d in dropped} == {"unreachable"}


def test_place_takes_an_empty_note_list():
    assert place([]) == ([], [], 0)


def test_shifts_ignore_an_event_played_on_open_strings():
    """The hand is wherever it already was, so the position the search recorded
    for it is not a move anybody makes."""
    _, _, shifts = place([note(69, 0.0), note(64, 0.3), note(69, 0.6)])

    assert shifts == 0


def test_a_whole_solo_is_arranged_in_well_under_a_second():
    """It runs in a container somebody is watching a progress bar for. 300-odd
    notes is a minute of busy playing, which is the clip length the product
    takes."""
    import time

    busy = [note(57 + (i * 5) % 20, round(i * 0.19, 4)) for i in range(340)]

    started = time.perf_counter()
    placed, _, _ = place(busy)

    assert time.perf_counter() - started < 1.0
    assert len(placed) == 340


# ---- bends ----


def test_bend_rise_reads_the_climb_in_semitones():
    """Basic Pitch's units are thirds of a semitone, so six of them is a tone."""
    assert bend_rise([0, 0, 1, 3, 5, 6, 6]) == 2.0


def test_bend_rise_ignores_a_note_too_short_to_say_anything():
    """Three frames is 35 ms. A bend nobody can hear is not one worth writing."""
    assert bend_rise([0, 6]) == 0.0


def test_bend_rise_does_not_read_a_fall_as_a_rise():
    assert bend_rise([6, 6, 5, 3, 1, 0, 0]) == 0.0


def test_a_note_that_bends_into_the_next_one_becomes_one_note():
    """One pluck whose pitch moves, which is what the contour says happened."""
    kept, absorbed = merge_bends(
        [note(62, 0.0, duration=0.3, bend=[0, 0, 1, 3, 5, 6, 6]), note(64, 0.32, duration=0.4)]
    )

    assert len(kept) == 1
    assert kept[0]["bend_semitones"] == 2
    # Held through the change, so it runs to the end of what was the second note.
    assert kept[0]["duration"] == pytest.approx(0.72)
    assert [(a["pitch"], a["reason"]) for a in absorbed] == [(64, "bend")]


def test_two_notes_with_a_flat_contour_stay_two_notes():
    """The check that makes this more than a guess about adjacent pitches: a
    re-plucked note does not bend up inside the note before it."""
    kept, absorbed = merge_bends(
        [note(62, 0.0, duration=0.3, bend=[0] * 7), note(64, 0.32, duration=0.4)]
    )

    assert len(kept) == 2
    assert absorbed == []


def test_a_gap_too_wide_is_not_a_bend():
    """A bend is continuous. Past the join window it is a new note."""
    kept, _ = merge_bends(
        [note(62, 0.0, duration=0.3, bend=[0, 0, 1, 3, 5, 6, 6]), note(64, 0.9, duration=0.4)]
    )

    assert len(kept) == 2


def test_an_interval_wider_than_a_tone_is_not_a_bend():
    """Two semitones is as far as most players go on a plain string."""
    kept, _ = merge_bends(
        [note(62, 0.0, duration=0.3, bend=[0, 0, 3, 6, 9, 9, 9]), note(66, 0.32, duration=0.4)]
    )

    assert len(kept) == 2


def test_a_note_absorbs_at_most_one_other():
    """Up a tone and up another tone is two plucks more often than one bend of
    four semitones, and this pass is not where that gets decided."""
    kept, absorbed = merge_bends(
        [
            note(62, 0.0, duration=0.2, bend=[0, 0, 1, 3, 5, 6, 6]),
            note(63, 0.21, duration=0.2, bend=[0, 0, 1, 2, 3, 3, 3]),
            note(64, 0.42, duration=0.2),
        ]
    )

    assert len(kept) == 2
    assert len(absorbed) == 1


def test_a_bend_survives_into_the_arrangement():
    placed, dropped, _ = arrange(
        [note(62, 0.0, duration=0.3, bend=[0, 0, 1, 3, 5, 6, 6]), note(64, 0.32, duration=0.4)]
    )

    assert len(placed) == 1
    assert placed[0]["bend"] == 2
    assert [d["reason"] for d in dropped] == ["bend"]


def test_arrange_reports_everything_it_left_out_in_time_order():
    """Bends and octave copies come out of different passes and go in one list."""
    notes = [
        note(62, 0.0, duration=0.3, bend=[0, 0, 1, 3, 5, 6, 6]),
        note(64, 0.32, duration=0.4),
        note(57, 1.0),
        note(69, 1.004, confidence=0.6),
    ]

    _, dropped, _ = arrange(notes)

    assert [d["onset"] for d in dropped] == sorted(d["onset"] for d in dropped)
    assert [d["reason"] for d in dropped] == ["bend", "octave_double"]


# ---- the file and the row ----


def test_document_carries_the_tuning_it_was_written_for():
    """A fret number means nothing without one."""
    doc = document([], [], stem="guitar", shifts=0)

    assert doc["tuning"] == [64, 59, 55, 50, 45, 40]
    assert doc["max_fret"] == 24
    assert doc["model"] == arrangement.MODEL


def test_document_keeps_the_notes_it_could_not_place():
    doc = document([{"fret": 5}], [{"pitch": 35, "reason": "out_of_range"}], stem="guitar", shifts=1)

    assert doc["notes"] == [{"fret": 5}]
    assert doc["dropped"] == [{"pitch": 35, "reason": "out_of_range"}]
    assert doc["shifts"] == 1


def test_the_row_carries_counts_and_not_notes():
    """It is re-read every few seconds by any screen watching a job."""
    placed, dropped, shifts = arrange(phrase([57, 60, 62, 64]))

    row = summarise(placed, dropped, tab_path="u/j/tab.json", shifts=shifts)

    assert row == {
        "tab_path": "u/j/tab.json",
        "note_count": 4,
        "dropped_count": 0,
        "bend_count": 0,
        "shifts": 0,
        "low_fret": min(n["fret"] for n in placed),
        "high_fret": max(n["fret"] for n in placed),
    }
    assert "notes" not in row


def test_the_row_survives_an_arrangement_with_nothing_in_it():
    """Every note below the low E is a transcription of a bass, and the row
    still has to say something."""
    placed, dropped, shifts = arrange([note(30, 0.0)])

    row = summarise(placed, dropped, tab_path="u/j/tab.json", shifts=shifts)

    assert row["note_count"] == 0
    assert row["dropped_count"] == 1
    assert row["low_fret"] == 0


# ---- fingering ----


def test_a_note_is_fingered_one_finger_per_fret_from_the_hand_position():
    """Index on the position, and one finger per fret above it."""
    assert [arrangement.finger_for(f, 5) for f in (5, 6, 7, 8)] == [1, 2, 3, 4]


def test_the_top_of_the_stretch_is_the_pinky_rather_than_a_fifth_finger():
    """The span is four frets wide, which is five frets of reach. The last one
    is the pinky stretching, because there is no fifth finger."""
    assert arrangement.finger_for(9, 5) == 4


def test_an_open_string_takes_no_finger():
    assert arrangement.finger_for(0, 0) == 0
    assert arrangement.finger_for(0, 7) == 0


def test_the_pentatonic_box_is_fingered_the_way_it_is_taught():
    """Index and ring on the inside strings, index and pinky on the outside
    two. Anyone who has been shown box 1 has been shown exactly this."""
    placed, _, _ = place(phrase([57, 60, 62, 64, 67, 69, 72]))

    assert [(n["fret"], n["finger"]) for n in placed] == [
        (7, 3), (5, 1), (7, 3), (5, 1), (8, 4), (5, 1), (8, 4),
    ]  # fmt: skip


def test_every_placed_note_says_which_finger_plays_it():
    """The lesson screen colours a note by its finger, so a note without one
    would have to be drawn in some fifth colour that means nothing."""
    placed, _, _ = place(phrase([57, 60, 62, 64, 67, 69, 72]))

    assert all(0 <= n["finger"] <= 4 for n in placed)


def test_a_chord_gives_each_note_its_own_finger():
    """An open E major. The A and D strings are both stopped at the 2nd fret,
    and one finger cannot be in two places, so it is middle and ring."""
    placed, dropped, _ = place([note(p, 0.0) for p in (40, 47, 52, 56, 59, 64)])

    assert dropped == []
    assert sorted((n["string"], n["fret"], n["finger"]) for n in placed) == [
        (1, 0, 0), (2, 0, 0), (3, 1, 1), (4, 2, 3), (5, 2, 2), (6, 0, 0),
    ]  # fmt: skip


def test_the_lowest_fret_of_a_shape_may_be_shared_because_that_is_a_barre():
    """An open A major: three strings stopped at the 2nd fret and nothing
    below them. One finger lying flat across all three is how plenty of people
    play it, and the alternative is claiming a fingering nobody asked for."""
    placed, _, _ = place([note(p, 0.0) for p in (45, 52, 57, 61, 64)])

    fretted = sorted(n["finger"] for n in placed if n["fret"] > 0)
    assert fretted == [1, 1, 1]


def test_a_run_is_unaffected_by_the_chord_rule():
    """Two notes have to be struck together before any of it applies."""
    placed, _, _ = place(phrase([57, 60, 62, 64, 67, 69, 72]))

    assert [n["finger"] for n in placed] == [3, 1, 3, 1, 4, 1, 4]
