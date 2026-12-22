"""DAR-28 spike: score Basic Pitch against GuitarSet, where the answers are known.

Every number DAR-3 produced is a proxy. It can say a transcription looks
implausible and it can never say it is wrong, which is why two passes of that spike
overturned each other and why a listening test was the only tie-breaker. GuitarSet
fixes that: 360 recordings with per-string note annotations, so for the first time
we can say a note is missing rather than that a note count looks low.

What this measures, and why each piece is here:

  note F1        the headline, from mir_eval, so it is comparable to published
                 numbers rather than to itself
  onset F1       timing alone, ignoring pitch. A tutor that is right about what
                 and wrong about when is still unusable
  error classes  every wrong note sorted into octave double, octave substitute,
                 wrong pitch, or nothing-was-played-there. DAR-3 suggested the
                 errors are mostly octaves and this is where that gets settled
  missed notes   the axis no threshold can improve and every proxy was blind to.
                 For a teaching product this is the number that matters most
  proxy check    out-of-key share and octave-pair share, the two metrics DAR-3
                 invented, scored against the truth so we learn whether to keep
                 believing them

GuitarSet is clean studio material and our inputs are phone audio with backing
tracks, so these numbers are a ceiling, not a forecast. The second half of DAR-28
runs the same settings over the DAR-3 clips to find out how far the ceiling is from
the floor.

Setup, once. Downloads about 700 MB into the volume, not onto your laptop:

    modal run spikes/dar28_benchmark.py::fetch

Then:

    modal run spikes/dar28_benchmark.py

Flags worth knowing:

    --limit 60        tracks to score, stratified by player and style
    --style solo      solo or comp. Solos are what the product teaches
    --params all      or a comma-separated subset of the DAR-3 settings

Results land in the volume under results/ and print as a table. Basic Pitch runs on
CPU, so this costs cents rather than dollars.
"""

from __future__ import annotations

import json
import time

import modal

app = modal.App("music-tutor-dar28-benchmark")

vol = modal.Volume.from_name("dar28-guitarset", create_if_missing=True)
VOL = "/vol"

# Zenodo record 3371780, the GuitarSet release. CC BY 4.0, confirmed at source on
# 2026-12-16, so benchmarking and later fine-tuning are both clean for a paid
# product as long as we attribute. See docs/dar28-candidate-licences.md.
ZENODO_RECORD = "3371780"
# The mic recording, not the pickup mix. Our inputs are microphones pointed at
# rooms, so the mic version is the nearer relative of what we actually get.
GSET_FILES = ("annotation.zip", "audio_mono-mic.zip")

# Python 3.11 for the same reason as DAR-3: Basic Pitch's own docs stop there.
benchmark_image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("ffmpeg")
    .pip_install(
        "numpy<2",
        "basic-pitch[onnx]",
        "onnxruntime",
        "pretty_midi",
        "soundfile",
        "librosa",
        "mir_eval",
        "requests",
    )
)

# The same four settings DAR-3 ended up with, scored here against ground truth
# instead of against each other. `tuned` is known broken and is included anyway,
# because the report quotes its numbers and they should be comparable.
PARAM_SETS = {
    "default": {},
    "tuned": {
        "onset_threshold": 0.6,
        "frame_threshold": 0.3,
        "minimum_note_length": 60.0,
        "minimum_frequency": 60.0,
        "maximum_frequency": 1400.0,
    },
    "strict": {
        "onset_threshold": 0.6,
        "frame_threshold": 0.4,
        "minimum_note_length": 190.0,
        "minimum_frequency": 60.0,
        "maximum_frequency": 1400.0,
    },
    "balanced": {
        "onset_threshold": 0.6,
        "frame_threshold": 0.4,
        "minimum_note_length": 127.7,
        "minimum_frequency": 60.0,
        "maximum_frequency": 1400.0,
    },
}

# mir_eval's defaults, spelled out because every published guitar number depends on
# them and a silent change here would make us incomparable to the literature.
# 50 ms onset window, 50 cents pitch window, offsets ignored.
ONSET_TOLERANCE = 0.05
PITCH_TOLERANCE_CENTS = 50.0

