"""DAR-3 spike: how good are Demucs and Basic Pitch on real guitar clips?

The pipeline we picked on paper is ffmpeg, then Demucs to pull the guitar out of
the mix, then Basic Pitch to turn that stem into notes. This runs it end to end on
real clips and reports what came back, so we find out whether the transcription is
good enough to teach from before anything gets built on top of it.

It runs two Demucs models against a set of Basic Pitch settings, because the
interesting question is not "does it work" but which combination is worth keeping:

  htdemucs     four stems, guitar is buried in `other` with the keys and synths
  htdemucs_6s  six stems, guitar gets its own
  default      Basic Pitch out of the box, and the fallback if recall matters most
  tuned        broken, kept for the record: its note-length floor is below the
               library default, so it adds notes instead of removing them
  strict       every threshold at or above the default, and it cuts too deep.
               Audibly drops notes, and loses to `balanced` on the metrics too
  balanced     `strict` with the length floor back at the library default, and
               what the pipeline should use

Setup, once:

    modal volume create dar3-spike

Per clip, from wherever the wavs are:

    modal volume put dar3-spike clipA.wav input/clipA.wav

Then, from the pipeline directory:

    modal run spikes/dar3_transcription.py --clip clipA

If the clip is not a guitar, point it at the right stem instead, which is how a
bass clip gets measured rather than just failing:

    modal run spikes/dar3_transcription.py --clip clipB --stem bass

Everything lands in the volume under out/<clip>/. Pull it down to score by ear:

    modal volume get dar3-spike out ./dar3-out

The file to listen to is <clip>/<model>/<params>_compare.wav: the separated stem
in the left ear, the transcription played back in the right. If they drift apart
you can hear it immediately, which is faster than reading a piano roll.
"""

from __future__ import annotations

import json
import time

import modal

app = modal.App("music-tutor-dar3-spike")

vol = modal.Volume.from_name("dar3-spike", create_if_missing=True)
VOL = "/vol"

# Python 3.11, not 3.12. Basic Pitch's own docs stop at 3.11, and Demucs 4.0.1
# shipped before 3.12 existed. The spike is not the place to find out which of
# those two claims is stale.
#
# Separation and transcription get separate images on purpose. They disagree about
# numpy and about half of scipy, and keeping them apart here mirrors how they will
# run in production anyway: one GPU stage, one CPU stage.
# Demucs' weights are research-use only, which is fine for a spike and not fine
# for a paid product. See DAR-26 and docs/decisions.md.
separate_image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("ffmpeg")
    .pip_install(
        "numpy<2",
        "torch==2.4.1",
        "torchaudio==2.4.1",
        "demucs==4.0.1",
        "soundfile",
    )
)

transcribe_image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("ffmpeg")
    .pip_install(
        "numpy<2",
        "basic-pitch[onnx]",
        "onnxruntime",
        "pretty_midi",
        "soundfile",
        "librosa",
    )
)

# Published T4 rate. Worth re-checking against modal.com/pricing before anyone
# quotes a per-clip cost outside this report.
T4_USD_PER_SECOND = 0.000164

