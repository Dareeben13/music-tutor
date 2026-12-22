"""Modal app: GPU pipeline functions plus the FastAPI web endpoints.

`modal serve musictutor/app.py` gives temporary endpoints that disappear on
Ctrl-C. `modal deploy musictutor/app.py` makes them permanent. Either way the
endpoints that do work want the caller's Supabase access token, which
musictutor.auth checks.

An upload takes three steps, because the file itself never passes through here:

  1. POST create_job    names the job and says where to put the file
  2. the browser uploads straight to Supabase storage, with its own session
  3. POST start_job     checks the file arrived, then spawns extraction

Routing the video through Modal would mean paying for the bytes twice and
holding a request open for the length of an upload. The browser already has a
session that storage trusts, so it uploads on its own. What it does not get to
choose is the path, which is why step 1 exists.
"""

import logging
import subprocess
import tempfile
import uuid
from pathlib import Path, PurePosixPath

import modal
from fastapi import HTTPException, status
from pydantic import BaseModel, Field

from musictutor import media, storage
from musictutor.auth import CurrentUser
from musictutor.supa import MediaTooLarge, Supabase, SupabaseError

logger = logging.getLogger(__name__)

app = modal.App("music-tutor")

# The web endpoints read SUPABASE_URL from this to find the project's JWKS, and
# SUPABASE_SERVICE_KEY to write job rows on a signed-in user's behalf.
supabase_secret = modal.Secret.from_name("supabase")

# Every container imports this module, and this module imports musictutor.auth,
# which imports both of these. So they belong in every image, even one that
# serves no endpoint. Next to torch they cost nothing.
#
# add_local_python_source then ships the rest of the package. Without it Modal
# uploads this file on its own and `import musictutor.auth` fails on startup.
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


class CreateJobRequest(BaseModel):
    """What the browser knows before it uploads: the name of the file."""

    filename: str = Field(min_length=1, max_length=255)


class StartJobRequest(BaseModel):
    job_id: str = Field(min_length=1, max_length=64)


@app.function(image=api_image, secrets=[supabase_secret])
@modal.fastapi_endpoint(method="POST", docs=True)
def create_job(body: CreateJobRequest, user: CurrentUser) -> dict:
    """Open a job and hand back the one path its upload may go to.

    The id is minted here rather than by the table default, so the row and the
    storage path agree from the first write. The caller contributes a file
    extension and nothing else.
    """
    try:
        suffix = storage.suffix_for(body.filename)
    except storage.UnsupportedMedia as exc:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, detail=str(exc)
        ) from exc

    job_id = str(uuid.uuid4())
    path = storage.source_path(user.id, job_id, suffix)

    supabase = Supabase.from_env()
    try:
        supabase.create_job(
            job_id=job_id,
            user_id=user.id,
            # Shown on the Library card. Trimmed to the name itself, because a
            # browser is free to send a whole path and nobody wants to read one.
            title=PurePosixPath(body.filename.strip()).name[:200],
            source_path=path,
        )
    finally:
        supabase.close()

    return {
        "job_id": job_id,
        "bucket": storage.BUCKET,
        "path": path,
        "max_seconds": media.MAX_SECONDS,
    }


@app.function(image=api_image, secrets=[supabase_secret])
@modal.fastapi_endpoint(method="POST", docs=True)
def start_job(body: StartJobRequest, user: CurrentUser) -> dict:
    """Confirm the upload landed, then start pulling audio out of it."""
    if not storage.is_id(body.job_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No such job.")

    supabase = Supabase.from_env()
    try:
        job = supabase.get_job(body.job_id)

        # One answer for "no such job" and for "not yours". A different answer
        # for the second would turn this endpoint into a way of asking which
        # job ids exist.
        if job is None or job.get("user_id") != user.id:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No such job.")

        if job.get("status") != "uploaded":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"This job is already {job.get('status')}.",
            )

        source = job.get("source_path") or ""
        if not storage.owned_by(source, user.id):
            logger.error("job %s points at %r, which is not the owner's", body.job_id, source)
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT, detail="This job is not startable."
            )

        if not supabase.exists(source):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="The upload has not arrived yet.",
            )

        # spawn, not remote: the caller gets an answer now and watches the job
        # row for the rest. A request that blocked for the length of a GPU stage
        # is one a phone on a train would drop halfway through.
        extract_audio.spawn(body.job_id)
        supabase.update_job(body.job_id, status="extracting")
    finally:
        supabase.close()

    return {"job_id": body.job_id, "status": "extracting"}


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


@app.function(image=api_image, secrets=[supabase_secret])
@modal.fastapi_endpoint(method="POST", docs=True)
def demo_job(user: CurrentUser) -> dict:
    """Trigger the hello-world GPU job and wait for its result.

    Signed-in callers only, because this starts a GPU.
    """
    result = separate_stems_demo.remote()
    return {"status": "ok", "user_id": user.id, "result": result}


@app.function(image=api_image)
@modal.fastapi_endpoint(method="GET")
def health() -> dict:
    """Open on purpose: a fixed string, no work, nothing about the project."""
    return {"status": "ok", "app": "music-tutor"}
