# What do Demucs and phone audio actually cost? DAR-28, second half

Run on 2026-12-17. Harness is `pipeline/spikes/dar28_degradation.py`, raw results in
`pipeline/spikes/dar28-results/degradation_solo_60.json`, the pure logic is covered
by `pipeline/tests/test_dar28_degradation.py`.

The first half measured Basic Pitch on clean recordings and called 0.831 F1 the
ceiling, then predicted that production audio "goes through Demucs first and will
score lower". That prediction is wrong, and this is the run that shows it.

## The headline

Audio quality is not what is hurting us. A phone microphone, AAC compression and a
pass through Demucs cost nothing measurable between them, under two points of F1 in
either direction. Another instrument playing at the same time costs 36 points, and
Demucs removes almost none of it.

So the thing to build is not a better transcriber and not a cleaner upload path. It
is something that decides which of the notes it hears belong to the part being
taught.

## What was measured

The same 60 GuitarSet solo tracks the first half used, sampled diagonally across all
six players and all five styles, scored the same way with `mir_eval` at 50 ms and 50
cents with offsets ignored. All four settings, so every number here lines up with a
number there.

The trick that makes this work is that degrading a recording does not change which
notes the guitarist played. The annotations stay correct however rough the audio
gets, so each condition can be priced in F1 points against clean audio at the same
setting.

| Condition | What it is |
| --- | --- |
| `clean` | The mic recording, untouched. The first half's ceiling |
| `codec` | AAC at 64 kbps and back, so compression is separated from capture |
| `phone` | Mono, 80 Hz to 15 kHz, compressed, a noise floor, then the codec |
| `demucs` | Clean audio through `htdemucs_6s`, guitar stem out |
| `phone_demucs` | Phone audio then separation, which is the production path |
| `compmix` | The solo take with its matching comp take mixed 6 dB under it |
| `compmix_demucs` | That mix through separation |

Clean reproduces the first half exactly, 0.807 / 0.793 / 0.696 / 0.831 across the
four settings, which is the check that the two halves are measuring the same thing.

### Three things this does not measure

Room reverb is not simulated. Doing it honestly needs a measured impulse response,
and inventing one would put a made-up number in a report. Every `phone` figure here
is therefore optimistic.

`compmix` is a second guitar, not a band. It is the closest thing GuitarSet offers,
since the comp take is the same progression at the same tempo in the same key, and
it matches the real case of a lesson clip played over a backing track. But Demucs
sorts audio by instrument, so it was never going to pull one guitar out from under
another. Read the `compmix_demucs` row as "Demucs cannot help here", not as "Demucs
does not work".

The full band case is still unmeasured. Nothing we can license has ground-truth
guitar inside a real mix. The only evidence remains DAR-3's `band-outdoor` clip,
where six-stem separation returned 53 notes against four-stem's 457, and no F1
exists for either.

## What each stage costs

F1 against the same setting on clean audio, 60 tracks, 4,708 reference notes.

| Condition | default | tuned | strict | balanced |
| --- | --- | --- | --- | --- |
| `clean` | 0.807 | 0.793 | 0.696 | **0.831** |
| `codec` | 0.814 | 0.807 | 0.692 | 0.832 |
| `phone` | 0.812 | 0.816 | 0.693 | 0.831 |
| `demucs` | 0.810 | 0.800 | 0.700 | **0.835** |
| `phone_demucs` | 0.812 | 0.815 | 0.694 | 0.832 |
| `compmix` | 0.423 | 0.420 | 0.406 | 0.471 |
| `compmix_demucs` | 0.423 | 0.421 | 0.411 | 0.475 |

The production path, `phone_demucs` at `balanced`, scores 0.832 against clean's
0.831. Within noise, and faintly above it.

That is not luck. Band-limiting to 15 kHz and rolling off under 80 Hz throws away
exactly the range where Basic Pitch invents notes, so a phone's bad microphone does
a small amount of the filtering we were going to have to do anyway. `tuned` gains
the most from it, +0.023, because `tuned` is the setting with the least protection
of its own.

Demucs costs nothing when it has nothing to do. Passing a solo recording through
separation and taking the guitar stem back out changes the F1 by +0.004. Whatever
the separation stage does to the signal, it is not what is limiting transcription.

## Accompaniment is the whole problem

At `balanced`, one other guitar at 6 dB down takes F1 from 0.831 to 0.471. Where
that goes is the interesting part.

| At `balanced` | clean | compmix |
| --- | --- | --- |
| Recall | 0.809 | 0.752 |
| Precision | 0.864 | 0.361 |
| Notes returned against 4,708 real ones | 4,390 | 10,681 |
| Correctly matched | 3,759 | 3,439 |
| False notes | 631 | **7,242** |

Recall barely moves. The lead part is still being heard, and 91% of the notes that
were found on clean audio are still found. What happens is that the transcriber also
hears the accompaniment, correctly, and reports it. False notes go up 11.5 times.

Demucs recovers 88 of those 7,242, which is 1.2%. The separation stage is not a
defence against this.