# Two settings per clip. `guitar` narrows the frequency window to what a guitar can
# actually produce, which is the cheapest possible fix for octave errors: a note an
# octave below the low string is not a quiet note, it is a wrong one.
#
# 60 Hz sits just under B1 (61.7), the low string on a 7-string in standard tuning.
# 1400 Hz sits just above E6 (1318.5), the 24th fret of the high E.
PARAM_SETS = {
    "default": {},
    "tuned": {
        "onset_threshold": 0.6,
        # Basic Pitch's own default is 127.7 ms, so this is looser, not tighter.
        # Left as it was because the first run used it and the numbers are in the
        # report; `strict` below is the corrected version. See DAR-3.
        "frame_threshold": 0.3,
        "minimum_note_length": 60.0,
        "minimum_frequency": 60.0,
        "maximum_frequency": 1400.0,
    },
    # What `tuned` was meant to be. Every value here is at or above Basic Pitch's
    # default, so each one can only remove notes:
    #   onset 0.6        default 0.5, so an onset needs more evidence
    #   frame 0.4        default 0.3, so a note has to stay audible to survive
    #   length 190 ms    default 127.7, and under a tenth of a second is a click
    # The frequency window is unchanged: 60 Hz sits just under B1, the low string
    # on a 7-string, and 1400 Hz just over the 24th fret of the high E.
    #
    # Measured and then heard to overshoot. It is dominated by `balanced` below:
    # fewer notes AND a worse octave-double rate on the cleanest clip. Kept as a
    # benchmark candidate, not as a setting to ship.
    "strict": {
        "onset_threshold": 0.6,
        "frame_threshold": 0.4,
        "minimum_note_length": 190.0,
        "minimum_frequency": 60.0,
        "maximum_frequency": 1400.0,
    },
    # `strict` overshoots. Median note length on these clips is 220-230 ms, so a
    # 190 ms floor throws away roughly the shortest third, and on the two busiest
    # clips notes arrive every 139 ms. This keeps the two tightenings that are
    # defensible and leaves the length floor at Basic Pitch's own default.
    #
    # Scored by ear on 2026-12-16 and it held up: clean, with no notes audibly
    # missing, where `strict` on the same clip was heard as dropping notes. This
    # is the setting the pipeline uses. `default` is the fallback if anything
    # downstream turns out to need every note it can get. See DAR-3.
    "balanced": {
        "onset_threshold": 0.6,
        "frame_threshold": 0.4,
        "minimum_note_length": 127.7,
        "minimum_frequency": 60.0,
        "maximum_frequency": 1400.0,
    },
}

MODELS = ("htdemucs", "htdemucs_6s")

# The stem we care about, per model. htdemucs has no guitar stem, so `other` is the
# closest thing it offers and part of what this spike is measuring is how much that
# costs us.
GUITAR_STEM = {"htdemucs": "other", "htdemucs_6s": "guitar"}


@app.function(image=separate_image, gpu="T4", volumes={VOL: vol}, timeout=1800)
def separate(clip: str, model_name: str) -> dict:
    """Split one clip into stems. Returns timings and the energy in each stem."""
    import os

    import torch
    from demucs.apply import apply_model
    from demucs.audio import AudioFile, save_audio
    from demucs.pretrained import get_model

    started = time.monotonic()
    src = f"{VOL}/input/{clip}.wav"
    out_dir = f"{VOL}/out/{clip}/{model_name}"
    os.makedirs(out_dir, exist_ok=True)

    load_started = time.monotonic()
    model = get_model(model_name)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    model.to(device)
    model.eval()
    load_seconds = time.monotonic() - load_started

    wav = AudioFile(src).read(
        streams=0, samplerate=model.samplerate, channels=model.audio_channels
    )
    duration = wav.shape[-1] / model.samplerate

    # Demucs expects the input centred and scaled, and the stems scaled back after.
    ref = wav.mean(0)
    mean, std = ref.mean(), ref.std()
    wav = (wav - mean) / std

    apply_started = time.monotonic()
    with torch.no_grad():
        stems = apply_model(
            model, wav[None], device=device, split=True, overlap=0.25, progress=False
        )[0]
    apply_seconds = time.monotonic() - apply_started
    stems = stems * std + mean

    energy = {}
    for name, stem in zip(model.sources, stems):
        save_audio(stem.cpu(), f"{out_dir}/{name}.wav", samplerate=model.samplerate)
        energy[name] = float(stem.pow(2).mean().sqrt())

    total = sum(energy.values()) or 1.0
    vol.commit()

    return {
        "clip": clip,
        "model": model_name,
        "device": device,
        "gpu_name": torch.cuda.get_device_name(0) if device == "cuda" else None,
        "clip_seconds": round(duration, 2),
        "model_load_seconds": round(load_seconds, 2),
        "separate_seconds": round(apply_seconds, 2),
        "total_seconds": round(time.monotonic() - started, 2),
        "realtime_factor": round(apply_seconds / duration, 3) if duration else None,
        "stem_rms": {k: round(v, 5) for k, v in energy.items()},
        "stem_share": {k: round(v / total, 3) for k, v in energy.items()},
    }


