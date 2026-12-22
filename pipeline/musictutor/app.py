"""Modal app: GPU pipeline functions plus the web API that fronts them.

`modal serve musictutor/app.py` gives a temporary URL that disappears on
Ctrl-C. `modal deploy musictutor/app.py` makes it permanent. Either way the
endpoints that do work want the caller's Supabase access token, which
musictutor.auth checks.

The endpoints themselves live in musictutor.api, as a plain FastAPI app, so
they can be tested without Modal. This module is the Modal half: the images,
the secrets, the functions that need a GPU, and the one call that mounts the
API.

An upload takes three steps, because the file itself never passes through here:

  1. POST /create_job    names the job and says where to put the file
  2. the browser uploads straight to Supabase storage, with its own session
  3. POST /start_job     checks the file arrived, then spawns extraction

Routing the video through Modal would mean paying for the bytes twice and
holding a request open for the length of an upload. The browser already has a
session that storage trusts, so it uploads on its own. What it does not get to
choose is the path, which is why step 1 exists.
"""

import logging
import subprocess
import tempfile
from pathlib import Path, PurePosixPath

import modal

from musictutor import media, separation, storage
from musictutor.supa import MediaTooLarge, Supabase, SupabaseError

logger = logging.getLogger(__name__)

app = modal.App("music-tutor")

# The web endpoints read SUPABASE_URL from this to find the project's JWKS, and
# SUPABASE_SERVICE_KEY to write job rows on a signed-in user's behalf. The same
# secret carries WEB_ORIGINS, which is the CORS allowlist in musictutor.api.
supabase_secret = modal.Secret.from_name("supabase")

# Every container imports this module, and this module imports musictutor.api,
# which imports all of these. So they belong in every image, even one that
# serves no endpoint. Next to torch they cost nothing.
#
# add_local_python_source then ships the rest of the package. Without it Modal
# uploads this file on its own and `import musictutor.api` fails on startup.
SHARED_PACKAGES = ("fastapi>=0.115", "pyjwt[crypto]>=2.9", "httpx>=0.27")

# Downloads the separator's weights during the image build rather than at
# runtime. `get_model` fetches about 300 MB from the torch hub the first time it
# is called; left to runtime that is paid on every cold start, by a learner
# watching a progress bar, and it is the largest part of the wait.
#
# A shell command rather than `.run_function`, because a build step has to come
# before `.add_local_python_source` and so cannot import this package. The model
# name is still read from musictutor.separation: that happens here, locally,
# while the image is being described.
CACHE_WEIGHTS = (
    "python -c \"from demucs.pretrained import get_model; "
    f"get_model('{separation.MODEL}')\""
)

# Image for GPU pipeline stages. Demucs pulls in torch.
#
# Demucs' weights are licensed for research use only, so this cannot ship in a
# paid product as it stands. Fine while we are a private prototype. See DAR-26
# and docs/decisions.md before building anything that assumes it stays.
#
# When DAR-9 adds Basic Pitch this has to drop to Python 3.11: Basic Pitch's own
# docs stop there, which is why the DAR-3 and DAR-28 spikes pinned it.
gpu_image = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install("ffmpeg")
    .pip_install("demucs==4.0.1", "torch", "torchaudio", *SHARED_PACKAGES)
    .run_commands(CACHE_WEIGHTS)
    # Last, and it has to be: Modal refuses an image with a build step after
    # add_local_*, because the alternative is rebuilding the whole image every
    # time a line of this package changes.
    .add_local_python_source("musictutor")
)

# Audio extraction needs ffmpeg and nothing else. Kept apart from gpu_image so
# that pulling audio out of a video does not wait on a torch-sized cold start,
# and apart from api_image so the endpoints do not carry ffmpeg.
media_image = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install("ffmpeg")
    .pip_install(*SHARED_PACKAGES)
    .add_local_python_source("musictutor")
)

# Lighter image for the web API. No torch here, it would slow cold starts.
api_image = (
    modal.Image.debian_slim(python_version="3.12")
    .pip_install(*SHARED_PACKAGES)
    .add_local_python_source("musictutor")
)


@app.function(image=api_image, secrets=[supabase_secret])
@modal.asgi_app()
def api():
    """The whole web API under one hostname.

    Built here rather than at import time because `extract_audio.spawn` only
    means anything inside a running app.
    """
    from musictutor.api import build_api

    return build_api(start_extraction=extract_audio.spawn)