# A note counts as an octave error if it sits within a quartertone of exactly twelve
# semitones from a reference note that starts at roughly the same time.
OCTAVE_SLACK = 0.5


def track_style(track_id: str) -> str:
    """Rock, jazz, funk, bossa nova or singer-songwriter, from the filename.

    GuitarSet names look like `00_BN1-129-Eb_solo`: player, progression, tempo, key,
    then whether it is comping or soloing. The progression prefix is the style.
    """
    try:
        progression = track_id.split("_")[1]
    except IndexError:
        return "unknown"
    for prefix in ("BN", "Funk", "Jazz", "Rock", "SS"):
        if progression.startswith(prefix):
            return prefix
    return "unknown"


def track_player(track_id: str) -> str:
    return track_id.split("_")[0]


def choose_tracks(track_ids: list[str], style: str, limit: int) -> list[str]:
    """Spread the sample evenly over players and musical styles.

    Taking the first N alphabetically would hand us one player and two styles, and
    then we would be measuring one guitarist. GuitarSet has six players and five
    styles, so the sample walks the thirty combinations in turn and takes one from
    each until it has enough. Deterministic, so two runs are comparable.
    """
    wanted = [t for t in track_ids if t.endswith(f"_{style}")]
    buckets: dict[tuple[str, str], list[str]] = {}
    for t in sorted(wanted):
        buckets.setdefault((track_player(t), track_style(t)), []).append(t)
    if not buckets:
        return []

    # Visit the player-by-style grid along its diagonals rather than row by row.
    # Reading it row by row means a limit smaller than the grid returns the first
    # two guitarists and nothing else, which is how you accidentally measure one
    # person's picking hand. Walking diagonals means any prefix covers as many
    # players and styles as it possibly can.
    players = sorted({p for p, _ in buckets})
    styles = sorted({s for _, s in buckets})
    player_rank = {p: i for i, p in enumerate(players)}
    style_rank = {s: i for i, s in enumerate(styles)}
    order = sorted(
        buckets,
        key=lambda k: (
            (player_rank[k[0]] + style_rank[k[1]]) % len(styles),
            player_rank[k[0]],
        ),
    )

    chosen: list[str] = []
    depth = 0
    while len(chosen) < limit:
        added = False
        for key in order:
            if depth < len(buckets[key]) and len(chosen) < limit:
                chosen.append(buckets[key][depth])
                added = True
        if not added:
            break
        depth += 1
    return chosen


def read_reference_notes(jams_path: str) -> list[tuple[float, float, float, int]]:
    """Pull the ground-truth notes out of a GuitarSet annotation file.

    JAMS is JSON, so this reads it with the standard library rather than taking on
    the `jams` package, which is unmaintained and fights with modern numpy. There is
    one `note_midi` annotation per string, six in total, and the pitches are floats
    because the annotation follows bends rather than rounding them to a fret.

    Returns (onset, offset, midi_pitch, string_index). The string index comes from
    the annotation's own data_source field and is carried through untouched: nothing
    here depends on whether GuitarSet counts strings from the high E or the low one,
    and that question has to be settled before anyone scores string assignment.
    """
    with open(jams_path) as fh:
        doc = json.load(fh)

    notes: list[tuple[float, float, float, int]] = []
    for ann in doc.get("annotations", []):
        if ann.get("namespace") != "note_midi":
            continue
        source = ann.get("annotation_metadata", {}).get("data_source", "-1")
        try:
            string_index = int(source)
        except (TypeError, ValueError):
            string_index = -1
        for obs in ann.get("data", []):
            onset = float(obs["time"])
            duration = float(obs["duration"])
            notes.append((onset, onset + duration, float(obs["value"]), string_index))
    notes.sort(key=lambda n: (n[0], n[2]))
    return notes


