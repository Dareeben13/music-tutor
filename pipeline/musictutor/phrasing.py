"""Splitting a solo into chunks somebody can actually learn (DAR-15).

Handing a learner 300 notes and a play button is handing them a tab. Teaching
is handing them eight bars, saying what is hard about those eight bars, and
telling them which eight bars to start with. That is all this module does, and
it is the difference between the two products.

Nothing here opens a file or a connection, and nothing here calls a model. The
tutor writes prose (DAR-16) and it writes it about these phrases; the phrases
themselves are arithmetic over note onsets, because a boundary you can argue
with is worth more than a boundary a model guessed. When DAR-16 disagrees with
a cut it can say so, and we will have a number to point at.

Three signals say "the phrase ended here", in descending order of how much they
can be trusted:

  A rest.  Silence between one note ending and the next starting. The strongest
  signal there is, because a player breathing is a player finishing a thought.
  Measured against the clip's own pace as well as an absolute floor, since a
  third of a second is a chasm in a sixteenth-note run and nothing at all in a
  slow blues.

  A turn.  A run climbing for four notes and then falling is two gestures, not
  one, and the top note belongs to the climb.

  A shift.  The hand moving five frets or more. The arranger has already fought
  to avoid these, so one that survived is there because the music demanded it,
  which usually means a new idea.

What is not here is bar boundaries, which the ticket asks for. There are no
bars: nothing in the pipeline estimates tempo or quantises, and inventing a
downbeat to cut on would put every cut in the wrong place for the whole clip
rather than some of them. That is DAR-11, and when it lands a bar line belongs
in this list above the turn and below the rest.

Difficulty is a weighted sum of four things a guitarist would name if you asked
them why a passage is hard: how fast it goes, how far it jumps, how far the hand
has to stretch, and how much of it is bent rather than plucked. The weights are
guesses, in the sense that every number in `arrangement` is a guess, and the
same cure applies: they are named, they are in one place, and a musician who
says a phrase is rated wrong is telling us which one to move.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from statistics import fmean, median

from musictutor.arrangement import MAX_SPAN, group_events

# Silence this long ends a phrase whatever else is going on. Shorter than a
# player's natural breath on purpose: a cut that lands mid-thought is annoying,
# and a phrase that runs on through a rest is unlearnable.
REST_SEC = 0.35

# Or this many times the clip's own median gap between notes, whichever is
# longer. A fast run makes every pause look like a rest; this is what stops a
# shred clip coming back as forty one-note phrases.
REST_RATIO = 2.5

# Frets of hand movement that count as the hand moving rather than a finger
# reaching. One past MAX_SPAN, so a jump a stretched hand could just about
# cover is not called a shift.
SHIFT_FRETS = MAX_SPAN + 1

# How many notes a run has to climb or fall before its turn ends a phrase.
# Three notes changing direction is a shape inside a phrase; five is two
# phrases.
RUN_NOTES = 4

# No phrase shorter than this stands on its own. One or two notes is not
# something to practise, it is something that belongs to the phrase beside it.
#
# Counted in events, not notes, here and in MAX_EVENTS below. A strummed chord
# is one thing to learn however many strings it uses, so six notes at once is
# not a phrase and six notes in a row is.
MIN_EVENTS = 3

# Nor longer than either of these. Both are about what somebody can hold in
# their head and hands at once, which is the only thing a phrase is for.
MAX_EVENTS = 24
MAX_SEC = 12.0

# Notes a second that counts as flat out, and the floor it is measured from.
# Two a second is quarter notes at 120, four is eighths, eight is sixteenths,
# and ten is past where most people can play a solo cleanly at all. Counted in
# events for the same reason as MIN_EVENTS: a chord is one pluck, and a phrase
# of four chords is not four times as fast as a phrase of one.
FAST_NPS = 10.0
EASY_NPS = 2.0

# Average interval, in semitones, that counts as leaping about. Stepwise
# playing averages one or two; an arpeggio averages four; ten means the line is
# jumping octaves.
WIDE_SEMITONES = 10.0
STEP_SEMITONES = 2.0

# Frets past a hand's reach that counts as a full stretch. A phrase inside one
# position scores nothing here.
WIDE_SPAN = 8

# What each part of the rating is worth. Speed first because it is what stops
# people, and technique last because one bend in a phrase is a detail while a
# phrase of nothing but bends is a different skill.
WEIGHTS = {"speed": 0.4, "leap": 0.25, "stretch": 0.2, "technique": 0.15}

# Where the named bands sit on the 0 to 1 scale.
EASY_BELOW = 0.3
HARD_ABOVE = 0.6

# How far down the recorded speed a phrase gets taken to practise it. The hard
# end is 0.4 because slower than that stops sounding like music and starts
# sounding like a metronome, and a learner cannot hear a phrase they cannot
# feel. Playing it back at these speeds is DAR-14; until then this is advice.
SLOWEST = 0.4
TEMPO_STEP = 0.05

# Which splitter produced a set of phrases, recorded in the file, for the same
# reason arrangement.MODEL is.
MODEL = "phrases-rest-turn-shift-1"


def _anchor(notes: Sequence[Mapping], indices: Sequence[int], carried: int) -> int:
    """Where the hand is for one event, in frets.

    The lowest fretted note, because that is what the index finger is on and
    the rest of the hand follows it. Open strings are not fretted and say
    nothing about where the hand is, so an event of nothing but open strings
    keeps whatever the hand was doing before.
    """
    frets = [int(notes[i]["fret"]) for i in indices if int(notes[i]["fret"]) > 0]
    return min(frets) if frets else carried


def events(notes: Sequence[Mapping]) -> list[dict]:
    """One record per thing the hand does, in order.

    A chord is one event. Everything downstream works on these rather than on
    notes, because a phrase can never start in the middle of a chord and
    working on notes would let it.
    """
    out: list[dict] = []
    anchor = 0
    for indices in group_events(notes):
        members = [notes[i] for i in indices]
        anchor = _anchor(notes, indices, anchor)
        out.append(
            {
                "indices": list(indices),
                "onset": min(float(n["onset"]) for n in members),
                "end": max(float(n["onset"]) + float(n.get("duration") or 0.0) for n in members),
                # The top note carries the line. In a chord the melody is on
                # top, and in a single note it is the note.
                "pitch": max(int(n["pitch"]) for n in members),
                "anchor": anchor,
                "low_fret": min(int(n["fret"]) for n in members),
                "high_fret": max(int(n["fret"]) for n in members),
                "bends": sum(1 for n in members if n.get("bend")),
                "size": len(indices),
                "confidence": fmean(float(n.get("confidence") or 0.0) for n in members),
            }
        )
    return out


def pace(evs: Sequence[Mapping]) -> float:
    """The clip's own idea of how far apart two notes normally are, in seconds.

    The median rather than the mean, because one four-second held note at the
    end would otherwise decide what a rest is for the whole clip.
    """
    gaps = [evs[i]["onset"] - evs[i - 1]["onset"] for i in range(1, len(evs))]
    return median(gaps) if gaps else 0.0


def rest_threshold(evs: Sequence[Mapping]) -> float:
    """How much silence it takes to end a phrase in this particular clip."""
    return max(REST_SEC, REST_RATIO * pace(evs))


def _runs(evs: Sequence[Mapping]) -> list[int]:
    """For each event, how many steps the line has been going one way.

    Index 0 is 0, and a reversal resets to 1. Used only to decide whether a
    turn is the end of something or a wiggle inside it.
    """
    lengths = [0] * len(evs)
    direction = 0
    for i in range(1, len(evs)):
        step = evs[i]["pitch"] - evs[i - 1]["pitch"]
        now = (step > 0) - (step < 0)
        if now == 0:
            # A repeated note continues whatever was happening.
            lengths[i] = lengths[i - 1]
            continue
        lengths[i] = lengths[i - 1] + 1 if now == direction else 1
        direction = now
    return lengths


def cuts(evs: Sequence[Mapping]) -> dict[int, str]:
    """Which event indices start a new phrase, and what said so.

    Keyed by index into `evs`, so index 0 is never in here: a phrase starting
    at the beginning started because the clip did.
    """
    if len(evs) < 2:
        return {}

    silence = rest_threshold(evs)
    runs = _runs(evs)
    found: dict[int, str] = {}

    direction = 0
    for i in range(1, len(evs)):
        step = evs[i]["pitch"] - evs[i - 1]["pitch"]
        now = (step > 0) - (step < 0)

        gap = evs[i]["onset"] - evs[i - 1]["end"]
        if gap >= silence:
            found[i] = "rest"
        elif now != 0 and now != direction and runs[i - 1] >= RUN_NOTES:
            # The run that just ended was long enough to be a gesture, and the
            # line has turned around. The note at the top of the climb belongs
            # to the climb, so the cut goes here, at the first note coming back.
            found[i] = "turn"
        elif abs(evs[i]["anchor"] - evs[i - 1]["anchor"]) >= SHIFT_FRETS:
            found[i] = "shift"

        if now != 0:
            direction = now
    return found


def _spans(count: int, starts: Sequence[int]) -> list[tuple[int, int]]:
    """Turn a list of start indices into (start, stop) pairs covering everything."""
    bounds = sorted({0, *starts})
    return [(a, b) for a, b in zip(bounds, [*bounds[1:], count], strict=True) if b > a]


def _silence(evs: Sequence[Mapping], index: int) -> float:
    """How long nothing was happening before the event at `index`."""
    if index <= 0 or index >= len(evs):
        return float("inf")
    return evs[index]["onset"] - evs[index - 1]["end"]


def _widest_gap(evs: Sequence[Mapping], start: int, stop: int) -> int:
    """The index inside (start, stop) with the most silence before it.

    Where to cut a phrase that has outgrown itself with no rest in it to cut
    at. Never returns the ends, so the split always leaves two real phrases.

    Silence is compared to the millisecond, and ties go to whichever index is
    nearest the middle. An even run of forty notes has no widest gap at all,
    and without the rounding the winner is decided by which onset carries more
    floating-point error, which put the cut 16 notes in for no reason anybody
    could see or repeat. Transcription reads audio in frames of about 12 ms, so
    a difference below a millisecond was never real to begin with.
    """
    inner = range(start + 1, stop)
    if not inner:
        return start
    middle = (start + stop) / 2
    return max(inner, key=lambda i: (round(_silence(evs, i), 3), -abs(i - middle)))


def _too_long(evs: Sequence[Mapping], start: int, stop: int) -> bool:
    length = evs[stop - 1]["end"] - evs[start]["onset"]
    too_many = stop - start > MAX_EVENTS
    return (too_many or length > MAX_SEC) and stop - start >= 2 * MIN_EVENTS


def split(evs: Sequence[Mapping]) -> list[tuple[int, int, str]]:
    """Where the phrases are, as (start, stop, why it starts here).

    The three signals decide first, then length has its say: a phrase longer
    than anyone can hold gets cut at its quietest moment however little that
    moment resembles a rest, and a phrase of one or two notes gets folded into
    whichever neighbour it is closer to.
    """
    if not evs:
        return []

    reasons = {0: "start", **cuts(evs)}
    pieces = _spans(len(evs), list(reasons))

    # Long phrases, split until they fit or until splitting would make scraps.
    queue = list(pieces)
    pieces = []
    while queue:
        start, stop = queue.pop(0)
        if _too_long(evs, start, stop):
            at = _widest_gap(evs, start, stop)
            if start < at < stop:
                reasons.setdefault(at, "length")
                queue[:0] = [(start, at), (at, stop)]
                continue
        pieces.append((start, stop))
    pieces.sort()

    # Short phrases, folded into whichever neighbour they are closer to in
    # time, because a scrap belongs to the gesture it was part of and the gap
    # is what says which one that was.
    #
    # Never across a rest, though. A rest is the one boundary we are sure
    # about, and gluing two notes to the far side of a silence to satisfy a
    # minimum length teaches a phrase that was never played. Two notes walled
    # in by rests on both sides stay two notes, which is what they are: an
    # answer, a tag, or the one stray note a clip opens with.
    merged: list[tuple[int, int]] = []
    index = 0
    while index < len(pieces):
        start, stop = pieces[index]
        folded = False
        while stop - start < MIN_EVENTS:
            after = pieces[index + 1] if index + 1 < len(pieces) else None
            forwards = after is not None and reasons.get(after[0]) != "rest"
            backwards = bool(merged) and reasons.get(start) != "rest"
            if not forwards and not backwards:
                break
            if backwards and (not forwards or _silence(evs, start) <= _silence(evs, after[0])):
                merged[-1] = (merged[-1][0], stop)
                folded = True
                break
            index += 1
            stop = after[1]
        if not folded:
            merged.append((start, stop))
        index += 1

    return [(start, stop, reasons.get(start, "length")) for start, stop in merged]


def _scale(value: float, low: float, high: float) -> float:
    """Where `value` sits between `low` and `high`, clipped to 0 and 1."""
    if high <= low:
        return 0.0
    return max(0.0, min(1.0, (value - low) / (high - low)))


def rate(evs: Sequence[Mapping], start: int, stop: int) -> dict:
    """How hard one phrase is, and why.

    Returns the four parts as well as the total, because the total is the thing
    a learner sees and the parts are the thing anyone arguing with it needs.
    """
    chunk = list(evs[start:stop])
    notes = sum(e["size"] for e in chunk)
    length = chunk[-1]["end"] - chunk[0]["onset"]
    nps = len(chunk) / length if length > 0 else float(len(chunk))

    steps = [abs(chunk[i]["pitch"] - chunk[i - 1]["pitch"]) for i in range(1, len(chunk))]
    leap = fmean(steps) if steps else 0.0

    fretted = [e["high_fret"] for e in chunk if e["high_fret"] > 0]
    low = [e["low_fret"] for e in chunk if e["low_fret"] > 0]
    span = max(fretted) - min(low) if fretted and low else 0

    bends = sum(e["bends"] for e in chunk)
    chords = sum(1 for e in chunk if e["size"] > 1)
    technique = (bends + chords) / notes if notes else 0.0

    parts = {
        "speed": _scale(nps, EASY_NPS, FAST_NPS),
        "leap": _scale(leap, STEP_SEMITONES, WIDE_SEMITONES),
        "stretch": _scale(span, MAX_SPAN, WIDE_SPAN),
        "technique": min(1.0, technique),
    }
    score = sum(parts[k] * w for k, w in WEIGHTS.items())
    return {
        "score": round(score, 2),
        "parts": {k: round(v, 2) for k, v in parts.items()},
        "nps": round(nps, 2),
        "leap": round(leap, 1),
        "span": span,
        "bends": bends,
        "chords": chords,
        "notes": notes,
    }


def band(score: float) -> str:
    """The word that goes on the phrase."""
    if score < EASY_BELOW:
        return "easy"
    if score < HARD_ABOVE:
        return "moderate"
    return "hard"


def tempo(score: float) -> float:
    """What fraction of the recorded speed to practise a phrase at.

    Rounded to a twentieth, because the difference between 73% and 75% is not
    something a learner can hear or a player can hold, and a round number is
    easier to trust.
    """
    raw = 1.0 - (1.0 - SLOWEST) * score
    return round(round(raw / TEMPO_STEP) * TEMPO_STEP, 2)


def why(rating: Mapping) -> list[str]:
    """What to tell somebody about the rating, in the order that matters.

    Plain sentences, not labels, because this is read by a learner as well as
    by the tutor that writes the lesson.
    """
    parts = rating["parts"]
    lines: list[str] = []
    if parts["speed"] >= 0.5:
        lines.append(f"Fast, about {rating['nps']:.0f} notes a second.")
    if parts["leap"] >= 0.5:
        lines.append(f"Jumps around, averaging {rating['leap']:.0f} semitones a move.")
    if parts["stretch"] >= 0.5:
        lines.append(f"The hand covers {rating['span']} frets.")
    if rating["bends"]:
        word = "bend" if rating["bends"] == 1 else "bends"
        lines.append(f"{rating['bends']} {word} to hold in tune.")
    if rating["chords"]:
        word = "chord" if rating["chords"] == 1 else "chords"
        lines.append(f"{rating['chords']} {word} rather than single notes.")
    if not lines:
        lines.append("Steady, and inside one hand position.")
    return lines


def phrases(notes: Sequence[Mapping]) -> list[dict]:
    """The whole thing: a placed tab in, teachable phrases out.

    Each phrase points into the note list with `first` and `count`, which works
    because phrases partition the notes in order and never overlap. It also
    carries its own start and end in seconds, so a player can loop one without
    looking at a note at all.

    `order` is the practice order, easiest first. A learner who starts on the
    hardest phrase in a solo mostly learns that they cannot play the solo, and
    the point of a first phrase is to end with something that sounds like
    music. Ties keep musical order, so two phrases of the same difficulty are
    practised in the order they are played.
    """
    evs = events(notes)
    if not evs:
        return []

    out: list[dict] = []
    for index, (start, stop, reason) in enumerate(split(evs)):
        chunk = list(evs[start:stop])
        rating = rate(evs, start, stop)
        first = chunk[0]["indices"][0]
        count = sum(e["size"] for e in chunk)
        out.append(
            {
                "index": index,
                "first": first,
                "count": count,
                "start": round(chunk[0]["onset"], 3),
                "end": round(chunk[-1]["end"], 3),
                "starts_on": reason,
                "difficulty": rating["score"],
                "band": band(rating["score"]),
                "practice_tempo": tempo(rating["score"]),
                "confidence": round(fmean(e["confidence"] for e in chunk), 2),
                "why": why(rating),
                "rating": rating,
            }
        )

    for rank, phrase in enumerate(sorted(out, key=lambda p: (p["difficulty"], p["start"])), 1):
        phrase["order"] = rank
    return out


def summarise(found: Sequence[Mapping]) -> dict:
    """What the job row carries about phrasing.

    Counts and the hardest phrase, which together are enough for a library card
    to say "nine phrases, one of them hard" without reading the tab.
    """
    if not found:
        return {"phrase_count": 0}
    hardest = max(found, key=lambda p: p["difficulty"])
    return {
        "phrase_count": len(found),
        "hardest_band": hardest["band"],
        "hardest_phrase": hardest["index"],
        "start_with": min(found, key=lambda p: p["order"])["index"],
    }