@app.function(image=media_image, secrets=[supabase_secret], timeout=900, max_containers=4)
def extract_audio(job_id: str) -> dict:
    """Pull the audio out of one job's upload and store it as wav.

    Runs detached, so it has no caller to raise at. Anything that goes wrong
    becomes a failed job with a reason the uploader can read, and the detail
    goes to the logs.
    """
    supabase = Supabase.from_env()
    try:
        job = supabase.get_job(job_id)
        if job is None:
            logger.error("extract_audio called for job %s, which does not exist", job_id)
            return {"job_id": job_id, "status": "missing"}

        source = job.get("source_path") or ""
        user_id = job.get("user_id") or ""
        if not storage.owned_by(source, user_id):
            # The row says its file lives in someone else's folder. Refuse
            # rather than fetch: this is the last place that check can happen.
            logger.error("job %s points at %r, which is not the owner's", job_id, source)
            supabase.fail_job(job_id, "This upload could not be read.")
            return {"job_id": job_id, "status": "failed"}

        try:
            probe, audio_bytes = _extract(supabase, job_id, source, user_id)
        except (media.UnreadableMedia, media.WrongLength, MediaTooLarge) as exc:
            # These three are the uploader's business: wrong kind of file, wrong
            # length, too big. The message is written to be read by them.
            supabase.fail_job(job_id, str(exc))
            return {"job_id": job_id, "status": "failed", "reason": str(exc)}
        except (subprocess.SubprocessError, SupabaseError, OSError):
            logger.exception("extracting audio for job %s failed", job_id)
            supabase.fail_job(job_id, "Something went wrong reading this upload.")
            return {"job_id": job_id, "status": "failed"}

        duration = round(probe.duration_seconds, 2)

        # Written before the handoff, not after. `extracted` means "has audio,
        # waiting for a GPU", so a spawn that never happens leaves a job in a
        # state that says what is true and can be picked up again. Spawning
        # first would let separation set `separating` and this line overwrite it
        # with the status before.
        supabase.update_job(
            job_id,
            status="extracted",
            audio_path=storage.audio_path(user_id, job_id),
            duration_sec=duration,
        )
        separate_stems.spawn(job_id)
        return {
            "job_id": job_id,
            "status": "extracted",
            "duration_sec": duration,
            "audio_bytes": audio_bytes,
        }
    finally:
        supabase.close()


def _extract(
    supabase: Supabase, job_id: str, source: str, user_id: str
) -> tuple[media.Probe, int]:
    """Download, probe, convert, upload. Returns the probe and the wav's size.

    In its own function so the temporary directory is gone before anything is
    written to the job row, whichever way this ends.
    """
    with tempfile.TemporaryDirectory() as workspace:
        root = Path(workspace)
        local_source = root / f"source{PurePosixPath(source).suffix}"
        local_audio = root / "audio.wav"

        supabase.download(source, local_source)

        probe = media.parse_probe(_run(media.probe_command(str(local_source))))
        media.check_probe(probe)

        _run(media.extract_audio_command(str(local_source), str(local_audio)))
        if not local_audio.exists() or local_audio.stat().st_size == 0:
            raise media.UnreadableMedia("no audio came out of this file")

        supabase.upload(storage.audio_path(user_id, job_id), local_audio, "audio/wav")
        return probe, local_audio.stat().st_size


def _run(command: list[str]) -> str:
    """Run one ffmpeg or ffprobe command and return its stdout.

    `check=False` because the return code is handled here: a non-zero exit
    carries ffmpeg's own explanation on stderr, which belongs in the logs and
    not in an error message the uploader reads.
    """
    completed = subprocess.run(command, capture_output=True, text=True, check=False)
    if completed.returncode != 0:
        logger.error("%s exited %s: %s", command[0], completed.returncode, completed.stderr[:500])
        raise subprocess.CalledProcessError(completed.returncode, command, completed.stderr)
    return completed.stdout


# max_containers caps the blast radius: a signed-in user who hammers the
# endpoint queues work instead of starting an unbounded row of GPUs.
#
# 1800s is far more than the work needs. Separation measured between 0.05 and
# 0.11 of real time on a T4 in the DAR-3 spike, so a two-minute clip is under
# ten seconds of GPU. The timeout covers the download and the six uploads around
# it, which are the slow part and the part that depends on somebody else.
@app.function(
    gpu="T4",
    image=gpu_image,
    secrets=[supabase_secret],
    timeout=1800,
    max_containers=2,
)
def separate_stems(job_id: str) -> dict:
    """Split one job's audio into its parts and offer them for picking.

    Detached, like extraction, so failures become a failed job rather than an
    exception with nowhere to go.
    """
    supabase = Supabase.from_env()
    try:
        job = supabase.get_job(job_id)
        if job is None:
            logger.error("separate_stems called for job %s, which does not exist", job_id)
            return {"job_id": job_id, "status": "missing"}

        # Only a job that has its audio and has not been separated yet. Two
        # containers running the same job would both write the same objects and
        # the second would overwrite the first's row for no gain.
        if job.get("status") != "extracted":
            logger.warning(
                "separate_stems skipped job %s, which is %s", job_id, job.get("status")
            )
            return {"job_id": job_id, "status": "skipped"}

        audio = job.get("audio_path") or ""
        user_id = job.get("user_id") or ""
        if not storage.owned_by(audio, user_id):
            logger.error("job %s points at %r, which is not the owner's", job_id, audio)
            supabase.fail_job(job_id, "This upload could not be read.")
            return {"job_id": job_id, "status": "failed"}

        supabase.update_job(job_id, status="separating")

        try:
            stems = _separate(supabase, job_id, audio, user_id)
        except Exception:
            # Broader than extract_audio's, and on purpose. That stage calls
            # ffmpeg through musictutor.media, which raises a known set. This one
            # calls into torch and a downloaded model, which can raise anything
            # from running out of GPU memory to a tensor shape nobody expected.
            # Nothing here has a caller to hand it to, so an exception that got
            # past this would leave the job reading `separating` for good.
            logger.exception("separating job %s failed", job_id)
            supabase.fail_job(job_id, "Something went wrong splitting this clip.")
            return {"job_id": job_id, "status": "failed"}

        if not stems:
            # Every source came back under the silence floor, which means the
            # extracted audio had nothing in it. The uploader can act on that.
            supabase.fail_job(job_id, "There is no sound in this clip to split up.")
            return {"job_id": job_id, "status": "failed", "reason": "silent"}

        supabase.update_job(job_id, status="awaiting_pick", stem_paths=stems)
        return {
            "job_id": job_id,
            "status": "awaiting_pick",
            "model": separation.MODEL,
            "stems": {name: stem["rms_db"] for name, stem in stems.items()},
        }
    finally:
        supabase.close()