def classify_errors(
    ref: list[tuple[float, float, float]],
    est: list[tuple[float, float, float]],
    matches: list[tuple[int, int]],
) -> dict:
    """Sort every wrong note into a kind of wrong, which a single F1 hides.

    An F1 of 0.7 can mean the model heard a different piece of music or that it
    doubled every note an octave up. Those call for completely different fixes, and
    DAR-3's proxies pointed at the second without being able to prove it.

    The buckets for notes the model invented:

      octave_double      we also found the real note, and then added its octave.
                         A cleanup pass in the arranger can drop these, which is
                         what DAR-10 is for
      octave_substitute  we found the octave instead of the real note, and missed
                         the real one. Worse, because the note is now wrong rather
                         than duplicated
      wrong_pitch        something was played there and we called it the wrong
                         note, and not by an octave
      spurious           nothing was played there at all

    And for notes the model missed:

      missed_to_octave   we played its octave instead
      missed_outright    we produced nothing there. No threshold can fix this one,
                         which is the whole reason this file exists
    """
    matched_est = {e for _, e in matches}
    matched_ref = {r for r, _ in matches}

    counts = {
        "octave_double": 0,
        "octave_substitute": 0,
        "wrong_pitch": 0,
        "spurious": 0,
        "missed_to_octave": 0,
        "missed_outright": 0,
    }

    for i, (onset, _, pitch) in enumerate(est):
        if i in matched_est:
            continue
        near = [
            j
            for j, (r_onset, _, _) in enumerate(ref)
            if abs(r_onset - onset) <= ONSET_TOLERANCE
        ]
        octave_of = [
            j for j in near if abs(abs(ref[j][2] - pitch) - 12.0) <= OCTAVE_SLACK
        ]
        if octave_of:
            # If the note we doubled was itself found, this is a ghost on top of a
            # correct note. If it was missed, we replaced it with its octave.
            if any(j in matched_ref for j in octave_of):
                counts["octave_double"] += 1
            else:
                counts["octave_substitute"] += 1
        elif near:
            counts["wrong_pitch"] += 1
        else:
            counts["spurious"] += 1

    for j, (onset, _, pitch) in enumerate(ref):
        if j in matched_ref:
            continue
        replaced = any(
            abs(e_onset - onset) <= ONSET_TOLERANCE
            and abs(abs(e_pitch - pitch) - 12.0) <= OCTAVE_SLACK
            for e_onset, _, e_pitch in est
        )
        counts["missed_to_octave" if replaced else "missed_outright"] += 1

    return counts


def proxy_metrics(notes: list[tuple[float, float, float]]) -> dict:
    """The two metrics DAR-3 invented, recomputed so they can be checked.

    Out-of-key share fits the best single diatonic scale to the pitch classes and
    reports what does not fit. Octave-pair share counts notes that overlap another
    note exactly twelve semitones away.

    Both are computed here for the estimate and, by the caller, for the ground truth
    as well. That second number is the one that was missing: if real guitar playing
    already scores 10% octave pairs then a transcription scoring 13% is almost
    right, and DAR-3 read it as badly broken.
    """
    if not notes:
        return {"out_of_key_share": 0.0, "octave_pair_share": 0.0}

    major = (0, 2, 4, 5, 7, 9, 11)
    weight = [0.0] * 12
    for onset, offset, pitch in notes:
        weight[round(pitch) % 12] += max(offset - onset, 0.01)
    total_weight = sum(weight) or 1.0
    best_fit = max(
        sum(weight[(root + step) % 12] for step in major) for root in range(12)
    )
    out_of_key = 1.0 - best_fit / total_weight

    pairs = 0
    for onset, offset, pitch in notes:
        for other_onset, other_offset, other_pitch in notes:
            overlaps = onset < other_offset and other_onset < offset
            if overlaps and abs(abs(other_pitch - pitch) - 12.0) <= OCTAVE_SLACK:
                pairs += 1
                break

    return {
        "out_of_key_share": round(out_of_key, 4),
        "octave_pair_share": round(pairs / len(notes), 4),
    }