@app.function(image=transcribe_image, volumes={VOL: vol}, timeout=1800, cpu=4.0)
def transcribe(
    clip: str, model_name: str, params_name: str, stem: str | None = None
) -> dict:
    """Turn one stem into notes, write the MIDI, and describe what came out.

    `stem` overrides which stem gets transcribed. It defaults to whichever one holds
    the guitar, which is the only one the product cares about, but a bass clip needs
    the bass stem and the override is how that gets measured.
    """
    from basic_pitch import ICASSP_2022_MODEL_PATH
    from basic_pitch.inference import predict

    # A warm container keeps the volume view it mounted with. Without this it
    # cannot see a stem that separate() wrote after that moment, and fails with a
    # missing file that is plainly sitting there.
    vol.reload()

    default_stem = GUITAR_STEM[model_name]
    stem = stem or default_stem
    # Outputs from an overridden stem get their own names so a second run does not
    # quietly overwrite the first one's results.
    prefix = params_name if stem == default_stem else f"{stem}_{params_name}"
    stem_path = f"{VOL}/out/{clip}/{model_name}/{stem}.wav"
    out_midi = f"{VOL}/out/{clip}/{model_name}/{prefix}.mid"

    started = time.monotonic()
    _, midi_data, notes = predict(
        stem_path, ICASSP_2022_MODEL_PATH, **PARAM_SETS[params_name]
    )
    seconds = time.monotonic() - started
    midi_data.write(out_midi)

    stats = describe_notes(notes)
    stats.update(
        {
            "clip": clip,
            "model": model_name,
            "params": params_name,
            "stem": stem,
            "transcribe_seconds": round(seconds, 2),
            "midi": out_midi.replace(f"{VOL}/", ""),
        }
    )

    # Stem left, transcription right. Playable evidence beats a note count.
    compare = f"{VOL}/out/{clip}/{model_name}/{prefix}_compare.wav"
    write_compare_wav(stem_path, notes, compare)
    stats["compare_wav"] = compare.replace(f"{VOL}/", "")

    # The note list itself, readable without loading anything. Pitch bends are
    # dropped: nothing downstream reads them yet.
    events = [
        {"start": round(s, 4), "end": round(e, 4), "pitch": int(p), "amp": round(float(a), 4)}
        for s, e, p, a, *_ in notes
    ]
    with open(f"{VOL}/out/{clip}/{model_name}/{prefix}_notes.json", "w") as fh:
        json.dump(events, fh)
    vol.commit()
    return stats


