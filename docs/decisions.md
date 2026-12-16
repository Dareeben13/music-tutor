# Decisions

Choices worth remembering, with the reasoning, so nobody relitigates them from
scratch or forgets that one is temporary. Newest first.

## 2026-12-16: How we improve transcription, and in what order

Transcription is the weak part of the pipeline. Separation already impressed the
one person who has listened to it, and the notes coming out of Basic Pitch do not.
So the question is what to do about the notes, and there are four plausible answers
that are easy to say in one breath and have very different costs.

The order we are taking them in, and the reasoning for each.

### First, measure. DAR-28 before anything else

Nothing here is decidable without ground truth. DAR-3 produced two proxy metrics and
both of them picked a setting that a listener rejected in thirty seconds, which is
the clearest possible demonstration that we currently cannot tell a better
transcription from a worse one. Any model change, any fine-tune and any cleanup pass
made before DAR-28 lands is unfalsifiable.

This is not process neatness. It is the instrument, and we do not have it yet.

### Second, fix the octave doubles in the arranger, not the model

Between 7% and 28% of the notes on our clips sit in an overlapping octave pair. Two
cheap fixes are already ruled out: amplitude filtering does nothing, because the
quieter note in a pair is usually 70 to 100% as loud as its partner, and threshold
tightening past the `balanced` setting removes real playing, which a listener heard
immediately.

The fix that works removes the duplicate without removing the note. Only one copy of
an octave pair is reachable from the hand position the phrase sits in, and the
arranger already has to know what a hand can span. So this costs no machine learning
at all and it is tracked on DAR-10.

### Third, use musical priors on the notes we already have

Basic Pitch transcribes each moment close to independently. It does not know the
player repeated the riff four times, or that the clip is in E minor. Those priors are
free and the model throws them away.

Repetition is the strongest of them, and it is the only lever we have found that can
add a missing note rather than remove a wrong one. If three passes of a figure agree
and the fourth is missing a note, that note is recoverable. Every threshold we have
tried can only subtract, so this is a different direction of fix, not a smaller one.

Two boundaries on it. Key detection, beat tracking and repetition detection are
solved problems with deterministic libraries, and an LLM is an expensive and
unreliable substitute for a beat tracker, so the LLM belongs only where judgment is
genuinely required. And this runs on a few hundred notes of JSON for pennies with no
training, which makes it far cheaper to try than anything involving weights.

Tracked as DAR-29.

### Fourth, read what the uploader already told us

The lesson clip in our own test set has "Chord: Em / Idea: Em triad arpeggio" burnt
into the video, and we transcribed it at 11.5% out of key without ever reading that.
Uploaders routinely state the key, the chord, the tuning and the tempo in captions
and overlays. That is ground truth handed to us for free, on exactly the clips people
are most likely to upload, and reading it is OCR and a prompt rather than research.

Tracked as DAR-30.

### Fine-tuning Basic Pitch is real, and it is not the first move

Checked at source on 2026-12-16 rather than assumed. The repository ships
`basic_pitch/train.py` and a dataset loader for GuitarSet at
`basic_pitch/data/datasets/guitarset.py`, so training on guitar ground truth is a
supported path and not a research project. The licence is Apache 2.0 with no weights
carve-out, so whatever we train is ours.

Two details worth knowing before anyone plans around it. The training entrypoint
builds a fresh model and has no flag for resuming from the shipped weights, so
fine-tuning rather than training from scratch means a small patch to load the
checkpoint first, and the first thing to check is whether the shipped saved model
loads back into that graph. There is also a `--weighted-onset-loss` flag with a
positive-class weight, which is a direct lever on the recall-versus-precision trade
that the listening test says we care about.

We are not doing it yet, for two reasons. We cannot measure whether it helped, and
guitar ground truth is small: GuitarSet is roughly 3 hours and 62,000 notes, and EGDB
about 2 hours of clean DI re-rendered to around 12 hours. Fine-tuning a public model
on public data is also not a moat, since any competitor can do the same in a weekend.

### Fine-tuning Demucs is ruled out

A model fine-tuned from research-only weights is still research-only, so training
does nothing for the problem in DAR-26. Separation is also the part that already
works, which makes it the wrong place to spend effort.

### The asset that actually compounds is corrections

Accuracy matters, but the defensible version of it is data nobody else has. Every
correction a user makes in DAR-18 is a labelled training pair on exactly the
distribution we care about, which is phone video of real people playing in real
rooms. GuitarSet is clean studio material and does not represent it.

That is what eventually pays for fine-tuning, and it only works if the corrections
are stored as pairs from the first release, because the first thousand users'
corrections cannot be collected retroactively. DAR-18 described corrections as damage
control for a wrong transcription and said nothing about keeping them. Agreed on
2026-12-16 and now part of that ticket: every correction is stored as a before and
after pair, with enough context to say which version of the pipeline produced the
error.

Three things about that data which are easy to get wrong and are written into
DAR-18. Training on it is a different purpose from collecting it and has to be
covered in the terms before the first pair is used, because consent cannot be
retrofitted. Corrections are noisy labels, since people mishear and give up halfway
through a phrase, so they are not ground truth without weighting. And people only
correct what they notice, which biases the set toward obvious errors and will bias
any model trained on it the same way.

## 2026-12-15: Stay on Demucs for now, knowing we cannot sell it

Demucs' pretrained weights are not licensed for commercial use. The code is MIT,
but the author said in [issue 327](https://github.com/facebookresearch/demucs/issues/327)
that "the model weights are not covered by the MIT license, and are provided only
for scientific purposes", and that has stood since 2022. The README's blanket
"Demucs is released under the MIT license" is what makes this easy to miss, and is
why we missed it when the stack was locked. On top of that, htdemucs was trained on
MUSDB18-HQ, which is research-only.

We are staying on it anyway while this is a private prototype, because running it
on our own clips to measure the pipeline is fair to call research use, and swapping
now would stall the spike work for no benefit. It blocks charging money, not the
friends beta and not development.

Tracked as DAR-26, which is the expiry date on this decision. Replacing it most
likely means renting from a vendor that trained its own models, since those come
with a real license and indemnity. Paying an API that wraps Demucs fixes nothing.

Keep separation behind a function that takes a wav and returns stems. That
boundary is what keeps the swap cheap, and it is why deferring this is safe.

Basic Pitch is unaffected: Apache 2.0, no weights carve-out.