@app.function(image=benchmark_image, volumes={VOL: vol}, timeout=3600)
def fetch() -> dict:
    """Download GuitarSet into the volume. Idempotent, so rerunning is free."""
    import os
    import zipfile

    import requests

    os.makedirs(f"{VOL}/guitarset", exist_ok=True)
    report = {}

    for name in GSET_FILES:
        target = f"{VOL}/guitarset/{name.replace('.zip', '')}"
        if os.path.isdir(target) and os.listdir(target):
            report[name] = f"already present, {len(os.listdir(target))} files"
            continue

        url = f"https://zenodo.org/records/{ZENODO_RECORD}/files/{name}?download=1"
        archive = f"/tmp/{name}"
        started = time.monotonic()
        # Zenodo answers a bare client with 403, so send a plain generic one. No
        # identifying information goes out with this request.
        with requests.get(
            url, stream=True, timeout=600, headers={"User-Agent": "guitarset-fetch/1.0"}
        ) as resp:
            resp.raise_for_status()
            with open(archive, "wb") as fh:
                fh.writelines(resp.iter_content(chunk_size=1 << 20))
        downloaded = time.monotonic() - started

        os.makedirs(target, exist_ok=True)
        with zipfile.ZipFile(archive) as zf:
            zf.extractall(target)
        os.remove(archive)
        report[name] = f"{len(os.listdir(target))} files, downloaded in {downloaded:.0f}s"

    vol.commit()
    return report


@app.function(image=benchmark_image, volumes={VOL: vol}, timeout=1800, cpu=2.0)
def score_track(track_id: str, params_names: list[str]) -> list[dict]:
    """Transcribe one GuitarSet track at each setting and score it against truth.

    Basic Pitch is called once per setting rather than once in total. The thresholds
    only affect post-processing, so the model output could be reused, but that means
    reaching past the public API into note-creation internals, and a spike is not
    where we want a silent breakage when the library next moves. Inference on half a
    minute of audio is cheap enough that correctness wins.
    """
    import glob
    import os

    import numpy as np
    from basic_pitch import ICASSP_2022_MODEL_PATH
    from basic_pitch.inference import predict
    from mir_eval.transcription import match_notes, precision_recall_f1_overlap

    vol.reload()

    matches = glob.glob(f"{VOL}/guitarset/audio_mono-mic/{track_id}*.wav")
    if not matches:
        return [{"track": track_id, "error": "audio not found"}]
    audio_path = matches[0]
    jams_path = f"{VOL}/guitarset/annotation/{track_id}.jams"
    if not os.path.isfile(jams_path):
        return [{"track": track_id, "error": "annotation not found"}]

    reference = read_reference_notes(jams_path)
    ref_notes = [(o, f, p) for o, f, p, _ in reference]
    if not ref_notes:
        return [{"track": track_id, "error": "no reference notes"}]

    ref_intervals = np.array([[o, f] for o, f, _ in ref_notes])
    ref_hz = np.array([440.0 * 2 ** ((p - 69) / 12) for _, _, p in ref_notes])
    ref_proxy = proxy_metrics(ref_notes)

    rows = []
    for params_name in params_names:
        started = time.monotonic()
        _, _, notes = predict(audio_path, ICASSP_2022_MODEL_PATH, **PARAM_SETS[params_name])
        seconds = time.monotonic() - started

        est_notes = [(float(s), float(e), float(p)) for s, e, p, _a, *_ in notes]
        row = {
            "track": track_id,
            "player": track_player(track_id),
            "style": track_style(track_id),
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

        # Offsets ignored: how long a guitar note rings is a property of the room
        # and the player's fingers, and nothing downstream reads it yet.
        precision, recall, f1, _ = precision_recall_f1_overlap(
            ref_intervals,
            ref_hz,
            est_intervals,
            est_hz,
            onset_tolerance=ONSET_TOLERANCE,
            pitch_tolerance=PITCH_TOLERANCE_CENTS,
            offset_ratio=None,
        )
        # The same comparison ignoring pitch entirely, which separates "heard the
        # wrong note" from "heard nothing at the right moment".
        onset_p, onset_r, onset_f1, _ = precision_recall_f1_overlap(
            ref_intervals,
            ref_hz,
            est_intervals,
            est_hz,
            onset_tolerance=ONSET_TOLERANCE,
            pitch_tolerance=1e9,
            offset_ratio=None,
        )

        pairs = match_notes(
            ref_intervals,
            ref_hz,
            est_intervals,
            est_hz,
            onset_tolerance=ONSET_TOLERANCE,
            pitch_tolerance=PITCH_TOLERANCE_CENTS,
            offset_ratio=None,
        )
        errors = classify_errors(ref_notes, est_notes, pairs)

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
                "est_out_of_key_share": proxy_metrics(est_notes)["out_of_key_share"],
                "est_octave_pair_share": proxy_metrics(est_notes)["octave_pair_share"],
                "ref_out_of_key_share": ref_proxy["out_of_key_share"],
                "ref_octave_pair_share": ref_proxy["octave_pair_share"],
            }
        )
        rows.append(row)

    return rows


