# Can Demucs and Basic Pitch transcribe a guitar clip well enough to teach from?

DAR-3. First pass on 2026-12-15 over two clips, second pass the same day over
seven more, and a by-ear verdict on 2026-12-16. The last section is the one to read
first, because the passes overturned each other as they went and anything earlier in
the file is kept for the working, not for the conclusion.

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

## Second pass, 2026-12-15: seven more clips

Seven clips arrived and went through the same harness, plus two extra passes to
test a fix. Twenty-eight separations in total, $0.0796 of GPU, no failures.

### The clips

All seven are vertical phone video between 31 and 127 seconds, which is the input
the product will actually get rather than anything clean.

| Clip | Length | What it is | Guitar share |
| --- | --- | --- | --- |
| `outdoor-fretboard` | 60 s | Solo electric, close-up, outdoors | 72% |
| `lesson-arpeggio` | 2 m 02 | Guitar tutorial, Em triad arpeggio, text overlay | 66% |
| `solo-bedroom` | 65 s | Electric over a backing track | 36% |
| `duo-jam` | 2 m 07 | Two guitarists in a room | 15% |
| `band-outdoor` | 54 s | Full band, guitar and keys and drums | 4% |
| `bass-solo` | 31 s | Solo bass | 5% |
| `bass-headphones` | 61 s | Solo bass over a backing track | 2% |

Guitar share is the `htdemucs_6s` guitar stem as a fraction of total stem energy.
It turns out to be the most useful single number in the whole spike.

### Six stems against four is now settled

The first pass called this on one clean clip. Seven more make it clear, and show
exactly where the difference lives.

| Clip | Guitar share | Four-stem notes | Six-stem notes | They disagree by |
| --- | --- | --- | --- | --- |
| `outdoor-fretboard` | 72% | 291 | 292 | 0% |
| `lesson-arpeggio` | 66% | 950 | 874 | 8% |
| `solo-bedroom` | 36% | 735 | 440 | 40% |
| `duo-jam` | 15% | 835 | 442 | 47% |
| `band-outdoor` | 4% | 457 | 53 | 88% |

The separator only matters in proportion to how buried the guitar is. On a
guitar-forward clip the two models are interchangeable. On the band clip they
differ by a factor of nine, and the reason is visible in the stem shares: the
six-stem model puts 20% of the energy in `piano`, which is right, because there is
a keyboard player in the video. The four-stem model has no piano stem and no guitar
stem, so both land in `other` and we transcribe the keyboard as if it were guitar.

This also narrows DAR-26. Replacing Demucs is urgent for the messy clips and close
to irrelevant for the clean ones.

### The tuned setting was backwards, and is now fixed

The first pass noticed that `tuned` produced more notes than `default` and
correctly traced it to the 60 ms minimum note length. What it did not say is that
Basic Pitch's own default for that parameter is 127.7 ms, confirmed in
`basic_pitch/inference.py`. So `tuned` set a floor at under half the default. It was
written to remove short ghost notes and it allowed twice as many through, which is
why it added notes on all nine runs. That is a bug in the spike, not a finding about
the model.

Two corrected settings now exist alongside it, both measured on the same clips:

| Setting | Onset | Frame | Minimum length |
| --- | --- | --- | --- |
| `default` | 0.5 | 0.3 | 127.7 ms |
| `tuned` (broken, kept for the record) | 0.6 | 0.3 | 60 ms |
| `strict` | 0.6 | 0.4 | 190 ms |
| `balanced` | 0.6 | 0.4 | 127.7 ms |

Measured on the `htdemucs_6s` guitar stem. "Out" is the share of notes that do not
fit the best single scale for the clip. "Oct" is the share that overlap a louder
note exactly twelve semitones away.

| Clip | default n / out / oct | balanced n / out / oct | strict n / out / oct |
| --- | --- | --- | --- |
| `outdoor-fretboard` | 292 / 0.2% / 16.1% | 221 / 0.4% / 13.1% | 166 / 0.0% / 14.5% |
| `lesson-arpeggio` | 874 / 11.5% / 20.0% | 536 / 11.0% / 10.4% | 338 / 9.5% / 13.6% |
| `solo-bedroom` | 440 / 1.9% / 10.9% | 282 / 0.8% / 5.3% | 166 / 2.0% / 6.0% |
| `duo-jam` | 442 / 7.3% / 17.0% | 247 / 9.3% / 6.9% | 170 / 10.4% / 4.7% |
| `band-outdoor` | 53 / 6.1% / 7.5% | 18 / 6.1% / 5.6% | 7 / 0.0% / 0.0% |

`balanced` is the one to use, confirmed by ear on 2026-12-16. It roughly halves the
octave doubles while keeping about two thirds of the notes, and it wins on that
measure on three of the five.
`strict` cuts too deep: median note length on these clips is 220 to 230 ms, so a
190 ms floor throws away the shortest third, and on the two busiest clips a new
note starts every 139 ms. Its good scores on `band-outdoor` are meaningless because
only seven notes survive.

### The ghosting is octave errors, not wrong notes

This is the useful diagnosis and it changes what is worth fixing.

On `lesson-arpeggio`, where the overlay states the material is an Em triad
arpeggio, the transcription is 49% E, G and B, 89% in the key of E minor, and 11%
outside it. So the model mostly gets the pitch class right.

On `outdoor-fretboard`, the cleanest clip in the set, only 0.2% of notes fall
outside the key, but 16% are octave doubles. Those two numbers together say the
model is naming the right note and the wrong register. An octave double is in key by
definition, which is why one metric catches it and the other cannot.

Separation quality does not drive this. `outdoor-fretboard` has the same octave
rate as the messy clips and the two separation models agree on it to within one
note, so the octave errors come from Basic Pitch.

