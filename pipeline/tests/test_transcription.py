"""What Basic Pitch's output becomes before anything else reads it."""

import pytest

from musictutor import transcription
from musictutor.transcription import document, note_list, summarise


def raw(onset=1.0, offset=1.5, pitch=64, confidence=0.9, bend=None):
    """One note the way basic_pitch.inference.predict hands it over."""
    return (onset, offset, pitch, confidence, bend)


# ---- note_list ----


def test_note_list_keeps_what_the_ticket_asks_for():
    """Pitch, onset, duration, confidence and bend. DAR-9 names all five."""
    assert note_list([raw(1.0, 1.5, 64, 0.9, [12, -4])]) == [
        {"pitch": 64, "onset": 1.0, "duration": 0.5, "confidence": 0.9, "bend": [12, -4]}
    ]


def test_note_list_sorts_by_onset_then_pitch():
    """Basic Pitch's order is its decoder's, which makes two runs incomparable."""
    notes = note_list([raw(2.0, 2.5, 60), raw(1.0, 1.4, 67), raw(1.0, 1.4, 55)])

    assert [(n["onset"], n["pitch"]) for n in notes] == [(1.0, 55), (1.0, 67), (2.0, 60)]


@pytest.mark.parametrize("offset", [1.0, 0.5])
def test_note_list_drops_a_note_that_ends_before_it_starts(offset):
    """Not a short note. A decoder that disagreed with itself."""
    assert note_list([raw(1.0, offset)]) == []


def test_note_list_survives_a_note_with_no_bends():
    """predict can be asked not to produce them, and then the field is None."""
    assert note_list([raw(bend=None)])[0]["bend"] == []


def test_note_list_survives_a_tuple_with_no_bend_field_at_all():
    assert note_list([(1.0, 1.5, 64, 0.9)])[0]["bend"] == []


def test_note_list_rounds_times_and_confidence_but_not_pitch():
    """A pitch is a whole number of semitones or it is not a pitch."""
    note = note_list([raw(0.123456, 0.567891, 64.0, 0.7654321)])[0]

    assert note == {
        "pitch": 64,
        "onset": 0.1235,
        "duration": 0.4444,
        "confidence": 0.7654,
        "bend": [],
    }


def test_note_list_is_empty_for_a_stem_with_nothing_in_it():
    assert note_list([]) == []


# ---- the file that gets written ----


def test_document_records_what_produced_the_notes():
    notes = note_list([raw()])

    written = document(notes, stem="guitar")

    assert written["model"] == transcription.MODEL
    assert written["stem"] == "guitar"
    assert written["params"] == transcription.PARAMS
    assert written["notes"] == notes


def test_document_does_not_hand_out_the_settings_to_edit():
    """A caller holding the real PARAMS could change them for every later job."""
    written = document([], stem="guitar")
    written["params"]["onset_threshold"] = 0.01

    assert transcription.PARAMS["onset_threshold"] == 0.6


def test_document_can_be_told_which_settings_were_used():
    written = document([], stem="bass", params={"onset_threshold": 0.4})

    assert written["params"] == {"onset_threshold": 0.4}


# ---- what the row carries ----


def test_summarise_carries_paths_and_a_count_and_not_the_notes():
    """The row is re-read every couple of seconds. The notes stay in storage."""
    row = summarise(note_list([raw(), raw(2.0, 2.5)]), notes_path="n.json", midi_path="n.mid")

    assert row == {"notes_path": "n.json", "midi_path": "n.mid", "note_count": 2}
