"""The web API the browser talks to: one FastAPI app, one URL.

Kept apart from `musictutor.app` so it can be exercised with FastAPI's own
TestClient, without Modal and without a GPU. The two things here that only
Modal can do, starting a detached function, arrive as arguments.

Why one app rather than a handful of `@modal.fastapi_endpoint` functions: Modal
gives each of those its own hostname, `workspace--app-function.modal.run`, so
the browser would need a URL per endpoint and `modal serve` would hand out a
fresh set of them every run. One ASGI app means one `PUBLIC_API_BASE_URL` with
paths under it, which is what web/.env.local has room for, and it means CORS is
configured once instead of per endpoint.

CORS matters more than it looks. The browser calls this from another origin on
every request, so without the headers below every call dies at the preflight,
before any of the auth in `musictutor.auth` is reached.
"""

from __future__ import annotations

import logging
import os
import uuid
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import PurePosixPath
from typing import Any

from fastapi import FastAPI, HTTPException, status
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from musictutor import media, recovery, storage
from musictutor.auth import CurrentUser
from musictutor.supa import MAX_DOWNLOAD_BYTES, Supabase

logger = logging.getLogger(__name__)

# Where the web app is served from. The dev server's two spellings of localhost
# are here because a browser treats them as different origins, and people type
# both. Production origins come from WEB_ORIGINS on the Modal secret.
DEFAULT_ORIGINS = ("http://localhost:3000", "http://127.0.0.1:3000")


def allowed_origins() -> list[str]:
    """Origins the browser may call this API from.

    A wildcard would work, because these endpoints authenticate with a bearer
    header and not a cookie, so there is no ambient authority for another site
    to borrow. It is still not what ships: naming the origins means a page
    somebody else put up cannot quietly drive a learner's account from their
    browser, and the cost of keeping the list is one environment variable.
    """
    configured = os.environ.get("WEB_ORIGINS", "")
    origins = [o.strip() for o in configured.split(",") if o.strip()]
    return origins or list(DEFAULT_ORIGINS)


class CreateJobRequest(BaseModel):
    """What the browser knows before it uploads: the file's name and size."""

    filename: str = Field(min_length=1, max_length=255)
    # Advisory, and treated as such. It decides whether to refuse a job before
    # anyone waits out the upload, which is the whole reason it is sent. What it
    # cannot do is prove the file's size, so `extract_audio` still measures the
    # bytes it actually downloads.
    size_bytes: int = Field(ge=1, le=MAX_DOWNLOAD_BYTES)


class StartJobRequest(BaseModel):
    job_id: str = Field(min_length=1, max_length=64)


class RetryJobRequest(BaseModel):
    job_id: str = Field(min_length=1, max_length=64)
    # Optional, and checked rather than obeyed. The browser says which stage it
    # thinks stopped; if the row disagrees, the row wins and the request is
    # refused, because a screen acting on a poll from a minute ago is exactly
    # the thing that would re-run a stage that has since finished.
    stage: str | None = Field(default=None, max_length=32)


class PickStemRequest(BaseModel):
    job_id: str = Field(min_length=1, max_length=64)
    # Checked against the stems this job produced, not against a list of names,
    # so the length here is a bound on nonsense rather than a validation.
    stem: str = Field(min_length=1, max_length=64)


def silent_seconds(job: dict, now: datetime | None = None) -> float:
    """How long since anything wrote to this row.

    A row whose `updated_at` cannot be read counts as silent forever. That is
    the safe way round: the worst a wrong "stalled" does is spend one container
    re-running a stage that writes the same bytes to the same place, where a
    wrong "still working" leaves a job nobody can ever restart, which is the
    whole complaint this endpoint exists to answer.
    """
    stamp = job.get("updated_at")
    try:
        written = datetime.fromisoformat(str(stamp))
    except (TypeError, ValueError):
        logger.warning("job %s has an unreadable updated_at: %r", job.get("id"), stamp)
        return float("inf")
    if written.tzinfo is None:
        written = written.replace(tzinfo=UTC)
    return ((now or datetime.now(UTC)) - written).total_seconds()


