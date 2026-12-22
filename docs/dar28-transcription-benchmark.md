# How good is Basic Pitch, actually? DAR-28 against GuitarSet

Run on 2026-12-16. Harness is `pipeline/spikes/dar28_benchmark.py`, raw results in
`pipeline/spikes/dar28-results/`, scoring logic covered by
`pipeline/tests/test_dar28_scoring.py`.

This is the first time this project has measured transcription against a known
answer. DAR-3 could only say a transcription looked implausible, which is why two
of its passes contradicted each other and a listening test had to break the tie.

Read the recommendation and then the part about octaves, because the octave finding
overturns what we have been assuming since DAR-3.

## What was measured

60 solo tracks and 30 comping tracks from GuitarSet, sampled across all six players
and all five styles by walking the player-by-style grid diagonally, so a smaller
sample still covers everyone. Mic recordings rather than the pickup mix, because our
inputs are microphones pointed at rooms.

Scoring is `mir_eval` at its standard settings: a note counts as correct if its
onset lands within 50 ms and its pitch within 50 cents. Offsets are ignored, since
how long a guitar note rings is a property of the room. Those thresholds are the
ones published guitar numbers use, so these results can be compared outward rather
than only to each other.

Demucs is not in the loop here. GuitarSet is a solo guitar with nothing to separate,
so these numbers are what Basic Pitch does when separation is perfect because it was
never needed.

Called a ceiling when this was written, on the assumption that production audio goes
through Demucs first and would score lower. That assumption turned out to be wrong.
The second half of DAR-28 ran the same tracks through a phone chain and through
Demucs and measured no cost at all, so 0.831 is roughly what the real path gets on
one guitar playing alone. What does cost us is a second part playing at the same
time, which takes it to 0.471. See `docs/dar28-degradation-benchmark.md`.

The whole thing took 58 seconds of CPU for 240 scores. Cost is cents, so re-running
it after any change is free in practice.

## The recommendation

Keep `balanced` as the default today. It wins on solo material, which is what the
product teaches.

But the architecture should change, and that is the real finding. We have been
tuning thresholds to remove junk, and the measurements say that trade is bad. Every
note a tighter threshold removes is gone for good, including the real ones, while
the junk it removes is the kind a later pass could have removed anyway. A pipeline
that transcribes generously and then cleans up beats one that transcribes
conservatively, and the numbers below put a size on the difference.

So: ship `balanced` now, and treat DAR-29 as the thing that unlocks the next step
rather than a nice-to-have.

## Solo material, 60 tracks, 4,708 real notes

| setting | F1 | precision | recall | onset F1 | notes kept | missed outright |
|---|---|---|---|---|---|---|
| default | 0.807 | 0.780 | 0.848 | 0.824 | 1.10x | 15.7% |
| tuned | 0.793 | 0.705 | 0.916 | 0.820 | 1.32x | 8.5% |
| strict | 0.696 | 0.868 | 0.605 | 0.709 | 0.68x | 41.7% |
| balanced | **0.831** | 0.864 | 0.809 | 0.843 | 0.93x | 19.9% |

Two things the DAR-3 report got right are now confirmed properly.

`balanced` is the best of the four, so the listening test was a good instrument.
`strict` is as bad as it sounded: it throws away 42% of the notes that were actually
played. Nobody can be taught a solo that is missing two notes in five.

For outside context, TART reports 81.35% audio-to-MIDI averaged across four
benchmarks including noisy ones. Basic Pitch with `balanced` gets 83.1% on clean
solo guitar. On clean audio the incumbent is not behind the research frontier, and
swapping models is not where the wins are.

## Chords are a different and worse problem, 30 tracks

| setting | F1 | precision | recall | missed outright |
|---|---|---|---|---|
| default | 0.727 | 0.738 | 0.746 | 23.6% |
| tuned | **0.746** | 0.710 | 0.807 | 18.4% |
| strict | 0.658 | 0.850 | 0.561 | 41.6% |
| balanced | 0.733 | 0.833 | 0.679 | 31.0% |

Comping costs about ten points of F1, and `balanced` loses its lead to `tuned`. On
chords it misses nearly a third of the notes played.

This matters more than it looks, because a guitar part someone wants to learn is
rarely pure single-note soloing. It is a riff with double stops, a chord stab, then
a lick. The product will meet both kinds of material in the same thirty seconds, and
one global threshold cannot be right for both. Picking the threshold per passage,
once we can tell a chord passage from a solo passage, is worth a ticket.

## The octave finding, which overturns DAR-3

DAR-3 concluded that the errors are mostly octave mistakes, on the strength of one
clip where 16% of notes sat an octave from a louder neighbour. That shaped DAR-10,
it shaped the decision doc, and it was wrong about the size of the problem.

Sorting every wrong note on solo material into a kind of wrong:

| setting | octave double | octave substitute | wrong pitch | nothing was played there |
|---|---|---|---|---|
| default | 19.2% | 0.8% | 27.4% | 52.6% |
| tuned | 27.1% | 0.4% | 25.1% | 47.4% |
| strict | 8.8% | 0.5% | 24.8% | 66.0% |
| balanced | 13.8% | 0.8% | 22.2% | 63.2% |

The biggest bucket is not octaves. It is notes invented where nothing was played at
all, at half to two thirds of every error. Octave doubles are 14% of errors at
`balanced`, not the main story.

Two useful things fall out of this.

**Octave cleanup is safe.** Octave substitution, where we report the octave and lose
the real note, is under 1% everywhere. So almost every octave error is a ghost sitting
on top of a note we already got right, and a dedup pass can delete it without risking
a real note. DAR-10 can do this confidently.

**Octave cleanup is also small.** Removing every octave double perfectly moves
`balanced` from 0.826 to 0.834 F1. Eight thousandths. It is worth doing because it is
cheap and makes the tab readable, and it is not a quality lever.

## Where the actual headroom is

Recall is the thing no cleanup can give back, so it sets the ceiling. If a filter
removed every single wrong note and kept every right one, each setting would top out
here:

| setting | recall | best possible F1 after a perfect filter |
|---|---|---|
| default | 0.839 | 0.913 |
| tuned | 0.911 | **0.954** |
| strict | 0.581 | 0.735 |
| balanced | 0.798 | 0.888 |

`tuned` is the setting DAR-3 called broken, because its note-length floor sits below
the library default and it therefore adds notes rather than removing them. Against
ground truth that "broken" behaviour finds 91% of the notes actually played, against
80% for `balanced`. It pays for that with precision, and today that makes it the
worse setting. But its ceiling is seven points above `balanced`'s, and the gap is
made of ghosts, which are in principle removable, while `balanced`'s gap is made of
notes that were never detected, which are not.

That is the case for inverting the approach. Thresholds are a lossy filter applied
before we know anything about the music. A cleanup pass runs after, when we know the
key, the beat grid and which phrases repeat, and can tell a ghost from a note using
evidence a threshold never sees.

We are not there yet. Nothing we have today removes spurious notes, and that is 63%
of the errors. Until DAR-29 exists, `balanced` is the right default and this is a
direction rather than a change.

## The proxy metrics, checked at last

DAR-3 invented two metrics and leaned on them. Both can now be scored against the
truth.

**Out-of-key share is worthless. Retire it.** On solo material the transcription
scores 7.2% out of key and the ground truth scores 7.1%. Real guitar playing is full
of chromatic passing notes, so the metric has nothing to detect, and its correlation
with actual F1 is 0.03. It is noise with a decimal point. DAR-3 read 0.2% on one clip
as a sign of quality, and it was a sign of nothing.

**Octave-pair share works, for exactly one job.** It correlates +0.95 with the real
octave error rate, so as an octave detector it is sound and can be trusted on
production audio where no ground truth exists. But its correlation with F1 is between
-0.11 and -0.43, because octave errors are not what is mainly wrong. Use it to decide
whether the dedup pass has work to do, never as a quality score.

It also has a floor that moves with the material, which nobody knew. On solo tracks
the ground truth itself scores 1.2% octave pairs. On comping tracks it scores 29.5%,
because chords contain octaves on purpose. A perfectly correct chord transcription
would look broken by this metric. Any threshold set on it has to be set per material
type or it will fire constantly on rhythm parts.

## Where it fails, and it is consistent

By style, on `balanced`: bossa nova 0.872, jazz 0.834, singer-songwriter 0.830, rock
0.828, funk 0.789. Funk misses 28.4% of notes against 11.1% for bossa nova.

The three worst tracks in the whole sample are the same funk progression played by
three different guitarists, which means the failure is in the material rather than
the player. Funk guitar is built from short muted and percussive notes, and those are
exactly what a note-length floor deletes and what a pitch-salience model struggles to
pitch at all. Per-player spread is narrow by comparison, 0.782 to 0.864, so the model
is not biased toward a particular person's technique.

Worth knowing for product scope: percussive funk parts are our worst case and we
should not pick one for a demo.

## What this settles and what it does not

Settled: `balanced` is the right default, `strict` is dead, the out-of-key proxy is
dead, octave cleanup is safe but minor, ghosts rather than octaves are the main error,
and recall is the ceiling. DAR-5 can close on this.

Not settled, and the next things to run:

How much Demucs costs us. Everything here is clean solo guitar and production audio
is not. The same settings over the DAR-3 clips is the other half of this ticket.

MuScriptor's score, to size the gap to the best open model. Downloading its weights
means accepting a non-commercial licence, so that needs a decision before it runs.

Whether a per-passage threshold beats one global threshold, now that solo and comping
material are known to want different ones.
