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

from musictutor import media, storage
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

    Built here rather than at import time because `extract_audio.spawn` and
    `separate_stems_demo.remote` only mean anything inside a running app.
    """
    from musictutor.api import build_api

    return build_api(
        start_extraction=extract_audio.spawn,
        run_demo=separate_stems_demo.remote,
    )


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
        supabase.update_job(
            job_id,
            status="extracted",
            audio_path=storage.audio_path(user_id, job_id),
            duration_sec=duration,
        )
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
@app.function(gpu="T4", image=gpu_image, timeout=600, max_containers=2)
def separate_stems_demo() -> dict:
    """Hello-world GPU job: load Demucs and report where it landed.

    DAR-7 replaces this with real separation of a job's extracted audio.
    """
    import torch
    from demucs.pretrained import get_model

    model = get_model("htdemucs")
    device = "cuda" if torch.cuda.is_available() else "cpu"
    return {
        "model": "htdemucs",
        "sources": list(model.sources),
        "device": device,
        "cuda_device_name": torch.cuda.get_device_name(0) if device == "cuda" else None,
    }
