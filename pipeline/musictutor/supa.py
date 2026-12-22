"""Talking to Supabase from the pipeline, with the service key.

Two APIs, one client. PostgREST for the `jobs` table, the storage API for the
files a job owns. Both take the same credentials.

The service key bypasses row-level security, which is the point: the pipeline
has to write rows on a user's behalf while they are not holding the connection.
It also means nothing here may take a user id from a request. Callers pass the
id that `musictutor.auth` read out of a verified token, and the endpoints check
ownership before touching a row.

Deliberately not the `supabase` SDK. Two REST calls are not worth the install,
and a plain httpx client is something tests can stand in for.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx

from musictutor.storage import BUCKET

# The same 500 MB the upload screen turns files away at, in
# web/src/lib/upload/validateClip.ts. These two have to agree: a browser that
# accepts a file this side later refuses means somebody waits out a whole
# upload to be told no, which is the worst place to find out. Five minutes of
# 1080p phone video is most of this.
#
# A cap belongs here as well as in the bucket settings, because this is the
# side that pays for the bytes: a container streaming something enormous burns
# time nobody authorised.
MAX_DOWNLOAD_BYTES = 500 * 1024 * 1024

DEFAULT_TIMEOUT = httpx.Timeout(30.0, read=300.0)


class SupabaseError(Exception):
    """Supabase refused a call."""

    def __init__(self, action: str, status_code: int, detail: str) -> None:
        super().__init__(f"{action} failed with {status_code}: {detail}")
        self.action = action
        self.status_code = status_code


class MediaTooLarge(Exception):
    """The stored upload is bigger than the pipeline will pull down."""


@dataclass(frozen=True)
class Credentials:
    """Where the project is and what gets us in."""

    url: str
    service_key: str

    @classmethod
    def from_env(cls) -> Credentials:
        """Read the `supabase` Modal secret.

        A missing value is a deploy-time mistake rather than a bad request, so
        it raises rather than turning into an HTTP error the caller could read.
        """
        url = os.environ.get("SUPABASE_URL")
        key = os.environ.get("SUPABASE_SERVICE_KEY")
        if not url or not key:
            raise RuntimeError(
                "SUPABASE_URL and SUPABASE_SERVICE_KEY are unset. "
                "Attach the `supabase` Modal secret."
            )
        return cls(url=url.rstrip("/"), service_key=key)

    @property
    def rest_url(self) -> str:
        return f"{self.url}/rest/v1"

    @property
    def storage_url(self) -> str:
        return f"{self.url}/storage/v1"

    def headers(self) -> dict[str, str]:
        """Both headers carry the key: PostgREST wants `apikey`, the gateway
        wants the bearer token, and the storage API checks the bearer."""
        return {
            "apikey": self.service_key,
            "Authorization": f"Bearer {self.service_key}",
        }


def object_url(credentials: Credentials, path: str) -> str:
    """The storage address of one object in the media bucket."""
    return f"{credentials.storage_url}/object/{BUCKET}/{path}"


class Supabase:
    """The pipeline's view of the project.

    Pass a client in to test without a network. Everything raises
    `SupabaseError` rather than returning a status, because every caller here
    treats a refusal as a failed job rather than something to branch on.
    """

    def __init__(self, credentials: Credentials, client: httpx.Client | None = None) -> None:
        self.credentials = credentials
        self._client = client or httpx.Client(timeout=DEFAULT_TIMEOUT)

    @classmethod
    def from_env(cls, client: httpx.Client | None = None) -> Supabase:
        return cls(Credentials.from_env(), client=client)

    def close(self) -> None:
        self._client.close()

    # Jobs ---------------------------------------------------------------

    def create_job(
        self,
        *,
        job_id: str,
        user_id: str,
        title: str,
        source_path: str,
        size_bytes: int | None = None,
    ) -> dict:
        """Insert one job, already knowing where its upload will land.

        The id is chosen here rather than by the table default so that the path
        can go in on the same insert. A job without a `source_path` would be a
        row nobody could finish.

        `size_bytes` is what the browser said the file weighs. It is stored so
        the processing and Library screens can show it after a reload, when the
        File object that knew it is long gone. Nothing trusts it for a decision
        that matters.
        """
        row = {
            "id": job_id,
            "user_id": user_id,
            "title": title,
            "source_path": source_path,
            "size_bytes": size_bytes,
            "status": "uploaded",
        }
        response = self._request(
            "create job",
            "POST",
            f"{self.credentials.rest_url}/jobs",
            json=[row],
            headers={"Prefer": "return=representation", "Content-Type": "application/json"},
        )
        return _one(response, "create job")

    def get_job(self, job_id: str) -> dict | None:
        """One job by id, or None. Says nothing about who owns it."""
        response = self._request(
            "read job",
            "GET",
            f"{self.credentials.rest_url}/jobs",
            params={"id": f"eq.{job_id}", "select": "*", "limit": "1"},
        )
        rows = response.json()
        return rows[0] if rows else None

    def update_job(self, job_id: str, **fields: Any) -> dict:
        """Write named columns on one job. The table's trigger moves
        `updated_at`, so no caller has to remember it."""
        if not fields:
            raise ValueError("update_job was given nothing to change")
        response = self._request(
            "update job",
            "PATCH",
            f"{self.credentials.rest_url}/jobs",
            params={"id": f"eq.{job_id}"},
            json=fields,
            headers={"Prefer": "return=representation", "Content-Type": "application/json"},
        )
        return _one(response, "update job")

    def fail_job(self, job_id: str, reason: str) -> dict:
        """Stop a job with a reason the person who uploaded it can read."""
        return self.update_job(job_id, status="failed", error=reason)

    # Storage ------------------------------------------------------------

    def download(self, path: str, destination: Path) -> int:
        """Stream one stored object to disk. Returns the bytes written.

        Streamed rather than read into memory, because these are video files and
        a container holding one whole in RAM is a container that falls over on
        the one upload that matters.
        """
        url = object_url(self.credentials, path)
        written = 0
        with self._client.stream("GET", url, headers=self.credentials.headers()) as response:
            if response.status_code >= 400:
                raise SupabaseError("download", response.status_code, _read_detail(response))

            declared = response.headers.get("content-length")
            if declared and declared.isdigit() and int(declared) > MAX_DOWNLOAD_BYTES:
                raise MediaTooLarge(f"{int(declared) // (1024 * 1024)} MB is too large")

            with destination.open("wb") as handle:
                for chunk in response.iter_bytes():
                    written += len(chunk)
                    # Checked as it arrives too: content-length is a claim, and
                    # a chunked response makes no claim at all.
                    if written > MAX_DOWNLOAD_BYTES:
                        raise MediaTooLarge("upload is larger than the pipeline will read")
                    handle.write(chunk)
        return written

    def exists(self, path: str) -> bool:
        """Whether an object is actually in the bucket.

        `start_job` asks before it spawns anything, so that a caller who never
        finished their upload gets an answer instead of a container.
        """
        response = self._client.request(
            "HEAD", object_url(self.credentials, path), headers=self.credentials.headers()
        )
        if response.status_code < 300:
            return True
        if response.status_code in (400, 404):
            return False
        raise SupabaseError("check object", response.status_code, "")

    def signed_upload_url(self, path: str) -> str:
        """A URL the browser may PUT one file to, good for two hours.

        The point of it is that no session token goes anywhere near the upload.
        Storage checks the Authorization header after it has read the whole
        body, so an upload that starts with a minute of token left and takes
        five is refused at the end, with every byte already sent and paid for.
        That is what happened to the first real upload this project ever took.
        A signed URL carries its permission in the query string instead, and
        the clock it runs against is two hours rather than whatever is left of
        a session.

        Minted without upsert, so it is good for one object that does not exist
        yet. That keeps the guarantee the old `x-upsert: false` header gave:
        a repeated request cannot quietly replace a clip already being worked
        on. A second attempt means a second create_job, a new id, a new path.
        """
        response = self._request(
            "sign upload",
            "POST",
            f"{self.credentials.storage_url}/object/upload/sign/{BUCKET}/{path}",
            json={},
            headers={"Content-Type": "application/json"},
        )
        # Storage answers with the path part only, token and all, so the
        # project URL goes back on here rather than being sent to the browser
        # in pieces for it to reassemble.
        relative = response.json().get("url")
        if not isinstance(relative, str) or not relative.startswith("/"):
            raise SupabaseError("sign upload", response.status_code, f"no url in {relative!r}")
        return f"{self.credentials.storage_url}{relative}"

    def upload(self, path: str, source: Path, content_type: str) -> None:
        """Put a local file in the media bucket, replacing whatever is there.

        Upsert on purpose: a job that is retried should overwrite its own
        earlier audio rather than fail on a name that already exists.
        """
        with source.open("rb") as handle:
            self._request(
                "upload",
                "POST",
                object_url(self.credentials, path),
                content=handle.read(),
                headers={"Content-Type": content_type, "x-upsert": "true"},
            )

    # ---------------------------------------------------------------------

    def _request(self, action: str, method: str, url: str, **kwargs: Any) -> httpx.Response:
        headers = {**self.credentials.headers(), **kwargs.pop("headers", {})}
        response = self._client.request(method, url, headers=headers, **kwargs)
        if response.status_code >= 400:
            raise SupabaseError(action, response.status_code, _read_detail(response))
        return response


def _read_detail(response: httpx.Response) -> str:
    """A short reason for the logs. Trimmed, because a refusal can come back
    with a whole page of HTML from something in front of the API."""
    try:
        return response.read().decode("utf-8", "replace")[:200]
    except Exception:  # noqa: BLE001 - a detail for a log is never worth raising over
        return "<no body>"


def _one(response: httpx.Response, action: str) -> dict:
    """The single row a `return=representation` write should have produced."""
    rows = response.json()
    if not isinstance(rows, list) or len(rows) != 1:
        raise SupabaseError(action, response.status_code, f"expected one row, got {rows!r}"[:200])
    return rows[0]
