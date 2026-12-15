# Decisions

Choices worth remembering, with the reasoning, so nobody relitigates them from
scratch or forgets that one is temporary. Newest first.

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