def summarise(rows: list[dict]) -> dict:
    """Average per setting, and check whether DAR-3's proxies predicted anything.

    The correlation at the end is the point. If octave-pair share tracks the real
    octave error rate then DAR-3's instinct was sound and the proxy is worth keeping
    for inputs with no ground truth, which is all of them in production. If it does
    not, we stop quoting it.
    """
    by_params: dict[str, list[dict]] = {}
    for row in rows:
        if "f1" in row:
            by_params.setdefault(row["params"], []).append(row)

    def mean(values: list[float]) -> float:
        return sum(values) / len(values) if values else 0.0

    def correlate(xs: list[float], ys: list[float]) -> float:
        if len(xs) < 3:
            return 0.0
        mx, my = mean(xs), mean(ys)
        num = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
        den = (
            sum((x - mx) ** 2 for x in xs) ** 0.5 * sum((y - my) ** 2 for y in ys) ** 0.5
        )
        return round(num / den, 3) if den else 0.0

    summary = {}
    for params_name, group in by_params.items():
        total_ref = sum(r["ref_notes"] for r in group) or 1
        total_est = sum(r["est_notes"] for r in group) or 1
        error_total = sum(
            r["octave_double"] + r["octave_substitute"] + r["wrong_pitch"] + r["spurious"]
            for r in group
        ) or 1

        summary[params_name] = {
            "tracks": len(group),
            "f1": round(mean([r["f1"] for r in group]), 4),
            "precision": round(mean([r["precision"] for r in group]), 4),
            "recall": round(mean([r["recall"] for r in group]), 4),
            "onset_f1": round(mean([r["onset_f1"] for r in group]), 4),
            "ref_notes": total_ref,
            "est_notes": total_est,
            "notes_kept_vs_reference": round(total_est / total_ref, 3),
            # Shares of all wrong notes, so the fix with the biggest payoff is
            # visible rather than inferred.
            "share_octave_double": round(
                sum(r["octave_double"] for r in group) / error_total, 3
            ),
            "share_octave_substitute": round(
                sum(r["octave_substitute"] for r in group) / error_total, 3
            ),
            "share_wrong_pitch": round(sum(r["wrong_pitch"] for r in group) / error_total, 3),
            "share_spurious": round(sum(r["spurious"] for r in group) / error_total, 3),
            # Missing notes as a share of what was actually played, which is the
            # number a learner would feel.
            "missed_outright_share": round(
                sum(r["missed_outright"] for r in group) / total_ref, 3
            ),
            "missed_to_octave_share": round(
                sum(r["missed_to_octave"] for r in group) / total_ref, 3
            ),
            "proxy_octave_pair_est": round(
                mean([r["est_octave_pair_share"] for r in group]), 4
            ),
            "proxy_octave_pair_ref": round(
                mean([r["ref_octave_pair_share"] for r in group]), 4
            ),
            "proxy_out_of_key_est": round(
                mean([r["est_out_of_key_share"] for r in group]), 4
            ),
            "proxy_out_of_key_ref": round(
                mean([r["ref_out_of_key_share"] for r in group]), 4
            ),
            "corr_octave_proxy_vs_f1": correlate(
                [r["est_octave_pair_share"] for r in group], [r["f1"] for r in group]
            ),
            "corr_octave_proxy_vs_real_octaves": correlate(
                [r["est_octave_pair_share"] for r in group],
                [
                    (r["octave_double"] + r["octave_substitute"]) / max(r["est_notes"], 1)
                    for r in group
                ],
            ),
            "corr_out_of_key_proxy_vs_f1": correlate(
                [r["est_out_of_key_share"] for r in group], [r["f1"] for r in group]
            ),
        }
    return summary


