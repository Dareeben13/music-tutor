"""Modal app: GPU pipeline functions plus the FastAPI web endpoint.

Deploy with `modal deploy musictutor/app.py`. Until the Modal account exists,
`modal run musictutor/app.py` from a machine with the token does the same job
ad hoc.
"""

import modal

app = modal.App("music-tutor")

# Image for GPU pipeline stages. Demucs pulls in torch; ffmpeg handles
# audio extraction from uploaded video.
gpu_image = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install("ffmpeg")
    .pip_install("demucs==4.0.1", "torch", "torchaudio")
)

# Lighter image for the web API. No torch here, it would slow cold starts.
api_image = modal.Image.debian_slim(python_version="3.12").pip_install(
    "fastapi>=0.115"
)


@app.function(gpu="T4", image=gpu_image, timeout=600)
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


@app.function(image=api_image)
@modal.fastapi_endpoint(method="POST", docs=True)
def demo_job() -> dict:
    """Trigger the hello-world GPU job and wait for its result.

    Real pipeline jobs will .spawn() and write status to the Supabase jobs
    table instead of blocking (DAR-12).
    """
    result = separate_stems_demo.remote()
    return {"status": "ok", "result": result}


@app.function(image=api_image)
@modal.fastapi_endpoint(method="GET")
def health() -> dict:
    return {"status": "ok", "app": "music-tutor"}
