"""DAR-28, second half: what do Demucs and phone audio cost against the ceiling?

The first half measured Basic Pitch on GuitarSet's clean microphone recordings and
got 0.831 F1 at the `balanced` setting. That is the ceiling. Nothing in the product
ever sees audio that clean: a real upload has been through a phone microphone, a
social network's encoder, and then Demucs. This measures what each of those costs.

It has to be measured on GuitarSet rather than on Eben's own clips, and the reason
matters. His clips have no ground truth, so there is no F1 to compute on them. The
only numbers they can produce are the proxies, and the first half of DAR-28 showed
both proxies are weak: out-of-key share is dead, and octave-pair share has a floor
that moves with the material. So degrading GuitarSet is the only way to get a real
cost in F1 points, because the annotations survive the degradation. The same notes
are being played; they are just harder to hear.

The conditions, each one adding a stage to the one above it:

  clean           the mic recording, the ceiling from the first half
  codec           AAC at 64 kbps and back, so compression is isolated from capture
  phone           band-limited, compressed, noise floor, then the codec
  demucs          the clean recording through htdemucs_6s, guitar stem out
  phone_demucs    the production path: phone audio, then separation
  compmix         the solo take mixed with the matching comp take, 6 dB down
  compmix_demucs  that mix through separation, which is the backing-track case

`compmix` is the closest thing GuitarSet offers to a real upload. The comp take is
the same progression at the same tempo in the same key, so mixing it under the solo
gives a plausible "lead over accompaniment" input, and the solo's annotations are
still the right answer. It is not a band mix. Nothing here measures the full-band
case, because no dataset we can license has ground-truth guitar inside a real mix,
and that gap is called out in the report rather than guessed at.

Eben's nine DAR-3 clips are also re-transcribed, from the stems DAR-3 already left
in its volume, and reported with proxies only. Not as a quality score, which they
cannot support, but to check whether his clips look like the simulated conditions.
If they do, the F1 costs measured here transfer to them.

Run order, from the pipeline directory. The first half's fetch must have run first.

    modal run spikes/dar28_degradation.py --limit 4                   # smoke test
    modal run spikes/dar28_degradation.py --limit 60
    modal run spikes/dar28_degradation.py --clips-only

Results land in spikes/dar28-results/.
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import modal

# dar28_benchmark holds the scoring, the settings and the tolerances. Reusing it is
# the point: a second copy of classify_errors that drifted from the first would make
# the two halves of DAR-28 quietly incomparable. Both paths go on sys.path because
# this module is imported twice, once locally to build the app and once inside the
# container, where the spikes directory is mounted at /root/spikes.
_HERE = Path(__file__).resolve().parent
for _path in (str(_HERE), "/root/spikes"):
    if _path not in sys.path:
        sys.path.insert(0, _path)

import dar28_benchmark as bench

app = modal.App("music-tutor-dar28-degradation")

vol = bench.vol
VOL = bench.VOL

# DAR-3's volume, mounted read-only, for the nine clips and the stems it already
# separated. Re-separating them would cost GPU time to reproduce files that exist.
dar3_vol = modal.Volume.from_name("dar3-spike", create_if_missing=True)
DAR3 = "/dar3"

SPIKES_MOUNT = "/root/spikes"

def with_spikes(image: modal.Image) -> modal.Image:
    """Mount this directory so dar28_benchmark can be imported in the container.

    Every image needs this, not just the scoring one. Modal imports this module
    inside each container to find the function it was asked to run, and the import
    of dar28_benchmark at the top of this file runs with it. An image without the
    mount fails at startup, before the function body is ever reached.
    """
    return image.add_local_dir(
        _HERE,
        remote_path=SPIKES_MOUNT,
        ignore=["dar28-results", "dar28-results/*", "__pycache__", "__pycache__/*"],
    )


score_image = with_spikes(bench.benchmark_image)

# Separation needs its own image for the reason DAR-3 gives: Demucs and Basic Pitch
# disagree about numpy and about half of scipy. Demucs' weights are research-use
# only, which is fine for measurement and not fine for shipping. See DAR-26.
separate_image = with_spikes(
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

# Six stems, because DAR-3 settled that question: htdemucs_6s gives the guitar its
# own stem and four-stem htdemucs leaves it mixed in with keys and synths.
DEMUCS_MODEL = "htdemucs_6s"
DEMUCS_STEM = "guitar"

T4_USD_PER_SECOND = 0.000164

# Each condition is a recipe for the audio plus whether it then goes through Demucs.
# "source" means the untouched mic recording, so `clean` prepares nothing and scores
# exactly what the first half scored, which is the check that the two agree.
CONDITIONS = {
    "clean": ("source", False),
    "codec": ("codec", False),
    "phone": ("phone", False),
    "demucs": ("source", True),
    "phone_demucs": ("phone", True),
    "compmix": ("compmix", False),
    "compmix_demucs": ("compmix", True),
}

# What a phone and a social network do to a guitar, in the order they do it.
#
#   mono                    a phone clip is effectively mono and Demucs gets mono
#   80 Hz to 15 kHz         a phone microphone has no useful output outside that
#   compressor              every phone applies automatic gain control
#   pink noise at -48 dBFS  room tone, which a close pickup recording has none of
#   AAC 64 kbps             the low end of what social video carries
#   loudnorm to -14 LUFS    what the platforms normalise to
#
# Deliberately not simulated: room reverb. Doing it properly needs a measured
# impulse response, and inventing one would put a made-up number in the report.
# So the phone figures here are optimistic, and the report says so.
PHONE_CHAIN = (
    "aformat=channel_layouts=mono,aresample=44100,"
    "highpass=f=80,lowpass=f=15000,"
    "acompressor=threshold=-18dB:ratio=4:attack=5:release=120"
)
NOISE_AMPLITUDE = 0.004
CODEC_BITRATE = "64k"
# The comp take sits 6 dB under the solo, which is roughly where a backing track
# sits under a lead in the clips Eben actually uploaded.
COMP_GAIN = 0.5


def comp_partner(track_id: str) -> str | None:
    """The comp take matching a solo take, or None if this is not a solo take."""
    if not track_id.endswith("_solo"):
        return None
    return track_id[: -len("_solo")] + "_comp"


def prepared_path(condition: str, track_id: str) -> str:
    """Where the audio for a condition lives, before any separation."""
    recipe, _ = CONDITIONS[condition]
    if recipe == "source":
        return f"{VOL}/guitarset/audio_mono-mic/{track_id}_mic.wav"
    return f"{VOL}/degraded/{recipe}/{track_id}.wav"


def scored_path(condition: str, track_id: str) -> str:
    """Where the audio Basic Pitch actually reads lives, after any separation."""
    _, separated = CONDITIONS[condition]
    if not separated:
        return prepared_path(condition, track_id)
    return f"{VOL}/stems/{condition}/{track_id}.wav"


def recipes_for(conditions: list[str]) -> list[str]:
    """The distinct audio recipes these conditions need, excluding the untouched one.

    Two conditions can share a recipe: `phone` and `phone_demucs` both read the same
    degraded file, and preparing it twice would be wasted work.
    """
    seen = []
    for condition in conditions:
        recipe, _ = CONDITIONS[condition]
        if recipe != "source" and recipe not in seen:
            seen.append(recipe)
    return seen


def prep_commands(recipe: str, track_id: str, work_dir: str) -> list[list[str]]:
    """The ffmpeg calls that turn a mic recording into one degraded variant.

    Returned as argv lists rather than shell strings so nothing has to be quoted and
    a track id can never be read as part of a command.
    """
    source = f"{VOL}/guitarset/audio_mono-mic/{track_id}_mic.wav"
    destination = f"{VOL}/degraded/{recipe}/{track_id}.wav"

    if recipe == "codec":
        intermediate = f"{work_dir}/{track_id}.m4a"
        return [
            ["ffmpeg", "-y", "-loglevel", "error", "-i", source,
             "-ac", "1", "-ar", "44100", "-c:a", "aac", "-b:a", CODEC_BITRATE,
             intermediate],
            ["ffmpeg", "-y", "-loglevel", "error", "-i", intermediate,
             "-ac", "1", "-ar", "44100", destination],
        ]

    if recipe == "phone":
        pre = f"{work_dir}/{track_id}_pre.wav"
        intermediate = f"{work_dir}/{track_id}.m4a"
        graph = (
            f"[0:a]{PHONE_CHAIN}[s];"
            "[s][1:a]amix=inputs=2:duration=first:normalize=0,"
            "loudnorm=I=-14:TP=-1.5:LRA=11[out]"
        )
        return [
            ["ffmpeg", "-y", "-loglevel", "error",
             "-i", source,
             "-f", "lavfi", "-i", f"anoisesrc=c=pink:r=44100:a={NOISE_AMPLITUDE}",
             "-filter_complex", graph,
             "-map", "[out]", "-ac", "1", "-ar", "44100", pre],
            ["ffmpeg", "-y", "-loglevel", "error", "-i", pre,
             "-c:a", "aac", "-b:a", CODEC_BITRATE, intermediate],
            ["ffmpeg", "-y", "-loglevel", "error", "-i", intermediate,
             "-ac", "1", "-ar", "44100", destination],
        ]

    if recipe == "compmix":
        partner = comp_partner(track_id)
        if partner is None:
            return []
        comp = f"{VOL}/guitarset/audio_mono-mic/{partner}_mic.wav"
        graph = (
            "[0:a]aformat=channel_layouts=mono[a];"
            f"[1:a]aformat=channel_layouts=mono,volume={COMP_GAIN}[b];"
            "[a][b]amix=inputs=2:duration=first:normalize=0[out]"
        )
        return [
            ["ffmpeg", "-y", "-loglevel", "error", "-i", source, "-i", comp,
             "-filter_complex", graph,
             "-map", "[out]", "-ac", "1", "-ar", "44100", destination],
        ]

    raise ValueError(f"unknown recipe: {recipe}")


def chunk(items: list, size: int) -> list[list]:
    """Split a list into batches, so one container can load Demucs once for many."""
    if size < 1:
        raise ValueError("size must be at least 1")
    return [items[i : i + size] for i in range(0, len(items), size)]


@app.function(image=score_image, volumes={VOL: vol}, timeout=600)
def list_tracks() -> list[str]:
    """Every track GuitarSet has, taken from the annotation filenames.

    The first half has the same function, but a Modal function can only be called
    on a running app, and that one belongs to the benchmark app rather than this
    one. Reaching across would mean deploying it, which nobody has approved.
    """
    import glob
    import os

    vol.reload()
    paths = glob.glob(f"{VOL}/guitarset/annotation/*.jams")
    return sorted(os.path.basename(p)[: -len(".jams")] for p in paths)


@app.function(image=score_image, volumes={VOL: vol}, timeout=3600, cpu=4.0)
def prepare(recipe: str, track_ids: list[str]) -> dict:
    """Build one degraded variant for a batch of tracks with ffmpeg."""
    import os
    import subprocess
    import tempfile

    vol.reload()
    os.makedirs(f"{VOL}/degraded/{recipe}", exist_ok=True)
    started = time.monotonic()
    done, skipped, failed = 0, 0, []

    with tempfile.TemporaryDirectory() as work_dir:
        for track_id in track_ids:
            destination = f"{VOL}/degraded/{recipe}/{track_id}.wav"
            # Idempotent, so a rerun after a partial failure is cheap.
            if os.path.isfile(destination) and os.path.getsize(destination) > 0:
                skipped += 1
                continue
            commands = prep_commands(recipe, track_id, work_dir)
            if not commands:
                failed.append(f"{track_id}: no recipe")
                continue
            for command in commands:
                result = subprocess.run(
                    command, capture_output=True, text=True, check=False
                )
                if result.returncode != 0:
                    failed.append(f"{track_id}: {result.stderr.strip()[:200]}")
                    break
            else:
                done += 1

    vol.commit()
    return {
        "recipe": recipe,
        "prepared": done,
        "already_there": skipped,
        "failed": failed,
        "seconds": round(time.monotonic() - started, 1),
    }


@app.function(
    image=separate_image, gpu="T4", volumes={VOL: vol}, timeout=3600
)
def separate(condition: str, track_ids: list[str]) -> dict:
    """Run a batch of tracks through Demucs and keep the guitar stem.

    Batched on purpose. Loading htdemucs_6s takes longer than separating half a
    minute of audio, so one container doing ten tracks beats ten doing one.
    """
    import os

    import torch
    from demucs.apply import apply_model
    from demucs.audio import AudioFile, save_audio
    from demucs.pretrained import get_model

    vol.reload()
    out_dir = f"{VOL}/stems/{condition}"
    os.makedirs(out_dir, exist_ok=True)

    started = time.monotonic()
    model = get_model(DEMUCS_MODEL)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    model.to(device)
    model.eval()
    load_seconds = time.monotonic() - started
    stem_index = list(model.sources).index(DEMUCS_STEM)

    separated, skipped, failed = 0, 0, []
    audio_seconds, apply_seconds = 0.0, 0.0

    for track_id in track_ids:
        destination = f"{out_dir}/{track_id}.wav"
        if os.path.isfile(destination) and os.path.getsize(destination) > 0:
            skipped += 1
            continue
        source = prepared_path(condition, track_id)
        if not os.path.isfile(source):
            failed.append(f"{track_id}: input missing")
            continue
        try:
            wav = AudioFile(source).read(
                streams=0, samplerate=model.samplerate, channels=model.audio_channels
            )
            audio_seconds += wav.shape[-1] / model.samplerate
            reference = wav.mean(0)
            mean, std = reference.mean(), reference.std()
            wav = (wav - mean) / std

            apply_started = time.monotonic()
            with torch.no_grad():
                stems = apply_model(
                    model, wav[None], device=device, split=True, overlap=0.25,
                    progress=False,
                )[0]
            apply_seconds += time.monotonic() - apply_started
            stem = stems[stem_index] * std + mean
            save_audio(stem.cpu(), destination, samplerate=model.samplerate)
            separated += 1
        except Exception as error:  # noqa: BLE001
            failed.append(f"{track_id}: {type(error).__name__}: {error}")

    vol.commit()
    total = time.monotonic() - started
    return {
        "condition": condition,
        "device": device,
        "separated": separated,
        "already_there": skipped,
        "failed": failed,
        "model_load_seconds": round(load_seconds, 1),
        "audio_seconds": round(audio_seconds, 1),
        "separate_seconds": round(apply_seconds, 1),
        "total_seconds": round(total, 1),
        "gpu_cost_usd": round(total * T4_USD_PER_SECOND, 4),
    }


@app.function(image=score_image, volumes={VOL: vol}, timeout=1800, cpu=2.0)
def score_variant(track_id: str, condition: str, params_names: list[str]) -> list[dict]:
    """Transcribe one track under one condition and score it against ground truth.

    The reference notes are the same whatever the condition does to the audio, which
    is the whole reason this works: degrading a recording does not change which notes
    the guitarist played.
    """
    import os
    import sys as _sys

    if SPIKES_MOUNT not in _sys.path:
        _sys.path.insert(0, SPIKES_MOUNT)

    import dar28_benchmark as scoring
    import numpy as np
    from basic_pitch import ICASSP_2022_MODEL_PATH
    from basic_pitch.inference import predict
    from mir_eval.transcription import match_notes, precision_recall_f1_overlap

    vol.reload()

    audio_path = scored_path(condition, track_id)
    if not os.path.isfile(audio_path):
        return [{"track": track_id, "condition": condition, "error": "audio missing"}]
    jams_path = f"{VOL}/guitarset/annotation/{track_id}.jams"
    if not os.path.isfile(jams_path):
        return [{"track": track_id, "condition": condition, "error": "no annotation"}]

    reference = scoring.read_reference_notes(jams_path)
    ref_notes = [(o, f, p) for o, f, p, _ in reference]
    if not ref_notes:
        return [{"track": track_id, "condition": condition, "error": "no ref notes"}]

    ref_intervals = np.array([[o, f] for o, f, _ in ref_notes])
    ref_hz = np.array([440.0 * 2 ** ((p - 69) / 12) for _, _, p in ref_notes])
    ref_proxy = scoring.proxy_metrics(ref_notes)

    rows = []
    for params_name in params_names:
        started = time.monotonic()
        _, _, notes = predict(
            audio_path, ICASSP_2022_MODEL_PATH, **scoring.PARAM_SETS[params_name]
        )
        seconds = time.monotonic() - started

        est_notes = [(float(s), float(e), float(p)) for s, e, p, _a, *_ in notes]
        row = {
            "track": track_id,
            "condition": condition,
            "player": scoring.track_player(track_id),
            "style": scoring.track_style(track_id),
            "params": params_name,
            "ref_notes": len(ref_notes),
            "est_notes": len(est_notes),
            "transcribe_seconds": round(seconds, 2),
        }

        if not est_notes:
            row.update({"precision": 0.0, "recall": 0.0, "f1": 0.0, "onset_f1": 0.0})
            rows.append(row)
            continue

        est_intervals = np.array([[s, e] for s, e, _ in est_notes])
        est_hz = np.array([440.0 * 2 ** ((p - 69) / 12) for _, _, p in est_notes])

        shared = {
            "onset_tolerance": scoring.ONSET_TOLERANCE,
            "offset_ratio": None,
        }
        precision, recall, f1, _ = precision_recall_f1_overlap(
            ref_intervals, ref_hz, est_intervals, est_hz,
            pitch_tolerance=scoring.PITCH_TOLERANCE_CENTS, **shared,
        )
        onset_p, onset_r, onset_f1, _ = precision_recall_f1_overlap(
            ref_intervals, ref_hz, est_intervals, est_hz,
            pitch_tolerance=1e9, **shared,
        )
        pairs = match_notes(
            ref_intervals, ref_hz, est_intervals, est_hz,
            pitch_tolerance=scoring.PITCH_TOLERANCE_CENTS, **shared,
        )
        errors = scoring.classify_errors(ref_notes, est_notes, pairs)
        est_proxy = scoring.proxy_metrics(est_notes)

        row.update(
            {
                "precision": round(float(precision), 4),
                "recall": round(float(recall), 4),
                "f1": round(float(f1), 4),
                "onset_precision": round(float(onset_p), 4),
                "onset_recall": round(float(onset_r), 4),
                "onset_f1": round(float(onset_f1), 4),
                "matched": len(pairs),
                **errors,
                "est_out_of_key_share": est_proxy["out_of_key_share"],
                "est_octave_pair_share": est_proxy["octave_pair_share"],
                "ref_out_of_key_share": ref_proxy["out_of_key_share"],
                "ref_octave_pair_share": ref_proxy["octave_pair_share"],
            }
        )
        rows.append(row)

    return rows


@app.function(
    image=score_image,
    volumes={VOL: vol, DAR3: dar3_vol},
    timeout=1800,
    cpu=2.0,
)
def score_clip(clip: str, params_names: list[str]) -> list[dict]:
    """Re-transcribe one of Eben's clips and report proxies, with no F1.

    There is no ground truth for these, so there is no F1 to report and this does not
    pretend otherwise. It reads the guitar stem DAR-3 already separated, so it costs
    no GPU, and it computes the same proxies on the same definitions as the GuitarSet
    runs. That is what makes the two comparable.
    """
    import os
    import sys as _sys

    if SPIKES_MOUNT not in _sys.path:
        _sys.path.insert(0, SPIKES_MOUNT)

    import dar28_benchmark as scoring
    from basic_pitch import ICASSP_2022_MODEL_PATH
    from basic_pitch.inference import predict

    dar3_vol.reload()
    stem_path = f"{DAR3}/out/{clip}/{DEMUCS_MODEL}/{DEMUCS_STEM}.wav"
    if not os.path.isfile(stem_path):
        return [{"clip": clip, "error": f"stem missing at {stem_path}"}]

    rows = []
    for params_name in params_names:
        started = time.monotonic()
        _, _, notes = predict(
            stem_path, ICASSP_2022_MODEL_PATH, **scoring.PARAM_SETS[params_name]
        )
        seconds = time.monotonic() - started
        est_notes = [(float(s), float(e), float(p)) for s, e, p, _a, *_ in notes]
        proxy = scoring.proxy_metrics(est_notes)
        span = max((e for _, e, _ in est_notes), default=0.0) - min(
            (s for s, _, _ in est_notes), default=0.0
        )
        rows.append(
            {
                "clip": clip,
                "params": params_name,
                "est_notes": len(est_notes),
                "notes_per_second": round(len(est_notes) / span, 2) if span else None,
                "est_out_of_key_share": proxy["out_of_key_share"],
                "est_octave_pair_share": proxy["octave_pair_share"],
                "transcribe_seconds": round(seconds, 2),
            }
        )
    return rows


def summarise_conditions(rows: list[dict]) -> dict:
    """Average F1 per condition and setting, and price each degradation in points.

    The cost of a condition is measured against `clean` at the same setting, because
    the settings disagree about how much slack they leave and a single baseline would
    flatter whichever one happens to be loosest.
    """
    buckets: dict[tuple[str, str], list[dict]] = {}
    for row in rows:
        if "f1" not in row:
            continue
        buckets.setdefault((row["condition"], row["params"]), []).append(row)

    def mean(values: list[float]) -> float:
        return sum(values) / len(values) if values else 0.0

    summary = {}
    for (condition, params_name), group in buckets.items():
        ref_total = sum(r["ref_notes"] for r in group)
        est_total = sum(r["est_notes"] for r in group)
        missed = sum(r.get("missed_outright", 0) for r in group)
        summary[f"{condition}/{params_name}"] = {
            "condition": condition,
            "params": params_name,
            "tracks": len(group),
            "ref_notes": ref_total,
            "est_notes": est_total,
            "kept_ratio": round(est_total / ref_total, 3) if ref_total else None,
            "f1": round(mean([r["f1"] for r in group]), 4),
            "precision": round(mean([r["precision"] for r in group]), 4),
            "recall": round(mean([r["recall"] for r in group]), 4),
            "onset_f1": round(mean([r.get("onset_f1", 0.0) for r in group]), 4),
            "missed_outright_share": (
                round(missed / ref_total, 4) if ref_total else None
            ),
            "est_octave_pair_share": round(
                mean([r.get("est_octave_pair_share", 0.0) for r in group]), 4
            ),
            "est_out_of_key_share": round(
                mean([r.get("est_out_of_key_share", 0.0) for r in group]), 4
            ),
        }

    for key, entry in summary.items():
        baseline = summary.get(f"clean/{entry['params']}")
        if baseline and key != f"clean/{entry['params']}":
            entry["f1_cost_vs_clean"] = round(entry["f1"] - baseline["f1"], 4)
            entry["recall_cost_vs_clean"] = round(
                entry["recall"] - baseline["recall"], 4
            )
        else:
            entry["f1_cost_vs_clean"] = 0.0
            entry["recall_cost_vs_clean"] = 0.0

    return summary


@app.local_entrypoint()
def main(
    limit: int = 60,
    style: str = "solo",
    params: str = "balanced,default",
    conditions: str = "all",
    clips_only: bool = False,
    skip_clips: bool = False,
) -> None:
    """Degrade GuitarSet, score every condition, and compare Eben's clips to them."""
    param_names = (
        list(bench.PARAM_SETS) if params == "all" else [p.strip() for p in params.split(",")]
    )
    for name in param_names:
        if name not in bench.PARAM_SETS:
            raise ValueError(f"unknown setting: {name}")

    clip_names = [
        "doublestops", "shred", "outdoor-fretboard", "lesson-arpeggio",
        "solo-bedroom", "duo-jam", "band-outdoor", "bass-solo", "bass-headphones",
    ]
    results: dict = {"params": param_names, "guitarset": [], "clips": []}
    out_dir = _HERE / "dar28-results"
    out_dir.mkdir(exist_ok=True)

    if not clips_only:
        condition_names = (
            list(CONDITIONS) if conditions == "all"
            else [c.strip() for c in conditions.split(",")]
        )
        for name in condition_names:
            if name not in CONDITIONS:
                raise ValueError(f"unknown condition: {name}")

        all_tracks = list_tracks.remote()
        tracks = bench.choose_tracks(all_tracks, style, limit)
        print(f"{len(tracks)} tracks, {len(condition_names)} conditions, "
              f"{len(param_names)} settings\n")

        # Stage one: build every degraded variant the conditions need.
        recipes = recipes_for(condition_names)
        if recipes:
            print("Preparing audio")
            batches = [(r, b) for r in recipes for b in chunk(tracks, 15)]
            for report in prepare.starmap(batches):
                print(f"  {report['recipe']}: {report['prepared']} built, "
                      f"{report['already_there']} already there, "
                      f"{len(report['failed'])} failed, {report['seconds']}s")
                for failure in report["failed"][:3]:
                    print(f"    {failure}")

        # Stage two: separation, only for the conditions that ask for it.
        separated = [c for c in condition_names if CONDITIONS[c][1]]
        if separated:
            print("\nSeparating")
            batches = [(c, b) for c in separated for b in chunk(tracks, 10)]
            gpu_cost = 0.0
            for report in separate.starmap(batches):
                gpu_cost += report["gpu_cost_usd"]
                print(f"  {report['condition']}: {report['separated']} separated, "
                      f"{report['already_there']} already there, "
                      f"{len(report['failed'])} failed, "
                      f"{report['separate_seconds']}s of model time on "
                      f"{report['audio_seconds']}s of audio")
                for failure in report["failed"][:3]:
                    print(f"    {failure}")
            print(f"  GPU cost about ${gpu_cost:.3f}")

        # Stage three: transcribe and score.
        print("\nScoring")
        jobs = [(t, c, param_names) for c in condition_names for t in tracks]
        started = time.monotonic()
        for batch in score_variant.starmap(jobs):
            results["guitarset"].extend(batch)
        print(f"  {len(results['guitarset'])} scores in "
              f"{time.monotonic() - started:.0f}s")

        errors = [r for r in results["guitarset"] if "error" in r]
        if errors:
            print(f"  {len(errors)} failed, first few:")
            for row in errors[:5]:
                print(f"    {row['track']} / {row['condition']}: {row['error']}")

        summary = summarise_conditions(results["guitarset"])
        results["summary"] = summary

        print("\nWhat each stage costs, F1 against the same setting on clean audio\n")
        header = (f"{'condition':<16} {'setting':<9} {'F1':>7} {'cost':>7} "
                  f"{'prec':>7} {'recall':>7} {'kept':>6} {'missed':>7}")
        print(header)
        print("-" * len(header))
        for name in condition_names:
            for params_name in param_names:
                entry = summary.get(f"{name}/{params_name}")
                if not entry:
                    continue
                cost = entry["f1_cost_vs_clean"]
                print(
                    f"{name:<16} {params_name:<9} {entry['f1']:>7.3f} "
                    f"{cost:>+7.3f} {entry['precision']:>7.3f} "
                    f"{entry['recall']:>7.3f} {entry['kept_ratio']:>6.2f} "
                    f"{entry['missed_outright_share']:>7.1%}"
                )

    # Eben's clips. Proxies only, and labelled as such everywhere they appear.
    if not skip_clips:
        print("\nEben's DAR-3 clips, proxies only, no ground truth exists for these\n")
        clip_jobs = [(c, param_names) for c in clip_names]
        for batch in score_clip.starmap(clip_jobs):
            results["clips"].extend(batch)

        header = (f"{'clip':<20} {'setting':<9} {'notes':>7} {'per sec':>8} "
                  f"{'octave pairs':>13} {'out of key':>11}")
        print(header)
        print("-" * len(header))
        for row in results["clips"]:
            if "error" in row:
                print(f"{row['clip']:<20} {row['error']}")
                continue
            print(
                f"{row['clip']:<20} {row['params']:<9} {row['est_notes']:>7} "
                f"{(row['notes_per_second'] or 0):>8.2f} "
                f"{row['est_octave_pair_share']:>13.1%} "
                f"{row['est_out_of_key_share']:>11.1%}"
            )

    tag = "clips" if clips_only else f"{style}_{limit}"
    destination = out_dir / f"degradation_{tag}.json"
    destination.write_text(json.dumps(results, indent=2))
    print(f"\nWrote {destination}")
