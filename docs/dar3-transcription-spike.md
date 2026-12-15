# Can Demucs and Basic Pitch transcribe a guitar clip well enough to teach from?

DAR-3. Ran on 2026-12-15. The pipeline has been run and measured on two clips.
The by-ear scoring the ticket asks for is still open, and so are the other eight
clips of the test set.

## Why we ran this

The whole product rests on one assumption: that an off-the-shelf pair of models can
take a phone video of someone playing and come back with notes accurate enough that
a tutor built on top of them is teaching the right thing. If the transcription is
wrong, every layer above it is wrong in a way no amount of good prompting fixes.

So this measures the raw pipeline before anything is built on it, and ends in a
call: keep Demucs and Basic Pitch, or go and look at YourMT3+ or the Klangio API.

## What ran

`pipeline/spikes/dar3_transcription.py`, on Modal. Per clip it runs four
combinations rather than one, because the question worth answering is which of them
to keep:

| Stage | Options compared |
| --- | --- |
| Separation | `htdemucs` (four stems, guitar buried in `other`) against `htdemucs_6s` (six stems, guitar gets its own) |
| Transcription | Basic Pitch at defaults against a guitar-tuned setting |

The guitar-tuned setting narrows the frequency window to 60 to 1400 Hz, which spans
the low B of a 7-string up to the 24th fret of the high E, and raises the onset
threshold to 0.6 with a 60 ms minimum note. A note an octave below the lowest string
is not a quiet note, it is a wrong one, and the cheapest way to lose those is to
refuse to look for them.

Each run writes a `*_compare.wav`: the separated stem in the left ear, the
transcription played back on a plain synth in the right. Drift between the two is
instantly audible, which is faster and more honest than reading a piano roll.

## The clips

Two, not the ten the ticket asks for. The test set from DAR-2 is still being
collected, so this is a first pass on what exists, and the harness takes the other
eight without changes.

| Clip | Length | What it is |
| --- | --- | --- |
| `doublestops` | 64 s | Lesson-style Instagram clip, Stratocaster, clean tone, double-stops over chords |
| `shred` | 217 s | 7-string electric, heavy distortion, fast lines over a backing track |

They sit at opposite ends on purpose. The first is close to the easiest thing the
product will ever see. The second is close to the hardest: distortion smears the
harmonics Basic Pitch keys off, and the backing track gives Demucs something real to
separate.

## What it cost and how long it took

Both numbers are a non-issue, which is the first useful thing this spike settled.

| Clip | Audio | Separation on a T4 | Transcription on CPU | GPU cost |
| --- | --- | --- | --- | --- |
| `doublestops` | 64.6 s | 3.4 s of model time, 9.8 s of container | 2.5 to 3.0 s warm | about $0.0016 |
| `shred` | 215.3 s | 10.3 s of model time, 24.8 s of container | 4.2 to 5.8 s warm | about $0.0041 |

Separation runs at roughly twenty times faster than realtime once the container is
warm. Transcription on four CPU cores costs a fraction of a cent and is not worth
putting on a GPU. End to end, a three and a half minute clip costs under half a
cent, so at the volumes this product will see for a long time, compute is free.

Two caveats on those figures. The first call into a cold container pays for the
model load: Basic Pitch took 27 s the first time and 2.5 s every time after, so
cold starts, not throughput, are what a user will feel. And the T4 rate used here
is $0.000164 per second, worth re-checking before anyone quotes it outside this
document.

## What came back

The same clip through the four combinations, with the numbers that can be checked
without ears:

### `doublestops`, the clean lesson clip

| Separation | Settings | Notes | Mean voices | Ticks over 6 voices | Above 24th fret | Silence found |
| --- | --- | --- | --- | --- | --- | --- |
| `htdemucs` | default | 668 | 3.13 | 24 | 2 | 1.7% |
| `htdemucs` | tuned | 768 | 3.32 | 82 | 0 | 1.1% |
| `htdemucs_6s` | default | 462 | 2.38 | 4 | 9 | 7.3% |
| `htdemucs_6s` | tuned | 539 | 2.50 | 12 | 0 | 6.3% |

### `shred`, the distorted 7-string

| Separation | Settings | Notes | Mean voices | Ticks over 6 voices | Above 24th fret | Silence found |
| --- | --- | --- | --- | --- | --- | --- |
| `htdemucs` | default | 994 | 1.03 | 0 | 13 | 28.2% |
| `htdemucs` | tuned | 1368 | 1.16 | 0 | 0 | 23.9% |
| `htdemucs_6s` | default | 861 | 0.91 | 0 | 0 | 36.4% |
| `htdemucs_6s` | tuned | 1155 | 1.02 | 0 | 0 | 31.9% |