One idea from earlier is now dead. Filtering ghosts on Basic Pitch's per-note
amplitude does not work: the quieter note in an octave pair is usually 70 to 100%
as loud as its partner, so no threshold separates a ghost from a guitarist genuinely
playing in octaves. At a 0.5 ratio the filter removes under 1.3% of notes on every
clip. Pitch and duration priors are worth trying. Confidence alone is not.

### Two of the seven are bass, which the pipeline handles badly

The harness only ever read the guitar stem, so a bass clip came back as a near-empty
transcription that looked like a model failure and was really a routing failure.
`--stem` now overrides which stem gets transcribed.

Pointed at the bass stem, those clips score 0% and 1.7% out of key against 11.5% for
the guitar lesson. Bass is monophonic and low, so Basic Pitch finds it much easier.
Pointed at the guitar stem they produce 44 to 313 notes of essentially invented
content, and in one case that invented content scores 0% out of key, because it is
bleed from a bass playing in key. Harmonic plausibility cannot detect a
wrong-instrument result. Stem share can: the bass clips put 50% and 59% of their
energy in `bass` against 2% and 5% in `guitar`.

The product consequence is bigger than the spike. Someone uploading a bass video
today gets silence and no explanation. Instrument detection belongs at upload,
before separation, and the stem shares we already compute are most of a detector.
The band clip shows it is not trivial: its guitar share of 4% looks like the bass
clips, so the rule needs more than one threshold.

A caveat on the report's own numbers: `below_low_e` counts notes under MIDI 40,
which is the low E of a guitar. A four-string bass goes down to MIDI 28, so that
column is meaningless on the bass runs and the guitar frequency window in
`balanced` is wrong for them too.

### What these numbers still cannot say

Parameters alone move the note count on one clip from 874 to 338, a factor of 2.6,
and across settings and models the range is wider still. Every metric in this
section is a proxy. Out-of-key share is fitted to the transcription and then used to
score it, so ghosts drag the estimate toward themselves and it understates the
error. Octave rate flags a pattern that real players sometimes produce.

There is no way to choose between `default`, `balanced` and `strict` from this data,
because nothing here knows what was actually played. That is the argument for
scoring against GuitarSet, where the ground truth exists.

### What to do next

Listen to `~/Downloads/dar3-listening-2/`, which has eight files and a note saying
what each one decides. The pair that matters most is `1_cleanest_6s_default`
against `2b_cleanest_6s_balanced`, because it is the only thing that can confirm or
kill the octave diagnosis.

Switch the default to `htdemucs_6s` with `balanced`, which the arranger work in M1
should assume.

Add instrument detection at upload, before separation. Stem shares are most of it.

Score the candidates against GuitarSet ground truth. Without it, further parameter
tuning is guesswork dressed up as measurement.

## By-ear verdict, 2026-12-16

Eben played the three settings on the lakeside clip. `strict` audibly drops notes
against `default`. `balanced` sounds clean with nothing missing.

That confirms the recommendation above. The pipeline runs `htdemucs_6s` with
`balanced`, and `default` stays as the fallback if something downstream turns out to
need every note it can get.

### Where the audible limit sits

The three settings keep 292, 221 and 166 notes on that clip. So a 24% reduction is
inaudible as loss and a 43% reduction is not, which puts the threshold somewhere
between them. That is one clip and one listener, but it is the only direct reading of
this we have, and it is a useful sanity check on any future setting: tightening that
removes more than roughly a quarter of the notes should be assumed to be removing
real playing until proven otherwise.

`strict` is also dominated on the numbers, not just by ear. On the same clip it keeps
fewer notes than `balanced` and has a worse octave-double rate, 14.5% against 13.1%.
There is no reading of this data where it is the right setting. It stays in the
harness as a benchmark candidate only.

### What the metrics still cannot see

The agreement between the metrics and the ear here is partly luck, and the gap is
worth stating before it bites.

Octave rate and out-of-key share both measure junk in the transcription. Neither
measures what is missing. Every threshold in `balanced` and `strict` can only remove
notes, so both settings were scored on an axis they can only improve, and the only
reason that did not produce a wrong answer is that a human listened. `strict` scored
respectably and is unusable.

For a teaching product a missing note is worse than a wrong one. A student working a
phrase with holes in it has nothing to play. A student given a note in the wrong
octave plays something recognisably close and hears the mistake. So the GuitarSet
work in DAR-28 has to report recall separately from precision and weight it higher,
not hide both inside one F1 number.

### The octave doubles are still there

`balanced` halves them and does not remove them. The clip Eben called clean still
carries 13% octave doubles, so they are not audible enough to complain about in a
synth playback and they will still be wrong in a tab.

Two cheap fixes are now ruled out. Filtering on Basic Pitch's per-note amplitude does
nothing, because the quieter note in a pair is usually 70 to 100% as loud as its
partner. Tightening thresholds further means `strict`, which is already too far.

What is left is removing the duplicate without removing the note. An octave double is
two notes a perfect twelfth apart overlapping in time, and only one of them is
reachable from the position the rest of the phrase sits in. The arranger already has
to know what a hand can span, so the constraint it already needs is enough to drop
the wrong copy. That makes it M1 arranger work on DAR-10, not a transcription
problem.

### Still open

The question put to the listener was whether the residual ghosting sounds like wrong
notes or right notes in the wrong octave, and what came back was a ranking of the
files. There is weak support for the octave diagnosis in the ranking itself, since
the settings he finds clean still carry 13 to 16% octave doubles, so those doubles
cannot be doing much audible harm in playback. Suggestive, not measured. GuitarSet
still is.
