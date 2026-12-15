"""Modal app: GPU pipeline functions plus the FastAPI web endpoints.

`modal serve musictutor/app.py` gives temporary endpoints that disappear on
Ctrl-C. `modal deploy musictutor/app.py` makes them permanent. Either way the
endpoints that do work want the caller's Supabase access token, which
musictutor.auth checks.
"""

import modal

from musictutor.auth import CurrentUser

app = modal.App("music-tutor")

# The web endpoints read SUPABASE_URL from this to find the project's JWKS.
supabase_secret = modal.Secret.from_name("supabase")

# Every container imports this module, and this module imports musictutor.auth,
# which imports both of these. So they belong in every image, even one that
# serves no endpoint. Next to torch they cost nothing.
#
# add_local_python_source then ships the rest of the package. Without it Modal
# uploads this file on its own and `import musictutor.auth` fails on startup.
SHARED_PACKAGES = ("fastapi>=0.115", "pyjwt[crypto]>=2.9")

# Image for GPU pipeline stages. Demucs pulls in torch; ffmpeg handles
# audio extraction from uploaded video.
#
# Demucs' weights are licensed for research use only, so this cannot ship in a
# paid product as it stands. Fine while we are a private prototype. See DAR-26
# and docs/decisions.md before building anything that assumes it stays.
gpu_image = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install("ffmpeg")
    .pip_install("demucs==4.0.1", "torch", "torchaudio", *SHARED_PACKAGES)
    .add_local_python_source("musictutor")
)

# Lighter image for the web API. No torch here, it would slow cold starts.
api_image = (
    modal.Image.debian_slim(python_version="3.12")
    .pip_install(*SHARED_PACKAGES)
    .add_local_python_source("musictutor")
)


# max_containers caps the blast radius: a signed-in user who hammers the
# endpoint queues work instead of starting an unbounded row of GPUs.
@app.function(gpu="T4", image=gpu_image, timeout=600, max_containers=2)
def separate_stems_demo() -> dict:
    """Hello-world GPU job: load Demucs and report where it landed.

    DAR-7 replaces this with real separation on an uploaded clip's audio.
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

    Signed-in callers only, because this starts a GPU. Real pipeline jobs will
    .spawn() and write status to the Supabase jobs table instead of blocking,
    and will scope every row to `user.id` rather than to anything the request
    body claims (DAR-12).
    """
    result = separate_stems_demo.remote()
    return {"status": "ok", "user_id": user.id, "result": result}


@app.function(image=api_image)
@modal.fastapi_endpoint(method="GET")
def health() -> dict:
    """Open on purpose: a fixed string, no work, nothing about the project."""
    return {"status": "ok", "app": "music-tutor"}