def _separate(supabase: Supabase, job_id: str, audio: str, user_id: str) -> dict[str, dict]:
    """Download the audio, run the model, upload the parts worth keeping.

    In its own function so the temporary directory and the stem tensors are gone
    before the job row is written, whichever way this ends.
    """
    import torch
    from demucs.apply import apply_model
    from demucs.audio import AudioFile
    from demucs.pretrained import get_model

    with tempfile.TemporaryDirectory() as workspace:
        root = Path(workspace)
        local_audio = root / "audio.wav"
        supabase.download(audio, local_audio)

        model = get_model(separation.MODEL)
        device = "cuda" if torch.cuda.is_available() else "cpu"
        model.to(device)
        model.eval()

        wav = AudioFile(str(local_audio)).read(
            streams=0, samplerate=model.samplerate, channels=model.audio_channels
        )

        # Demucs wants its input centred and scaled, and the parts scaled back
        # afterwards. Skipping this does not fail, it quietly separates worse.
        reference = wav.mean(0)
        mean, std = reference.mean(), reference.std()
        if float(std) == 0:
            return {}
        wav = (wav - mean) / std

        with torch.no_grad():
            # split=True runs the clip in overlapping windows rather than whole,
            # which is what keeps a long upload inside the GPU's memory.
            parts = apply_model(
                model, wav[None], device=device, split=True, overlap=0.25, progress=False
            )[0]
        parts = parts * std + mean

        # Mean power across channels rather than a mono mixdown: summing the
        # channels of a wide stereo part can cancel it out, and a part that
        # measured as silence because of its own stereo image would be dropped.
        loudness, bars = {}, {}
        for name, part in zip(model.sources, parts, strict=True):
            power = part.pow(2).mean(0).cpu()
            loudness[name] = float(power.mean().sqrt())
            bars[name] = _bars(power, separation.WAVE_BARS)

        stems = separation.summarise(
            user_id=user_id, job_id=job_id, rms=loudness, bars=bars
        )

        # Written out one at a time, and only the ones that survived the silence
        # floor. Six wavs of a long clip is a lot of bytes to hold and a lot to
        # pay to store, and four of them are usually nothing.
        for name, stem in stems.items():
            local_stem = root / f"{name}.wav"
            part = parts[model.sources.index(name)].cpu()
            separation.write_wav(
                local_stem,
                _pcm16(part),
                # (channels, samples), which is how the model hands a part back.
                channels=part.shape[0],
                samplerate=model.samplerate,
            )
            supabase.upload(stem["path"], local_stem, "audio/wav")
            local_stem.unlink()

        return stems


def _pcm16(part) -> bytes:
    """One stem as interleaved 16-bit PCM, the way `separation.write_wav` wants it.

    The rescaling is demucs' own. A separated part can peak louder than the mix
    it came out of, and dividing it down rather than clipping it keeps the
    distortion out of the loudest moment of the playing, which on a solo is the
    moment the learner came for.
    """
    peak = float(part.abs().max())
    part = part / max(1.01 * peak, 1.0)
    # Rounded before the cast because numpy truncates toward zero, which is a
    # half-bit of noise on every sample rather than anything audible, but free
    # to avoid. The clamp is for the one sample that can sit exactly at the top.
    samples = (part * 32767).round().clamp(-32768, 32767)
    # Transposed to (samples, channels): the model gives one whole channel at a
    # time, and a wav file wants the channels interleaved frame by frame.
    return samples.t().contiguous().numpy().astype("<i2").tobytes()


def _bars(power, count: int) -> list[float]:
    """RMS per bar, for the waveform the picker draws.

    `power` is per-sample mean power across channels. Reshaping and taking the
    mean of each row is the same as a loop over windows, done once on the device
    rather than a million times in Python.
    """
    size = power.shape[-1] // count
    if size == 0:
        return []
    windows = power[: size * count].reshape(count, size)
    return windows.mean(dim=1).sqrt().tolist()
