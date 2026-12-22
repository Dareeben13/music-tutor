# Can we ship the winner? Licence check for DAR-28

DAR-28 asks two questions and this file answers the second one first, because it
is the cheap one and it can kill a candidate before any GPU time gets spent.
Checked on 2026-12-16. Every verdict below comes from the repository, the model
page or the dataset record itself, never from a summary or a blog post, and the
source is named so it can be rechecked.

The reason for the order is DAR-26. Demucs looked MIT until someone read past the
badge, and we had already built on it by then.

## The headline

TART is gone, and not for a licence reason. There is no code and there are no
weights to license. It is two papers and nothing else.

Basic Pitch stays the baseline. MuScriptor is confirmed out for a paid product.
FretNet is a real MIT option but it is a build, not a download.

The useful surprise is on the dataset side. GuitarSet is CC BY 4.0, so
benchmarking against it and fine-tuning on it are both clean for a commercial
product as long as we attribute. That removes the licence risk from the
fine-tuning path described in `decisions.md`.

## Models

| Candidate | Code | Weights | Usable in a paid product | Source |
|---|---|---|---|---|
| Basic Pitch | Apache 2.0 | Apache 2.0, no carve-out | Yes | `spotify/basic-pitch` repo, confirmed earlier in DAR-3 |
| MuScriptor | MIT | CC BY-NC 4.0, gated | No | repo `LICENSE` and README licence section |
| TART | Not released | Not released | Nothing to use | arXiv 2510.02597 and 2609.11904 |
| FretNet | MIT | None shipped | Yes, if we train it | `cwitkowitz/guitar-transcription-continuous` |

### TART does not exist as software

Two papers describe it. The October 2025 one is "A Comprehensive Tool" and the
later one is "A Modular Tool", with a different stage 3 (a T5 encoder-decoder
called AudioFret in place of the earlier transformer). Neither paper links a
repository, neither contains a code availability statement, and there is no
repository or model under the paper's names, the authors' names, or AudioFret on
either GitHub or HuggingFace.

So the ticket's instruction to find out whether there is a usable licence before
spending time on it has an answer, and it is that the question does not arise.
Do not spend time reimplementing a four-stage pipeline from a paper for a spike.
The reported numbers are still useful as a target to measure ourselves against:
averaged over four benchmarks it claims 81.35% audio-to-MIDI F50, 71.8%
string-fret tab F1, and 54.08% end-to-end tab F1, zero-shot on GuitarSet, EGDB
and noisy versions of both. That last number is the one to notice. The best
published end-to-end tablature result is barely above half, which sets a realistic
ceiling on what any of this can do for a learner right now.

### MuScriptor is out, as expected

The repository is MIT and the README says so, then says in the same file that the
weights on HuggingFace are CC BY-NC 4.0, non-commercial. The weights are also
gated behind accepting that licence with a token, so there is no way to use them
without agreeing to the restriction. A third-party GGUF conversion carries the
same terms, so converting the format does not launder the licence.

It is still worth scoring to size the gap, exactly as the ticket says. Scoring a
model we cannot ship tells us what the ceiling looks like. Nothing about scoring
it requires shipping it, but accepting the gated licence to download it is itself
a non-commercial agreement, so the benchmark run should be treated as research
and the weights should never reach the product image.

### FretNet is the one worth a second look

It is MIT, by Frank Cwitkowitz, and it does the thing Basic Pitch structurally
cannot: continuous-valued pitch contours assigned per string. That is bend and
slide representation, at the string level, which is both halves of what the
arranger needs and what DAR-28 says matters more than the note count.

The catch is that it ships no trained weights, the usage section of the README is
literally "TODO", and the last commit is June 2023. It depends on two of the
author's other repositories. Using it means training it on GuitarSet ourselves
through his `amt-tools` framework, under six-fold cross-validation.

That is not a spike. It is its own piece of work, and it should not be inside
DAR-28. What belongs in DAR-28 is the decision of whether the continuous-pitch
output is worth that work, which we can only judge after the baseline numbers
exist.

## Datasets

| Dataset | Licence | Source |
|---|---|---|
| GuitarSet | CC BY 4.0 | Zenodo record 3371780 |
| EGDB rendered through BIAS FX2 | CC BY 4.0 | Zenodo record 12674910 |
| Guitar-TECHS | CC BY 4.0 | Zenodo record 14963133 |
| EGSet12 | CC BY 4.0 | Zenodo record 11406378 |
| EG-IPT | CC BY 4.0 | Zenodo record 15205644 |

All of them permit commercial use with attribution. None carries a non-commercial
clause. We will need an attribution list in the product before shipping, and the
GuitarSet authors also ask for a citation in academic use, which does not bind us
but is cheap to honour.

I could not pin the licence of the original EGDB release at source. The amp-sim
re-render is the larger and more useful version anyway, and that one is CC BY 4.0,
so the gap does not block anything. Resolve it before training on the original DI
recordings specifically.

Guitar-TECHS was not on the candidate list and is worth adding to it. It is a 2025
set built around playing techniques, which is the label we need for bends and
slides and the thing GuitarSet does not annotate.

## What this changes

The candidate list for the benchmark is now Basic Pitch and MuScriptor, not three
models. That makes the benchmark smaller and faster to build than the ticket
assumed.

FretNet becomes a separate question to answer after the baseline exists, not a
candidate to score now.

The fine-tuning path in `decisions.md` is legally clear, which it was not known to
be when that was written. The blocker there was never the licence, it is still
that we cannot yet tell a better transcription from a worse one.

## Still open

The accuracy half of DAR-28 has not started. Nothing here says how good Basic
Pitch actually is.

Whether to add Guitar-TECHS to the benchmark, so technique errors can be scored
and not just pitch errors.

The original EGDB licence, if we ever want the clean DI recordings rather than the
amp-sim renders.