None of this is an accuracy figure. There is no ground-truth transcription of
either clip to score against, so these measure whether the output is plausible, not
whether it is right. A guitar cannot sound eight notes at once, cannot play above
its 24th fret, and does not play continuously through a passage where nobody is
playing. Counts in those columns are where the errors are, not how many there are.
Accuracy is the by-ear pass, and that is still to do.

## What the numbers say

Six stems beat four on the clean clip, clearly. Giving the guitar its own stem cut
the note count from 668 to 462 on identical audio, dropped the impossible-polyphony
ticks from 24 to 4, and found 7.3% silence where the four-stem version found 1.7%.
That last one is the tell. The lesson clip has stretches where nobody is playing,
and the four-stem `other` emitted notes straight through them, because `other` is a
bin for everything that is not drums, bass or vocals, and transcribing a bin gives
you a transcription of the bin.

Distortion breaks the six-stem model, and this is the finding to worry about. On the
shred clip it put 42% of the energy in `other` and only 30% in `guitar`, so most of
the performance is not in the stem named after it. The note counts agree: the guitar
stem gave 861 notes against 994 from the four-stem `other`, and found 36% silence in
a clip that is played almost end to end. The model knows what a guitar sounds like
and a high-gain 7-string does not match, so it splits the signal across two stems
and we transcribe the smaller half.

Narrowing the frequency window is free and works. It removed every note above the
24th fret, 13 of them on one run and 9 on another, at no cost anywhere else. Nothing
argues against shipping it.

The rest of the tuned setting is unproven and should be pulled apart. The tuned runs
produce 15 to 40% more notes than the defaults, which comes from dropping the
minimum note length to 60 ms, not from the frequency window. On the shred clip that
might be catching fast picking the default smooths over. On the lesson clip, where
it also pushed the over-six-voices count from 4 to 12, it is more likely chopping
sustained notes in half. Those are two different knobs and the next run should move
them one at a time.

Two things the numbers cannot settle. Both models put real energy into a `vocals`
stem on both clips, a quarter of it on the lesson clip. Either the clips genuinely
have talking and backing vocals, in which case this is correct and good, or Demucs
is inventing a vocal out of guitar, in which case we are losing the performance into
a stem nobody reads. Only listening tells us which. And the `shred` clip is a
7-string whose lowest string is a B, which is MIDI 35, so the notes this report
counts as below the low E are legitimate there. Tuning cannot be assumed, which the
string and fret arranger will have to deal with.

## The call

Provisional, and it stays provisional until the by-ear pass is done.

Keep Demucs and Basic Pitch for now. Speed and cost are settled and favourable, the
clean clip looks structurally sane, and nothing here is bad enough to justify
swapping a known pipeline for an unknown one before anyone has actually listened.

Use `htdemucs_6s` with the narrowed frequency window as the default, and treat
heavily distorted material as a known hole rather than a solved case. The cheapest
first fix to try there is transcribing `guitar` and `other` together when the guitar
stem looks thin, which costs nothing because both already come out of the same run.

Two things would change this call. If the by-ear pass says the clean clip is wrong
in ways the numbers cannot see, which is most likely around bends and slides, then
Basic Pitch is the problem and YourMT3+ is worth a look, because Basic Pitch returns
pitches and has no concept of a bend at all. If instead the stems turn out to be
full of hallucinated vocals, the problem is separation and the fix is in the model
choice, not the transcriber.

Worth saying plainly: Basic Pitch gives notes and nothing else. No strings, no
frets, no bends, no articulation. Everything that makes a transcription teachable on
a guitar rather than on a piano still has to be worked out by the arranger, and this
spike has not reduced that risk at all.

## What to do next

Listen. The set is in `~/Downloads/dar3-listening/` with a note in it explaining what
each file is. Start with `doublestops/htdemucs_6s/default_compare.m4a`, which is the
best of the eight on the numbers, and use headphones because the comparison is
left ear against right ear.

Then finish DAR-2 and bring the other eight clips. The harness takes them as they
are: drop the wav in the volume and run one command per clip. Two clips is enough to
show that the pipeline runs and roughly where it breaks. It is not enough to decide
anything about a model.

## Running it again

```
modal volume put dar3-spike <clip>.wav input/<clip>.wav
modal run spikes/dar3_transcription.py --clip <clip>
modal volume get dar3-spike out/<clip> ./dar3-out
```

The code is `pipeline/spikes/dar3_transcription.py`. Two gotchas it already hit, so
nobody hits them twice. Basic Pitch supports Python 3.11 and Demucs 4.0.1 predates
3.12, so both spike images pin 3.11 and separation and transcription get separate
images. And a Modal container keeps the volume view it mounted with, so a function
reading what another function just wrote has to call `reload()` first or it will
fail on a file that is plainly there.