@app.local_entrypoint()
def main(limit: int = 60, style: str = "solo", params: str = "all") -> None:
    import os

    params_names = (
        list(PARAM_SETS) if params == "all" else [p.strip() for p in params.split(",")]
    )
    unknown = [p for p in params_names if p not in PARAM_SETS]
    if unknown:
        raise SystemExit(f"unknown settings: {unknown}. Known: {list(PARAM_SETS)}")

    track_ids = list_tracks.remote()
    chosen = choose_tracks(track_ids, style, limit)
    if not chosen:
        raise SystemExit(
            f"no {style} tracks found. Run `modal run spikes/dar28_benchmark.py::fetch` first."
        )

    players = sorted({track_player(t) for t in chosen})
    styles = sorted({track_style(t) for t in chosen})
    print(f"{len(chosen)} tracks, players {players}, styles {styles}")
    print(f"settings: {params_names}\n")

    started = time.monotonic()
    rows: list[dict] = []
    for result in score_track.starmap([(t, params_names) for t in chosen]):
        rows.extend(result)
    elapsed = time.monotonic() - started

    errors = [r for r in rows if "error" in r]
    for row in errors:
        print(f"  skipped {row['track']}: {row['error']}")

    summary = summarise(rows)
    header = (
        f"{'setting':10} {'F1':>7} {'prec':>7} {'rec':>7} {'onsetF1':>8} "
        f"{'kept':>6} {'missed':>7} {'oct.dbl':>8} {'wrong':>7}"
    )
    print(f"\n{header}")
    print("-" * len(header))
    for name in params_names:
        s = summary.get(name)
        if not s:
            continue
        print(
            f"{name:10} {s['f1']:7.3f} {s['precision']:7.3f} {s['recall']:7.3f} "
            f"{s['onset_f1']:8.3f} {s['notes_kept_vs_reference']:6.2f} "
            f"{s['missed_outright_share']:7.3f} {s['share_octave_double']:8.3f} "
            f"{s['share_wrong_pitch']:7.3f}"
        )

    print("\nproxy check, DAR-3's metrics against the truth")
    for name in params_names:
        s = summary.get(name)
        if not s:
            continue
        print(
            f"  {name:10} octave-pair est {s['proxy_octave_pair_est']:.3f} vs "
            f"ref {s['proxy_octave_pair_ref']:.3f} | "
            f"corr with real octaves {s['corr_octave_proxy_vs_real_octaves']:+.2f} | "
            f"corr with F1 {s['corr_octave_proxy_vs_f1']:+.2f}"
        )

    print(f"\n{len(rows) - len(errors)} scores in {elapsed:.0f}s")

    out = {
        "generated": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "style": style,
        "tracks": chosen,
        "settings": params_names,
        "onset_tolerance": ONSET_TOLERANCE,
        "pitch_tolerance_cents": PITCH_TOLERANCE_CENTS,
        "summary": summary,
        "rows": rows,
    }
    os.makedirs("spikes/dar28-results", exist_ok=True)
    local = f"spikes/dar28-results/guitarset_{style}_{len(chosen)}.json"
    with open(local, "w") as fh:
        json.dump(out, fh, indent=2)
    print(f"written to pipeline/{local}")


@app.function(image=benchmark_image, volumes={VOL: vol}, timeout=600)
def list_tracks() -> list[str]:
    """Every track GuitarSet has, taken from the annotation filenames."""
    import glob
    import os

    vol.reload()
    paths = glob.glob(f"{VOL}/guitarset/annotation/*.jams")
    return sorted(os.path.basename(p)[: -len(".jams")] for p in paths)