def describe_notes(notes: list) -> dict:
    """Everything about a transcription that can be judged without ears.

    None of this says the notes are right. It says whether they are plausible: a
    guitar cannot play below its lowest string, cannot sound eight notes at once,
    and a human does not pick thirty-millisecond notes on purpose. Counts in those
    buckets are where the failures hide.
    """
    import numpy as np

    if not notes:
        return {"note_count": 0}

    starts = np.array([n[0] for n in notes])
    ends = np.array([n[1] for n in notes])
    pitches = np.array([n[2] for n in notes])
    amps = np.array([n[3] for n in notes])
    lengths = ends - starts
    span = float(ends.max() - starts.min()) or 1.0

    # Rough polyphony: how many notes are sounding at each 10 ms tick.
    grid = np.arange(starts.min(), ends.max(), 0.01)
    sounding = ((starts[:, None] <= grid[None, :]) & (ends[:, None] > grid[None, :])).sum(0)

    # MIDI 40 is E2, the low string of a guitar in standard tuning. MIDI 35 is a
    # fifth below that, under anything a 7-string reaches, so notes below it are
    # almost certainly octave errors off a bass line that leaked into the stem.
    return {
        "note_count": len(notes),
        "notes_per_second": round(len(notes) / span, 2),
        "pitch_min": int(pitches.min()),
        "pitch_max": int(pitches.max()),
        "below_low_e": int((pitches < 40).sum()),
        "well_below_low_e": int((pitches < 35).sum()),
        "above_24th_fret": int((pitches > 88).sum()),
        "median_length_ms": round(float(np.median(lengths)) * 1000, 1),
        "under_50ms": int((lengths < 0.05).sum()),
        "under_80ms": int((lengths < 0.08).sum()),
        "median_amplitude": round(float(np.median(amps)), 3),
        "quiet_notes": int((amps < 0.3).sum()),
        "max_polyphony": int(sounding.max()),
        "mean_polyphony": round(float(sounding.mean()), 2),
        "over_6_voices": int((sounding > 6).sum()),
        "silent_share": round(float((sounding == 0).mean()), 3),
    }


def write_compare_wav(stem_path: str, notes: list, out_path: str) -> None:
    """Stem in the left ear, a synth playing the transcription in the right.

    The synth is deliberately plain. It is there to check pitch and timing against
    the original, not to sound like a guitar.
    """
    import librosa
    import numpy as np
    import soundfile as sf

    sr = 22050
    stem, _ = librosa.load(stem_path, sr=sr, mono=True)
    right = np.zeros_like(stem)

    for start, end, pitch, amp, _bends in notes:
        i0, i1 = int(start * sr), min(int(end * sr), len(right))
        if i1 <= i0:
            continue
        n = i1 - i0
        t = np.arange(n) / sr
        freq = 440.0 * 2 ** ((pitch - 69) / 12)
        # A few harmonics so the pitch is easy to hear, and a decay so repeated
        # notes on one string stay countable.
        tone = sum(np.sin(2 * np.pi * freq * k * t) / k for k in (1, 2, 3))
        env = np.exp(-3.0 * t) * np.minimum(1.0, t * 200)
        right[i0:i1] += tone * env * float(amp) * 0.2

    peak = max(np.abs(right).max(), 1e-6)
    right = right / peak * 0.5
    stem = stem / max(np.abs(stem).max(), 1e-6) * 0.5
    sf.write(out_path, np.stack([stem, right], axis=1), sr)


@app.local_entrypoint()
def main(
    clip: str,
    models: str = ",".join(MODELS),
    params: str = ",".join(PARAM_SETS),
    stem: str = "",
):
    """Run every model and setting on one clip and print what came back."""
    results = {"clip": clip, "separation": [], "transcription": []}

    for model_name in models.split(","):
        sep = separate.remote(clip, model_name)
        results["separation"].append(sep)
        gpu_cost = sep["total_seconds"] * T4_USD_PER_SECOND
        print(
            f"\n{clip} / {model_name}: {sep['separate_seconds']}s of GPU on a "
            f"{sep['clip_seconds']}s clip ({sep['realtime_factor']}x realtime), "
            f"about ${gpu_cost:.4f} including model load"
        )
        print(f"  stem share: {sep['stem_share']}")

        for params_name in params.split(","):
            stats = transcribe.remote(clip, model_name, params_name, stem or None)
            results["transcription"].append(stats)
            print(
                f"  {params_name}: {stats['note_count']} notes, "
                f"{stats.get('notes_per_second')}/s, pitch "
                f"{stats.get('pitch_min')}-{stats.get('pitch_max')}, "
                f"{stats.get('below_low_e')} below low E, "
                f"{stats.get('under_50ms')} under 50ms, "
                f"max {stats.get('max_polyphony')} voices, "
                f"{stats['transcribe_seconds']}s"
            )

    print("\n" + json.dumps(results, indent=2))
