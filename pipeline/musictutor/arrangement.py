"""Deciding where on the neck each transcribed note gets played (DAR-10).

A pitch is one number. A guitar can sound most pitches in four or five places,
and which one you pick is most of what makes a tab playable or useless. Picking
them one at a time cannot work, because the cost of a choice is paid by the
notes after it: fret 12 on the low E and fret 7 on the A string are the same
note, and the right answer depends entirely on where the hand already is. So
this is a search over the whole phrase rather than a rule applied per note.

Nothing here opens a file or a connection. The search is the part worth being
able to argue with, so it runs on a note list and returns a document, and the
container that fetches one and stores the other lives in `musictutor.app`.

Three decisions are made here, and the second and third fall out of the first:

  Where each note goes.  A dynamic program over hand positions. One position
  per event, chosen so the hand moves as little as it can get away with.

  Which copy of an octave double to keep.  Basic Pitch names the right pitch
  class in two registers at once on 13% of notes at the settings we use, and
  DAR-28 measured that almost none of those are the real note (octave
  substitution is under 1% everywhere, so the lower copy being wrong and the
  upper one right essentially does not happen). The pair is handed to the
  search as one event with two spellings and the reachability check picks one.

  Where a bend is written instead of a second note.  A note that slides a
  semitone or two into the next one is one pluck, not two, and Basic Pitch
  hands back the pitch contour that says so.

What this does not do is read rhythm. Nothing here quantises, estimates tempo
or writes bars: a tab needs all three and that is DAR-11. This produces where
the notes sit, with their onsets in seconds, which is what a fretboard player
(DAR-13) needs and all it needs.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence

# Standard tuning, string 1 first, which is the high E.
#
# String 1 is the high E and string 6 the low one. That is backwards from how
# the neck looks and it is what every tab, every chord chart and AlphaTab mean
# by a string number, so it is what goes in the file.
#
# Alternate tunings and capos are real and not here. Reading them off the
# uploader's own description is DAR-30; until then a tab for a clip in drop D
# will be wrong by a tone on one string and the notes below the low E will come
# back as out of range, which at least says something happened.
TUNING = (64, 59, 55, 50, 45, 40)

# How far up the neck we will write. 24 because the transcription's frequency
# window stops just past the 24th fret of the high E, so a note the model can
# produce is a note this can place. Most guitars stop at 21 or 22, which is a
# reason to prefer low positions and not a reason to refuse high ones: the DAR-3
# clips produced no note above the 24th fret at all.
MAX_FRET = 24

# Frets the fretting hand covers without moving, counted as a difference, so 4
# means a hand at the 5th fret reaches 5 through 9. That is a stretch low down
# and comfortable above the 7th, which is the usual compromise. Open strings do
# not count against it: an open string is not fretted and needs no finger.
MAX_SPAN = 4

# Notes starting this close together are one event and must sit on different
# strings. A strummed chord spreads over a few tens of milliseconds and Basic
# Pitch reads audio in frames of about 11.6 ms, so anything tighter would split
# a chord in two and anything much wider would start merging a fast run.
#
# This is deliberately onset proximity and not time overlap. A note still
# ringing while the next is played does not need its own string in a tab, and
# treating it as if it did would mean tracking held voices, which is a much
# larger problem than this ticket.
EVENT_SEC = 0.05

# Six strings, six notes at once. Anything beyond that is the model hearing
# harmonics, and the quietest go first.
MAX_VOICES = len(TUNING)

# Per fret of hand movement between one event and the next, when there is no
# time to make it. Everything below is measured against this one.
SHIFT_COST = 1.0

# A gap this long makes a shift nearly free. Below it the cost tapers in: a
# position change in the middle of a run is the thing that makes a tab
# unplayable, and the same change after a rest is what a guitarist does without
# thinking about it.
SHIFT_FREE_SEC = 0.6

# What remains of a shift's cost once there is all the time in the world. Not
# zero, because a tab that wanders the neck between phrases for no reason is
# still a worse tab than one that stays.
SHIFT_FLOOR = 0.1

# Per fret of hand position, per event, for sitting high up the neck. Charged
# against the position rather than the note so a chord does not pay it six
# times, and cumulative over a phrase, so a passage that could be played lower
# will be while a single high note never drags the hand up there on its own.
POSITION_COST = 0.04

# Per fret, for the note itself. Tiny, because within one hand position every
# fret is equally reachable and this only decides between two spellings that are
# both in reach: fret 5 on the B string against fret 9 on the G, where the lower
# one keeps the hand anchored on the index finger. It must stay far below
# OPEN_COST, or an open string starts looking free again.
FRET_COST = 0.02

# For using an open string while the hand is up the neck. An open string costs
# no finger, which is exactly why a cost model without this line writes the open
# high E into the middle of a phrase sitting at the 5th fret. It is not free: it
# breaks the shape the hand is holding, it sounds different from the fretted
# notes around it, and it cannot be bent or vibratoed, which on a solo is most
# of the expression. At the nut, where the hand is already there, it is free.
OPEN_COST = 0.5

# Weighs a note's own confidence, which only matters as a tiebreak between two
# spellings of an octave double. The DAR-3 spike established that confidence
# cannot separate a ghost from a real octave, because the quieter copy runs at
# 70 to 100% of its partner, so this is a nudge where the geometry is
# indifferent and nothing more.
CONFIDENCE_COST = 0.5

# Leaving an event out entirely. Not a weight so much as a sentinel: a missing
# note is worse to learn from than any fingering, however awkward, so this has
# to stay out of reach of every other cost added together over a long phrase.
# Finite rather than infinite because some notes genuinely cannot be played, and
# a note below the low E has nowhere to go on a guitar in standard tuning.
UNPLACEABLE_COST = 500.0

# Basic Pitch's pitch bends are per-frame offsets in thirds of a semitone, from
# CONTOURS_BINS_PER_SEMITONE in basic_pitch.constants. Written down rather than
# imported because this module does not get to depend on basic-pitch.
BEND_UNITS_PER_SEMITONE = 3

# The widest interval we will call a bend rather than two notes. Two semitones
# is a full-tone bend, which is as far as most players go on a plain string and
# as far as MIDI's own pitch-bend range reaches by default.
BEND_MAX_SEMITONES = 2

# How close the second note has to start to the first one's end. A bend is one
# pluck held through a pitch change, so the two halves are continuous; a gap
# much past this is a new note.
BEND_JOIN_SEC = 0.08

# How much of the interval the contour has to actually climb before we believe
# it. At 0.6 a semitone bend needs the contour to reach two thirds of a
# semitone, which is two of Basic Pitch's three bins and well inside the range
# its estimator is weighted to trust.
BEND_SUPPORT = 0.6

# Which arranger produced a file, recorded in it. Same reasoning as
# transcription.MODEL: a later run with a different search has to be told apart
# from this one, and every cost above is a number somebody will want to change.
MODEL = "fretboard-dp-1"

PLACES = 4


def candidates(pitch: int, *, tuning: Sequence[int] = TUNING, max_fret: int = MAX_FRET):
    """Every (string, fret) that sounds `pitch`, string 1 first.

    Empty for a pitch the instrument cannot reach, which is an answer and not a
    failure: the transcription's frequency window runs below the low E on
    purpose, because a seven string and a bass both live down there.
    """
    found = []
    for index, open_pitch in enumerate(tuning):
        fret = pitch - open_pitch
        if 0 <= fret <= max_fret:
            found.append((index + 1, fret))
    return found


def in_reach(fret: int, position: int, *, span: int = MAX_SPAN) -> bool:
    """True if a hand at `position` can play `fret` without moving.

    Fret 0 is always reachable. An open string is the one note on a guitar that
    costs no finger and no hand position, which is why it is the escape hatch
    the search leans on to get through a wide leap.
    """
    return fret == 0 or position <= fret <= position + span


def finger_for(fret: int, position: int) -> int:
    """Which finger plays `fret` with the hand at `position`. 0 is an open string.

    One finger per fret, index at the position, which is what a teacher says
    first and what the lesson screen colours notes by. The fifth fret of the
    span is the pinky stretching rather than a fifth finger, so it folds into 4.

    This belongs here and not in the player because the hand position is the
    one thing the search worked out and the file does not carry. Reading a
    finger off a fret number alone means guessing where the hand was, which is
    the question this whole module exists to answer.
    """
    if fret == 0:
        return 0
    return min(4, max(1, fret - position + 1))


def fingers_for(placements: Sequence[tuple[int, int, int]], position: int) -> dict[int, int]:
    """Finger per note for one event, keyed by note index.

    One finger per fret gets a run right and a chord wrong, because two notes
    on the same fret of different strings need two fingers, and an open E
    major has exactly that: the A and D strings both stopped at the 2nd fret
    while the G string is stopped at the 1st.

    Except when the shared fret is the lowest one the shape uses, which is a
    barre. One finger lying flat across several strings is how every guitarist
    plays an F, and it is a perfectly ordinary way to play an open A. So the
    lowest fret of a shape may be shared, and every fret above it hands out a
    finger each, counting up from the lowest string, which is the order a hand
    falls into when it closes on a chord.
    """
    base = {index: finger_for(fret, position) for index, _, fret in placements}
    fretted = [fret for _, _, fret in placements if fret > 0]
    if len(fretted) < 2:
        return base

    lowest = min(fretted)
    by_fret: dict[int, list[tuple[int, int]]] = {}
    for index, string, fret in placements:
        if fret > lowest:
            by_fret.setdefault(fret, []).append((string, index))

    for group in by_fret.values():
        if len(group) < 2:
            continue
        # Lowest-sounding string first: it is the one the hand reaches with
        # the finger nearest the shared fret below it.
        group.sort(reverse=True)
        for offset, (_, index) in enumerate(group):
            base[index] = min(4, base[index] + offset)
    return base


def bend_rise(bend: Sequence[int]) -> float:
    """Semitones the pitch contour climbs over the course of one note.

    Measured from where the note settles at its start to the highest it reaches
    later, both taken from Basic Pitch's own per-frame contour. The start is a
    median rather than the first value because the first frame or two of a
    plucked note is the attack, where the estimator has the least to work with
    and swings furthest.

    Zero for a note too short to say anything about. Three frames is 35 ms, and
    a bend nobody can hear is not one worth writing down.
    """
    if len(bend) < 3:
        return 0.0
    third = max(1, len(bend) // 3)
    head = sorted(bend[:third])[third // 2]
    peak = max(bend[third:])
    return max(0.0, (peak - head) / BEND_UNITS_PER_SEMITONE)


def merge_bends(notes: Sequence[Mapping]) -> tuple[list[dict], list[dict]]:
    """Fold a note that is really the top of a bend into the note below it.

    Returns the notes that survive and the ones absorbed. A bend is one pluck
    whose pitch moves, so the pair becomes a single note held through the
    change: the first note keeps its onset and string, takes the pair's whole
    length, and carries how far it bends.

    Three things have to agree before a pair is merged, and all three are cheap
    to get wrong on their own. The interval has to be a tone or less, the second
    note has to start as the first one ends, and the first note's own pitch
    contour has to have already climbed most of the way there. The last is what
    makes this more than a guess about two adjacent notes: Basic Pitch measured
    the pitch going up inside the first note, and a re-plucked note does not do
    that.

    Honest about what this is: the thresholds above are reasoned from Basic
    Pitch's own units and have not been scored against playing where the bends
    are known. They are set so the pass fires rarely rather than often, because
    a bend written where there was none loses a note and a bend missed only
    costs a tab that says to pluck twice.
    """
    kept: list[dict] = []
    absorbed: list[dict] = []
    taken = set()

    for i, note in enumerate(notes):
        if i in taken:
            continue
        current = dict(note)
        # Only ever one merge per note. A note that bends up a tone and then up
        # another tone is two bends and two plucks more often than it is one
        # three-semitone bend, and this pass is not the place to decide which.
        for j in range(i + 1, len(notes)):
            later = notes[j]
            if j in taken:
                continue
            gap = float(later["onset"]) - (float(current["onset"]) + float(current["duration"]))
            if gap > BEND_JOIN_SEC:
                # Sorted by onset, so everything after this one is further away.
                break
            step = int(later["pitch"]) - int(current["pitch"])
            if not 0 < step <= BEND_MAX_SEMITONES:
                continue
            if bend_rise(current.get("bend") or ()) < step * BEND_SUPPORT:
                continue
            end = float(later["onset"]) + float(later["duration"])
            current["duration"] = round(end - float(current["onset"]), PLACES)
            current["bend_semitones"] = step
            taken.add(j)
            # Trimmed to the same shape the other dropped notes have, which
            # means dropping its own bend contour. Nothing reads the tab file
            # for a note that is not in the tab.
            absorbed.append(
                {
                    "pitch": int(later["pitch"]),
                    "onset": float(later["onset"]),
                    "duration": float(later["duration"]),
                    "reason": "bend",
                }
            )
            break
        kept.append(current)

    return kept, absorbed


def group_events(notes: Sequence[Mapping]) -> list[list[int]]:
    """Indices of the notes that start together, as one list per event.

    Measured from the first onset in the event rather than the previous one, so
    a fast run cannot chain itself into a single event of forty notes.
    """
    events: list[list[int]] = []
    anchor = None
    for i, note in enumerate(notes):
        onset = float(note["onset"])
        if anchor is None or onset - anchor > EVENT_SEC:
            events.append([])
            anchor = onset
        events[-1].append(i)
    return events


def voices(notes: Sequence[Mapping], indices: Sequence[int]) -> list[list[int]]:
    """The event's notes grouped into things to play, octave copies together.

    One voice is one note the guitar will sound. A voice with several entries is
    an octave double: the same pitch class in two or three registers at once,
    where the search keeps whichever spelling its hand can reach and the rest
    are reported as dropped.

    The collapse only happens when the whole event is one chain of octaves,
    which is the shape a ghost takes. Basic Pitch doubles a note it already
    found, so the event it produces is that note and its copy and nothing else.
    An event holding more than one pitch class is a chord, and the octaves
    inside a chord are there because somebody played them: a bare E, its octave
    and its double octave are three of the six notes of an open E major, and an
    earlier version of this function quietly deleted two of them.

    What this still gets wrong is a deliberate octave double-stop played on its
    own in a solo, which comes out as one note. DAR-28 puts octave pairs at 1.2%
    of ground-truth notes on solo material, which is what this product is for,
    against 29.5% on comping, which it is not, and found that removing every
    octave double outright moved its F1 up rather than down. So this is the
    direction to be wrong in, and it is not free.

    Quietest voices beyond six are dropped, because a guitar has six strings.
    """
    by_pitch: dict[int, list[int]] = {}
    for i in indices:
        by_pitch.setdefault(int(notes[i]["pitch"]), []).append(i)

    chains: list[list[int]] = []
    seen: set[int] = set()
    for pitch in sorted(by_pitch):
        if pitch in seen:
            continue
        chain, step = [], pitch
        while step in by_pitch:
            seen.add(step)
            chain.extend(by_pitch[step])
            step += 12
        chains.append(chain)

    # More than one chain means more than one pitch class, which means a chord.
    # Every note is its own voice and the string assignment sorts them out.
    found = chains if len(chains) == 1 else [[i] for i in indices]

    if len(found) > MAX_VOICES:
        found.sort(key=lambda v: -max(float(notes[i]["confidence"]) for i in v))
        found = found[:MAX_VOICES]
    # Back into pitch order, so a tab's strings read the way the event sounds.
    found.sort(key=lambda v: min(int(notes[i]["pitch"]) for i in v))
    return found


def _options(notes, voice, position, tuning, max_fret):
    """Every way one voice can be played with the hand at `position`, cheapest first.

    Each is ((note index, string, fret), cost), with (None, cost) last for
    leaving the voice out, which is always available and always expensive.
    """
    out = []
    for i in voice:
        confidence = float(notes[i].get("confidence") or 0.0)
        for string, fret in candidates(int(notes[i]["pitch"]), tuning=tuning, max_fret=max_fret):
            if in_reach(fret, position):
                cost = fret * FRET_COST + (1.0 - confidence) * CONFIDENCE_COST
                if fret == 0 and position > 0:
                    cost += OPEN_COST
                out.append(((i, string, fret), cost))
    out.sort(key=lambda option: option[1])
    out.append((None, UNPLACEABLE_COST))
    return out


def _cheapest(options, index, used, running, chosen, best):
    """Cheapest assignment of options[index:] that does not reuse a string.

    Plain recursion over at most six voices, with the one prune that matters: a
    partial assignment already dearer than the best complete one cannot become
    cheaper, because every cost here is positive. Options arrive cheapest first,
    so a bound worth pruning against is found in the first descent.

    Writes its answer into `best`, which is [cost, placements], rather than
    returning it, so the accumulator is built once instead of at every level.
    """
    if running >= best[0]:
        return
    if index == len(options):
        best[0], best[1] = running, list(chosen)
        return
    for placement, cost in options[index]:
        if placement is None:
            _cheapest(options, index + 1, used, running + cost, chosen, best)
            continue
        if placement[1] in used:
            continue
        chosen.append(placement)
        _cheapest(options, index + 1, used | {placement[1]}, running + cost, chosen, best)
        chosen.pop()


def _best_in_position(notes, voice_list, position, tuning, max_fret):
    """What this event costs with the hand at `position`, and where its notes go."""
    options = [_options(notes, voice, position, tuning, max_fret) for voice in voice_list]
    best: list = [float("inf"), []]
    _cheapest(options, 0, frozenset(), 0.0, [], best)
    return best[0] + position * POSITION_COST, best[1]


def _shift_cost(delta: int, gap_sec: float) -> float:
    """What moving the hand `delta` frets costs, given `gap_sec` to do it in."""
    if delta == 0:
        return 0.0
    ease = min(1.0, max(0.0, gap_sec) / SHIFT_FREE_SEC)
    return delta * SHIFT_COST * (1.0 - (1.0 - SHIFT_FLOOR) * ease)


def place(
    notes: Sequence[Mapping],
    *,
    tuning: Sequence[int] = TUNING,
    max_fret: int = MAX_FRET,
) -> tuple[list[dict], list[dict], int]:
    """Put every note somewhere on the neck. Returns placed, dropped, and shifts.

    The dynamic program: one hand position per event, the cost of an event
    being what its notes cost there, the cost of a transition being how far the
    hand moves and how long it has to move in. Working forward keeps the best
    way of reaching every position after every event, so the cheapest reading
    of the whole phrase comes out of one pass and a walk back through it.

    This is the part that makes a tab playable. A per-note choice would take
    the easiest spelling of each note in turn and leave the hand somewhere the
    next note cannot be reached from, which is the usual complaint about
    generated tabs and the reason this ticket exists.
    """
    if not notes:
        return [], [], 0

    events = group_events(notes)
    voice_lists = [voices(notes, indices) for indices in events]
    positions = range(max(1, max_fret - MAX_SPAN + 1))

    # For every event, what each position costs and what it does with the notes.
    per_event = [
        {p: _best_in_position(notes, voice_list, p, tuning, max_fret) for p in positions}
        for voice_list in voice_lists
    ]

    # total[p] is the cheapest way to arrive at position p having played every
    # event so far, and came[p] the position it was reached from.
    total = {p: per_event[0][p][0] for p in positions}
    trail: list[dict[int, int]] = []

    for index in range(1, len(events)):
        gap = float(notes[events[index][0]]["onset"]) - float(notes[events[index - 1][0]]["onset"])
        came, fresh = {}, {}
        for p in positions:
            best_prev, best_cost = None, float("inf")
            for prev in positions:
                cost = total[prev] + _shift_cost(abs(p - prev), gap)
                if cost < best_cost:
                    best_prev, best_cost = prev, cost
            came[p] = best_prev
            fresh[p] = best_cost + per_event[index][p][0]
        trail.append(came)
        total = fresh

    end = min(positions, key=lambda p: total[p])
    path = [end]
    for came in reversed(trail):
        path.append(came[path[-1]])
    path.reverse()
    hand = _seat(path, per_event)

    placed: list[dict] = []
    seated: set[int] = set()
    # Which voice each note belonged to, so a dropped note can say why. Losing
    # the coin toss inside an octave chain and never having a string free are
    # different things, and only the first one is the dedup working as intended.
    voice_of = {
        i: (index, number)
        for index, voice_list in enumerate(voice_lists)
        for number, voice in enumerate(voice_list)
        for i in voice
    }
    sounded: set[tuple[int, int]] = set()
    for index, position in enumerate(path):
        placements = per_event[index][position][1]
        fingers = fingers_for(placements, hand[index])
        for note_index, string, fret in placements:
            sounded.add(voice_of[note_index])
            note = notes[note_index]
            seated.add(note_index)
            placed.append(
                {
                    "pitch": int(note["pitch"]),
                    "onset": float(note["onset"]),
                    "duration": float(note["duration"]),
                    "confidence": float(note["confidence"]),
                    "string": string,
                    "fret": fret,
                    "finger": fingers[note_index],
                    **({"bend": note["bend_semitones"]} if note.get("bend_semitones") else {}),
                }
            )
    placed.sort(key=lambda n: (n["onset"], -n["pitch"]))

    dropped = [
        {
            "pitch": int(notes[i]["pitch"]),
            "onset": float(notes[i]["onset"]),
            "duration": float(notes[i]["duration"]),
            "reason": _why_dropped(notes[i], voice_of.get(i), sounded, tuning, max_fret),
        }
        for i in range(len(notes))
        if i not in seated
    ]
    dropped.sort(key=lambda n: (n["onset"], n["pitch"]))

    return placed, dropped, _count_shifts(hand, path, per_event)


def _why_dropped(note, voice, sounded, tuning, max_fret) -> str:
    """Why one note did not make it into the tab.

    Three different things, and they want telling apart by anyone reading the
    file. `octave_double` is the dedup working: this event was played, in
    another register. `out_of_range` is a note the instrument cannot sound at
    all, which on a guitar in standard tuning is anything under the low E.
    `unreachable` is the awkward one: the note exists on the neck and there was
    no way to get to it, because every string it lives on was already taken by
    another note of the same chord.
    """
    if voice is not None and voice in sounded:
        return "octave_double"
    if not candidates(int(note["pitch"]), tuning=tuning, max_fret=max_fret):
        return "out_of_range"
    return "unreachable"


def _seat(path: Sequence[int], per_event: Sequence[Mapping]) -> list[int]:
    """Where the hand really sits, given the positions the search chose.

    The search has no reason to prefer one position to another once both reach
    every note, and the cost of being up the neck makes it take the lowest, so
    a run that lives on frets 5, 7 and 8 comes back as a hand at the 4th fret
    with nothing under the index finger. That is the same notes and the wrong
    shape, and the shape is what gets taught: the first finger anchors on the
    lowest note the hand plays, and the rest follow it.

    So each unbroken stretch at one position is slid up to the lowest fret it
    actually uses. That can only shrink the stretch, never break it, because a
    hand at the lowest used fret still reaches four above it and the search has
    already proved nothing sits higher than that. An event played on open
    strings alone has no fret to anchor to and keeps whatever its neighbours
    are holding.
    """
    seated = list(path)
    start = 0
    for index in range(len(path) + 1):
        if index < len(path) and path[index] == path[start]:
            continue
        frets = [
            fret
            for i in range(start, index)
            for _, _, fret in per_event[i][path[i]][1]
            if fret > 0
        ]
        if frets:
            for i in range(start, index):
                seated[i] = min(frets)
        start = index
    return seated


def _count_shifts(hand: Sequence[int], path: Sequence[int], per_event: Sequence[Mapping]) -> int:
    """How many times the hand actually moves, which is the playability number.

    Counted off the seated positions, because two stretches the search called
    the 4th and the 5th fret that both come down to a hand at the 5th are one
    hand that never moved.

    Only events with a fretted note count. An event played entirely on open
    strings is played with the hand wherever it already was, so the position
    the search happened to record for it is not a move anybody makes.
    """
    held = None
    shifts = 0
    for index, position in enumerate(hand):
        if not any(fret > 0 for _, _, fret in per_event[index][path[index]][1]):
            continue
        if held is not None and position != held:
            shifts += 1
        held = position
    return shifts


def arrange(
    notes: Sequence[Mapping],
    *,
    tuning: Sequence[int] = TUNING,
    max_fret: int = MAX_FRET,
) -> tuple[list[dict], list[dict], int]:
    """The whole thing: bends folded in, then every note placed.

    Returns the notes as played, the ones that did not make it with a reason
    each, and how many times the hand moves.
    """
    merged, absorbed = merge_bends(notes)
    placed, dropped, shifts = place(merged, tuning=tuning, max_fret=max_fret)
    left_out = absorbed + dropped
    left_out.sort(key=lambda n: (n["onset"], n["pitch"]))
    return placed, left_out, shifts


def document(
    placed: Sequence[Mapping],
    dropped: Sequence[Mapping],
    *,
    stem: str,
    shifts: int,
    phrases: Sequence[Mapping] = (),
    tuning: Sequence[int] = TUNING,
    max_fret: int = MAX_FRET,
) -> dict:
    """The tab file, which is what the lesson is built from.

    Carries the tuning it was written for, because a fret number means nothing
    without one, and the notes it could not place, because a learner comparing
    the tab against the recording will hear them and deserves to find out from
    us rather than wonder.

    Basic Pitch's per-frame bend contour does not come through. The arranger has
    already read it and turned it into the one thing a tab can say, and it is
    the largest field in the transcription.

    `phrases` comes from `musictutor.phrasing` and is where the lesson is, as
    opposed to where the notes are. It rides in this file rather than a second
    one because a phrase is a pair of indices into `notes` and is meaningless
    without them: two files could disagree, and one cannot.
    """
    return {
        "model": MODEL,
        "tuning": list(tuning),
        "max_fret": max_fret,
        "stem": stem,
        "shifts": shifts,
        "notes": list(placed),
        "dropped": list(dropped),
        "phrases": list(phrases),
    }


def summarise(
    placed: Sequence[Mapping],
    dropped: Sequence[Mapping],
    *,
    tab_path: str,
    shifts: int,
) -> dict:
    """What the job row carries about an arrangement.

    The same bargain as transcription.summarise: paths and counts here, notes in
    storage. This row is re-read every few seconds by any screen watching a job,
    and the fret numbers are nobody's business until a lesson is opened.

    `shifts` and the fret range are in because they are how a tab gets judged
    without opening it. A sixty-second solo that moves the hand ninety times is
    a bad arrangement whatever its note count says.
    """
    frets = [int(note["fret"]) for note in placed]
    return {
        "tab_path": tab_path,
        "note_count": len(placed),
        "dropped_count": len(dropped),
        "bend_count": sum(1 for note in placed if note.get("bend")),
        "shifts": shifts,
        "low_fret": min(frets) if frets else 0,
        "high_fret": max(frets) if frets else 0,
    }