So the failure is not that the audio got worse or the model got confused. The output
contains two parts and the lesson only wants one, and nothing in the pipeline knows
which notes are which.

### Which means the ceiling is still high

If every note that is not the lead could be dropped, precision goes to 1 and F1
becomes a function of recall alone.

| Condition | Setting | Recall | F1 now | Ceiling | Headroom |
| --- | --- | --- | --- | --- | --- |
| `clean` | balanced | 0.809 | 0.831 | 0.895 | +0.064 |
| `phone_demucs` | balanced | 0.800 | 0.832 | 0.889 | +0.057 |
| `compmix` | balanced | 0.752 | 0.471 | 0.858 | **+0.388** |
| `compmix` | tuned | 0.887 | 0.420 | 0.940 | **+0.520** |

A contaminated input at `tuned` is sitting on 0.94 of recoverable accuracy and
returning 0.42 of it. That is the largest single number in either half of DAR-28,
and it is all attribution, not transcription.

It also sharpens the first half's recommendation rather than overturning it.
Transcribe generously and clean up afterwards was the right instinct. What the
cleanup pass has to do is now specific: decide which notes belong to the part, which
is a different job from tuning a threshold, and a harder one.

## The octave-pair proxy has a real job after all

The first half found DAR-3's two proxies weak and nearly retired them. Out-of-key
share is still dead, correlating +0.05 with F1 here. The octave-pair share turns out
to measure something, just not what it was built to measure.

| Measured across | Octave pairs vs F1 |
| --- | --- |
| All seven conditions, 420 runs | **-0.74** |
| Clean conditions only, 300 runs | -0.04 |

Within clean material it predicts nothing. Across conditions it predicts a lot, and
the reason is that it goes to 29.8% under `compmix` against 4 to 5% everywhere else.
It is not a quality score. It is a contamination detector, and we need one of those,
because production audio has no ground truth and something has to notice that an
upload has a second part in it before the tutor starts teaching both.

The limit to know about: it cannot tell a second instrument from one guitar playing
two notes at once. GuitarSet's own comping ground truth reads 29.5% on the same
metric while being perfectly correct. For the product that distinction may not
matter much, since a chord and a second guitarist both break the assumption that
there is one line to teach.

## Eben's nine clips

These have no ground truth, so there is no F1 for them and none is given. They are
here to check whether the simulated conditions resemble his real inputs, using the
same proxies on the same definitions. At `balanced`:

| Clip | Notes | Octave pairs | Nearest condition |
| --- | --- | --- | --- |
| `bass-headphones` | 81 | 4.9% | clean |
| `shred` | 538 | 6.5% | clean |
| `band-outdoor` | 18 | 11.1% | nothing, see below |
| `solo-bedroom` | 282 | 12.4% | between |
| `duo-jam` | 247 | 13.4% | between |
| `lesson-arpeggio` | 536 | 20.2% | contaminated |
| `outdoor-fretboard` | 221 | 23.1% | contaminated |
| `bass-solo` | 23 | 26.1% | too few notes to say |
| `doublestops` | 328 | 30.5% | contaminated |

Clean conditions sit at 4 to 5% and `compmix` at 29.8%, so four of the nine read as
contaminated or polyphonic and two read as clean.

Two of those readings should not be trusted. `band-outdoor` returned 18 notes from a
54-second clip because separation had already stripped nearly everything, so its
share is computed on almost nothing. `bass-solo` has 23 notes for the same reason.

And `doublestops`, the highest reading of all, is named for playing two notes at
once. That is real music, not contamination, which is the proxy's blind spot showing
up on the first clip we ever ran. The useful reading is not "this clip is broken".
It is that most of his clips contain more than one line at a time, by one route or
another, and the tutor has no way to pick the one being taught.

## What this settles

Audio quality is not worth engineering against. No upload guidance about recording
conditions, no denoising stage, no pressure to get a cleaner capture path. Phone
audio through Demucs costs nothing measurable, and the project can stop treating
that as a risk.

Demucs stays, on the evidence rather than on inertia. It costs nothing to pass audio
through it, which was not known before today. Its weights are still research-use
only, so DAR-26 is unaffected.

The cleanup pass is still the unlock and now has a defined job. Not thresholds.
Deciding which notes belong to the part being taught, worth up to 39 points of F1 on
contaminated input against about 6 on clean input.

Something has to detect contamination at upload. Octave-pair share is a usable first
version, with the caveat that it will also fire on genuine chords.

## What is still open

The full band case, where the interference is drums and bass and vocals rather than
another guitar. Demucs should do better there than it does here, since that is the
job it was built for, but "should" is not a number. Measuring it needs a dataset
with ground-truth guitar inside a real mix, and the only candidates are
non-commercial. That is the same licence decision MuScriptor is waiting on.

Room reverb, which would make the `phone` figures honest rather than optimistic.

Whether `tuned` plus a working attribution pass beats `balanced`, which the ceiling
numbers suggest and nothing yet tests.