def build_api(
    *,
    start_extraction: Callable[[str], Any],
    start_separation: Callable[[str], Any],
    start_transcription: Callable[[str], Any],
    start_arrangement: Callable[[str], Any],
    supabase: Callable[[], Supabase] = Supabase.from_env,
) -> FastAPI:
    """The API, with the Modal-only pieces passed in.

    Each `start_` argument starts a stage and returns without waiting. In the
    Modal app they are the functions' `.spawn`; in a test they are whatever the
    test wants to watch being called.

    In the ordinary run of things the API starts two of the four: extraction
    after an upload and transcription after a pick. The other two start
    themselves, each spawned by the stage before it. They are here because
    `/retry_job` can start any stage, being the one endpoint that exists for
    when the ordinary run of things did not happen.
    """
    api = FastAPI(title="Music Tutor API", docs_url="/docs")
    api.add_middleware(
        CORSMiddleware,
        allow_origins=allowed_origins(),
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["authorization", "content-type"],
        # No cookies anywhere in this design, so the browser must not be told
        # to send any. The access token travels in the Authorization header.
        allow_credentials=False,
        max_age=600,
    )

    @api.get("/health")
    def health() -> dict:
        """Open on purpose: a fixed string, no work, nothing about the project."""
        return {"status": "ok", "app": "music-tutor"}

    @api.post("/create_job")
    def create_job(body: CreateJobRequest, user: CurrentUser) -> dict:
        """Open a job and hand back the one URL its upload may go to.

        The id is minted here rather than by the table default, so the row and
        the storage path agree from the first write. The caller contributes a
        file extension and nothing else.

        The URL is signed, which is what keeps a long upload from dying of old
        age halfway: see `Supabase.signed_upload_url`. It also means the
        browser is never told the bucket or the path, so there is nothing for
        it to get wrong and no second place the layout of the bucket is
        written down.
        """
        try:
            suffix = storage.suffix_for(body.filename)
        except storage.UnsupportedMedia as exc:
            raise HTTPException(
                status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, detail=str(exc)
            ) from exc

        job_id = str(uuid.uuid4())
        path = storage.source_path(user.id, job_id, suffix)

        client = supabase()
        try:
            client.create_job(
                job_id=job_id,
                user_id=user.id,
                # Shown on the Library card. Trimmed to the name itself, because
                # a browser is free to send a whole path and nobody wants to
                # read one.
                title=PurePosixPath(body.filename.strip()).name[:200],
                source_path=path,
                size_bytes=body.size_bytes,
            )
            # Row first. A signing failure then leaves a job nobody uploaded
            # to, which reads as abandoned and is true. Signing first and
            # failing the insert would leave a live URL pointing at a path with
            # no row behind it, and an upload that landed there would belong to
            # nothing.
            upload_url = client.signed_upload_url(path)
        finally:
            client.close()

        return {
            "job_id": job_id,
            "upload_url": upload_url,
            "min_seconds": media.MIN_SECONDS,
            "max_seconds": media.MAX_SECONDS,
        }

    @api.post("/start_job")
    def start_job(body: StartJobRequest, user: CurrentUser) -> dict:
        """Confirm the upload landed, then start pulling audio out of it."""
        if not storage.is_id(body.job_id):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="No such job."
            )

        client = supabase()
        try:
            job = client.get_job(body.job_id)

            # One answer for "no such job" and for "not yours". A different
            # answer for the second would turn this endpoint into a way of
            # asking which job ids exist.
            if job is None or job.get("user_id") != user.id:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND, detail="No such job."
                )

            if job.get("status") != "uploaded":
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"This job is already {job.get('status')}.",
                )

            source = job.get("source_path") or ""
            if not storage.owned_by(source, user.id):
                logger.error(
                    "job %s points at %r, which is not the owner's", body.job_id, source
                )
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="This job is not startable.",
                )

            if not client.exists(source):
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="The upload has not arrived yet.",
                )

            # Detached: the caller gets an answer now and watches the job row
            # for the rest. A request that blocked for the length of a GPU stage
            # is one a phone on a train would drop halfway through.
            start_extraction(body.job_id)
            client.update_job(body.job_id, status="extracting")
        finally:
            client.close()

        return {"job_id": body.job_id, "status": "extracting"}

    @api.post("/pick_stem")
    def pick_stem(body: PickStemRequest, user: CurrentUser) -> dict:
        """Record the part the learner wants to learn, and start reading it.

        The browser used to write `picked_stem` itself, which is why migration
        0007 granted it that one column. It does not any more: writing the
        choice and acting on it are the same decision, and splitting them left
        a row saying a part had been picked with nothing on its way to read it.
        """
        if not storage.is_id(body.job_id):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="No such job."
            )

        client = supabase()
        try:
            job = client.get_job(body.job_id)
            if job is None or job.get("user_id") != user.id:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND, detail="No such job."
                )

            # A second pick is refused rather than honoured. Transcription of
            # the first one is already running or done, and the honest answer
            # to "learn this part instead" is a new job, not a row quietly
            # changing its mind underneath a lesson being built from it.
            if job.get("status") != "awaiting_pick":
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"This job is {job.get('status')}, so there is nothing to pick.",
                )

            stems = job.get("stem_paths") or {}
            if body.stem not in stems:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="This clip has no such part.",
                )

            # Written before the spawn, and both in one update. The screen stops
            # asking for a pick as soon as this returns, rather than whenever a
            # container gets around to starting, which on a cold image is most
            # of a minute.
            client.update_job(body.job_id, picked_stem=body.stem, status="transcribing")
            start_transcription(body.job_id)
        finally:
            client.close()

        return {"job_id": body.job_id, "status": "transcribing", "picked_stem": body.stem}

    starters = {
        "extract": start_extraction,
        "separate": start_separation,
        "transcribe": start_transcription,
        "arrange": start_arrangement,
    }
    # Checked here, at startup, rather than discovered by the one learner whose
    # job needs the stage somebody forgot to wire up. `/retry_job` reads both of
    # these by the same key, so a stage the recovery rules know about and this
    # does not would be a 500 on the one request that exists to rescue a job.
    assert starters.keys() == recovery.CLAIM_STATUS.keys(), (
        "every stage recovery can name needs a way to start it"
    )

    @api.post("/retry_job")
    def retry_job(body: RetryJobRequest, user: CurrentUser) -> dict:
        """Run a job's next stage again, whether it failed or just stopped.

        Two different jobs end up here. One wrote `failed` and a reason on its
        way down. The other is still claiming to be working, because its
        container was killed before any handler could run and the row has been
        saying `separating` ever since. The second is the reason this exists:
        the first at least tells a learner what happened.

        Which stage runs is read off the row's outputs, never off the status or
        off what the browser asked for. A status is what some container last
        managed to write; the outputs are what actually happened.
        """
        if not storage.is_id(body.job_id):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="No such job."
            )

        client = supabase()
        try:
            job = client.get_job(body.job_id)
            if job is None or job.get("user_id") != user.id:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND, detail="No such job."
                )

            current = job.get("status") or ""
            if current != "failed":
                # Not failed, so it is either working or waiting. Working is
                # refused until the stage has been silent long enough to be
                # presumed dead, because two containers on one stage is money
                # spent twice for the same bytes.
                stalled = recovery.stalled_for(
                    job, silent_seconds=silent_seconds(job)
                )
                if stalled is None:
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail=f"This job is {current}. Give it a moment.",
                    )
                logger.warning(
                    "job %s has been %s with nothing writing to it; restarting %s",
                    body.job_id,
                    current,
                    stalled,
                )

            stage = recovery.next_stage(job)
            if stage is None:
                # Two jobs have no stage to run and they want different answers.
                # One is waiting on a person to choose a part, which is a thing
                # the learner can act on; the other has been all the way
                # through, which they can act on by opening it.
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=(
                        "This clip is split and waiting for you to pick a part."
                        if not job.get("picked_stem")
                        else "This clip has already been through every step."
                    ),
                )
            if body.stage is not None and body.stage != stage:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"This job needs {stage} run again, not {body.stage}.",
                )

            source = recovery.input_path(job, stage)
            if not storage.owned_by(source, user.id):
                logger.error(
                    "job %s would re-run %s against %r, which is not the owner's",
                    body.job_id,
                    stage,
                    source,
                )
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="This job cannot be run again.",
                )
            if not client.exists(source):
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="The file this step reads is no longer there.",
                )

            # The status goes back to whatever the stage claims a job from, and
            # the old reason goes with it. Leaving `error` behind would put a
            # message from the last attempt on a screen watching this one.
            client.update_job(
                body.job_id, status=recovery.CLAIM_STATUS[stage], error=None
            )
            starters[stage](body.job_id)
        finally:
            client.close()

        return {
            "job_id": body.job_id,
            "status": recovery.CLAIM_STATUS[stage],
            "stage": stage,
        }

    return api
