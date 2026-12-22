"""Tests for the web API, driven through FastAPI's own TestClient.

Token checking is covered in test_auth.py, so these override the `require_user`
dependency and spend their attention on what the endpoints do with a caller
once they have one: which job rows they will touch, what they refuse, and what
they hand the browser back.
"""

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient

from musictutor import media, storage
from musictutor.api import DEFAULT_ORIGINS, allowed_origins, build_api
from musictutor.auth import AuthedUser, require_user

USER = "11111111-2222-3333-4444-555555555555"
OTHER = "99999999-8888-7777-6666-555555555555"
JOB = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"


@dataclass
class FakeSupabase:
    """Stands in for the service-key client, recording what was asked of it."""

    job: dict | None = None
    present: bool = True

    def __post_init__(self) -> None:
        self.created: list[dict] = []
        self.updates: list[tuple[str, dict]] = []
        self.signed: list[str] = []
        self.closed = 0

    def create_job(self, **row: Any) -> dict:
        self.created.append(row)
        return {"id": row["job_id"]}

    def get_job(self, job_id: str) -> dict | None:
        return self.job

    def update_job(self, job_id: str, **fields: Any) -> dict:
        self.updates.append((job_id, fields))
        return {"id": job_id}

    def exists(self, path: str) -> bool:
        return self.present

    def signed_upload_url(self, path: str) -> str:
        self.signed.append(path)
        return f"https://project.supabase.co/storage/v1/object/upload/sign/media/{path}?token=tk"

    def close(self) -> None:
        self.closed += 1


@dataclass
class Harness:
    client: TestClient
    supabase: FakeSupabase
    started: list[str]
    separated: list[str]
    transcribed: list[str]
    arranged: list[str]


def harness(**supabase_kwargs: Any) -> Harness:
    supabase = FakeSupabase(**supabase_kwargs)
    started: list[str] = []
    separated: list[str] = []
    transcribed: list[str] = []
    arranged: list[str] = []
    api = build_api(
        start_extraction=started.append,
        start_separation=separated.append,
        start_transcription=transcribed.append,
        start_arrangement=arranged.append,
        supabase=lambda: supabase,
    )
    api.dependency_overrides[require_user] = lambda: AuthedUser(
        id=USER, role="authenticated"
    )
    return Harness(TestClient(api), supabase, started, separated, transcribed, arranged)


def ago(seconds: float) -> str:
    """An updated_at that many seconds in the past, as PostgREST writes them."""
    return (datetime.now(UTC) - timedelta(seconds=seconds)).isoformat()


def picked_job(**overrides: Any) -> dict:
    """A job that has been split and is waiting for someone to choose a part."""
    job = {
        "id": JOB,
        "user_id": USER,
        "updated_at": ago(2),
        "duration_sec": "31.00",
        "audio_path": storage.audio_path(USER, JOB),
        "status": "awaiting_pick",
        "source_path": storage.source_path(USER, JOB, ".mp4"),
        "stem_paths": {
            "guitar": {"path": storage.stem_path(USER, JOB, "guitar"), "rms_db": -14.0},
            "drums": {"path": storage.stem_path(USER, JOB, "drums"), "rms_db": -9.0},
        },
    }
    return {**job, **overrides}


def uploaded_job(**overrides: Any) -> dict:
    job = {
        "id": JOB,
        "user_id": USER,
        "status": "uploaded",
        "source_path": storage.source_path(USER, JOB, ".mp4"),
    }
    return {**job, **overrides}


# ---- health ----


def test_health_needs_no_token():
    """The one endpoint a browser or a monitor can hit cold."""
    api = build_api(
        start_extraction=lambda _: None,
        start_separation=lambda _: None,
        start_transcription=lambda _: None,
        start_arrangement=lambda _: None,
    )
    assert TestClient(api).get("/health").json() == {"status": "ok", "app": "music-tutor"}


def test_health_says_nothing_about_the_project():
    api = build_api(
        start_extraction=lambda _: None,
        start_separation=lambda _: None,
        start_transcription=lambda _: None,
        start_arrangement=lambda _: None,
    )
    body = TestClient(api).get("/health").text
    assert "supabase" not in body.lower()


# ---- CORS ----


def test_cors_falls_back_to_the_dev_server(monkeypatch):
    monkeypatch.delenv("WEB_ORIGINS", raising=False)
    assert allowed_origins() == list(DEFAULT_ORIGINS)


def test_cors_reads_a_configured_list(monkeypatch):
    monkeypatch.setenv("WEB_ORIGINS", "https://app.example.com, https://beta.example.com ")
    assert allowed_origins() == ["https://app.example.com", "https://beta.example.com"]


def test_preflight_lets_the_browser_send_a_token(monkeypatch):
    """Without this header every call dies before any auth runs."""
    monkeypatch.setenv("WEB_ORIGINS", "http://localhost:3000")
    response = harness().client.options(
        "/create_job",
        headers={
            "Origin": "http://localhost:3000",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "authorization,content-type",
        },
    )
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "http://localhost:3000"
    assert "authorization" in response.headers["access-control-allow-headers"].lower()


def test_another_site_gets_no_allow_header(monkeypatch):
    monkeypatch.setenv("WEB_ORIGINS", "http://localhost:3000")
    response = harness().client.options(
        "/create_job",
        headers={
            "Origin": "https://not-us.example.com",
            "Access-Control-Request-Method": "POST",
        },
    )
    assert "access-control-allow-origin" not in response.headers


# ---- create_job ----


def test_create_job_picks_the_path_itself():
    """The browser sends a name; everything about where the file goes is ours."""
    h = harness()
    response = h.client.post(
        "/create_job", json={"filename": "ig_solo.mp4", "size_bytes": 12_000_000}
    )
    body = response.json()
    assert response.status_code == 200
    assert h.supabase.signed == [storage.source_path(USER, body["job_id"], ".mp4")]
    assert body["min_seconds"] == media.MIN_SECONDS
    assert body["max_seconds"] == media.MAX_SECONDS


def test_create_job_hands_back_a_signed_url_and_not_the_pieces():
    """A signed URL is the whole answer.

    The browser gets no bucket and no path, so there is nothing for it to
    assemble and no second copy of the bucket's layout to keep in step. More to
    the point, the URL carries its own permission: storage checks an
    Authorization header only after it has read the body, which for a five
    minute upload is five minutes after the header was written.
    """
    h = harness()
    body = h.client.post(
        "/create_job", json={"filename": "solo.mp4", "size_bytes": 900}
    ).json()
    assert "bucket" not in body
    assert "path" not in body
    assert body["upload_url"].startswith("https://")
    assert "/object/upload/sign/" in body["upload_url"]


def test_create_job_writes_the_row_before_it_signs():
    """Signing first and failing the insert would leave a live URL pointing at a
    path with no row behind it, and an upload landing there would belong to
    nothing. This way round, a signing failure leaves a job nobody uploaded to,
    which is what the row already says."""
    h = harness()
    h.client.post("/create_job", json={"filename": "solo.mp4", "size_bytes": 900})
    (row,) = h.supabase.created
    assert h.supabase.signed == [row["source_path"]]


def test_create_job_writes_the_row_under_the_token_s_user():
    h = harness()
    h.client.post("/create_job", json={"filename": "solo.mp4", "size_bytes": 900})
    (row,) = h.supabase.created
    assert row["user_id"] == USER
    assert row["title"] == "solo.mp4"
    assert row["size_bytes"] == 900


def test_create_job_keeps_only_the_file_s_name():
    """A browser may send a whole path. Nobody wants to read one on a card."""
    h = harness()
    h.client.post(
        "/create_job", json={"filename": "/Users/me/Movies/solo.mp4", "size_bytes": 900}
    )
    assert h.supabase.created[0]["title"] == "solo.mp4"


def test_create_job_refuses_a_kind_we_cannot_read():
    h = harness()
    response = h.client.post(
        "/create_job", json={"filename": "tab.pdf", "size_bytes": 900}
    )
    assert response.status_code == 415
    assert h.supabase.created == []


def test_create_job_refuses_a_file_too_big_before_the_upload():
    """The point of sending the size: find out now, not after 500 MB."""
    h = harness()
    response = h.client.post(
        "/create_job", json={"filename": "solo.mp4", "size_bytes": 900 * 1024 * 1024}
    )
    assert response.status_code == 422
    assert h.supabase.created == []


def test_create_job_refuses_an_empty_file():
    h = harness()
    response = h.client.post("/create_job", json={"filename": "solo.mp4", "size_bytes": 0})
    assert response.status_code == 422


def test_create_job_closes_its_client():
    h = harness()
    h.client.post("/create_job", json={"filename": "solo.mp4", "size_bytes": 900})
    assert h.supabase.closed == 1


# ---- start_job ----


def test_start_job_spawns_extraction_and_moves_the_row():
    h = harness(job=uploaded_job())
    response = h.client.post("/start_job", json={"job_id": JOB})
    assert response.json() == {"job_id": JOB, "status": "extracting"}
    assert h.started == [JOB]
    assert h.supabase.updates == [(JOB, {"status": "extracting"})]


def test_start_job_will_not_start_someone_else_s():
    h = harness(job=uploaded_job(user_id=OTHER))
    response = h.client.post("/start_job", json={"job_id": JOB})
    assert response.status_code == 404
    assert h.started == []


def test_start_job_says_the_same_thing_for_a_job_that_does_not_exist():
    """Two different answers would make this a way to ask which ids exist."""
    missing = harness(job=None).client.post("/start_job", json={"job_id": JOB})
    theirs = harness(job=uploaded_job(user_id=OTHER)).client.post(
        "/start_job", json={"job_id": JOB}
    )
    assert missing.status_code == theirs.status_code == 404
    assert missing.json() == theirs.json()


def test_start_job_rejects_an_id_that_is_not_an_id():
    h = harness(job=uploaded_job())
    response = h.client.post("/start_job", json={"job_id": "../../etc/passwd"})
    assert response.status_code == 404
    assert h.started == []


@pytest.mark.parametrize("status", ["extracting", "separating", "ready", "failed"])
def test_start_job_will_not_start_a_job_twice(status):
    h = harness(job=uploaded_job(status=status))
    response = h.client.post("/start_job", json={"job_id": JOB})
    assert response.status_code == 409
    assert status in response.json()["detail"]
    assert h.started == []


def test_start_job_waits_for_the_upload_to_arrive():
    h = harness(job=uploaded_job(), present=False)
    response = h.client.post("/start_job", json={"job_id": JOB})
    assert response.status_code == 409
    assert h.started == []


def test_start_job_refuses_a_row_aimed_at_another_folder():
    """The last check before a download: the row's path must still be theirs."""
    h = harness(job=uploaded_job(source_path=f"{OTHER}/{JOB}/source.mp4"))
    response = h.client.post("/start_job", json={"job_id": JOB})
    assert response.status_code == 409
    assert h.started == []


def test_start_job_closes_its_client_even_when_it_refuses():
    h = harness(job=None)
    h.client.post("/start_job", json={"job_id": JOB})
    assert h.supabase.closed == 1


# ---- what is behind a token ----


def routes_depending_on_require_user(api) -> set[str]:
    """The paths that will not answer without a verified caller."""
    protected = set()
    for route in api.routes:
        dependant = getattr(route, "dependant", None)
        if dependant and any(d.call is require_user for d in dependant.dependencies):
            protected.add(route.path)
    return protected


def test_health_stays_open_and_the_rest_does_not():
    """Anything that spends money or touches a row wants a token first."""
    api = build_api(
        start_extraction=lambda _: None,
        start_separation=lambda _: None,
        start_transcription=lambda _: None,
        start_arrangement=lambda _: None,
    )
    protected = routes_depending_on_require_user(api)
    assert protected == {"/create_job", "/start_job", "/pick_stem", "/retry_job"}
    assert "/health" not in protected


# ---- pick_stem ----


def pick(client, stem: str = "guitar", job: str = JOB):
    return client.post("/pick_stem", json={"job_id": job, "stem": stem})


def test_pick_stem_records_the_choice_and_starts_transcription():
    h = harness(job=picked_job())

    response = pick(h.client)

    assert response.status_code == 200
    assert response.json() == {
        "job_id": JOB,
        "status": "transcribing",
        "picked_stem": "guitar",
    }
    # Both in one write. A row that said a part was picked but not that anything
    # was reading it is what this endpoint exists to stop happening.
    assert h.supabase.updates == [(JOB, {"picked_stem": "guitar", "status": "transcribing"})]
    assert h.transcribed == [JOB]


def test_pick_stem_writes_the_row_before_it_spawns():
    """A spawn that lands first finds a row still saying awaiting_pick, and quits."""
    h = harness(job=picked_job())

    pick(h.client)

    assert h.supabase.updates and h.transcribed


def test_pick_stem_refuses_a_part_this_clip_does_not_have():
    h = harness(job=picked_job())

    response = pick(h.client, stem="bagpipes")

    assert response.status_code == 404
    assert h.supabase.updates == []
    assert h.transcribed == []


def test_pick_stem_will_not_touch_someone_else_s_job():
    h = harness(job=picked_job(user_id=OTHER))

    response = pick(h.client)

    # The same answer a missing job gets, so this cannot be used to ask which
    # job ids exist.
    assert response.status_code == 404
    assert response.json()["detail"] == "No such job."
    assert h.transcribed == []


def test_pick_stem_says_the_same_thing_for_a_job_that_does_not_exist():
    h = harness(job=None)

    response = pick(h.client)

    assert response.status_code == 404
    assert response.json()["detail"] == "No such job."


def test_pick_stem_rejects_an_id_that_is_not_an_id():
    h = harness(job=picked_job())

    response = pick(h.client, job="../../etc/passwd")

    assert response.status_code == 404
    assert h.supabase.updates == []


@pytest.mark.parametrize("status", ["separating", "transcribing", "transcribed", "ready", "failed"])
def test_pick_stem_refuses_a_job_that_is_past_picking(status):
    """A second pick would change the part under a lesson already being built."""
    h = harness(job=picked_job(status=status))

    response = pick(h.client)

    assert response.status_code == 409
    assert h.supabase.updates == []
    assert h.transcribed == []


def test_pick_stem_closes_its_client_even_when_it_refuses():
    h = harness(job=picked_job(status="ready"))

    pick(h.client)

    assert h.supabase.closed == 1


# ---- retry_job ----


def retry(client, job: str = JOB, stage: str | None = None):
    body: dict[str, Any] = {"job_id": job}
    if stage is not None:
        body["stage"] = stage
    return client.post("/retry_job", json=body)


def test_retry_restarts_the_stage_the_outputs_point_at():
    """Audio but no stems means the split is what did not finish."""
    h = harness(job=picked_job(status="failed", stem_paths=None, error="Something went wrong."))

    response = retry(h.client)

    assert response.status_code == 200
    assert response.json() == {"job_id": JOB, "status": "extracted", "stage": "separate"}
    # The old reason goes with the status. Leaving it would put a message from
    # the last attempt on a screen watching this one.
    assert h.supabase.updates == [(JOB, {"status": "extracted", "error": None})]
    assert h.separated == [JOB]


def test_retry_unsticks_a_job_that_never_admitted_it_stopped():
    """The case this endpoint exists for: a killed container writes nothing."""
    h = harness(job=picked_job(status="separating", stem_paths=None, updated_at=ago(600)))

    response = retry(h.client)

    assert response.status_code == 200
    assert h.separated == [JOB]


def test_retry_will_not_race_a_stage_that_could_still_be_working():
    """Two containers on one stage is the same bytes paid for twice."""
    h = harness(job=picked_job(status="separating", stem_paths=None, updated_at=ago(5)))

    response = retry(h.client)

    assert response.status_code == 409
    assert "moment" in response.json()["detail"]
    assert h.separated == []
    assert h.supabase.updates == []


def test_retry_waits_longer_for_a_longer_clip():
    """Patience scales with the clip, because so does the work."""
    h = harness(job=picked_job(status="separating", stem_paths=None,
                               duration_sec="300.00", updated_at=ago(300)))

    assert retry(h.client).status_code == 409


def test_retry_of_a_split_clip_asks_for_a_pick_instead():
    """No retry chooses a part. Only a person does."""
    h = harness(job=picked_job())

    response = retry(h.client)

    assert response.status_code == 409
    assert "pick" in response.json()["detail"]
    assert h.separated == [] and h.transcribed == []


def test_retry_restarts_the_arranger_from_the_notes_it_already_has():
    """The last stage, and the cheapest to run again: the notes are already in
    storage, so this costs no model and no GPU."""
    h = harness(
        job=picked_job(
            status="failed",
            picked_stem="guitar",
            transcription={"notes_path": storage.notes_path(USER, JOB), "note_count": 10},
        )
    )

    response = retry(h.client)

    assert response.status_code == 200
    assert response.json()["stage"] == "arrange"
    assert h.arranged == [JOB]
    assert h.supabase.updates == [(JOB, {"status": "transcribed", "error": None})]


def test_retry_will_not_arrange_a_job_whose_notes_went_missing():
    """A transcription that names no file is one the arranger cannot read."""
    h = harness(job=picked_job(status="failed", picked_stem="guitar",
                               transcription={"note_count": 10}))

    response = retry(h.client)

    assert response.status_code == 409
    assert h.arranged == []


def test_retry_tells_a_finished_job_it_is_finished():
    """Every stage has run, so there is nothing to re-run and the honest answer
    says so rather than offering a pick that already happened."""
    h = harness(
        job=picked_job(
            status="failed",
            picked_stem="guitar",
            transcription={"notes_path": storage.notes_path(USER, JOB)},
            arrangement={"tab_path": storage.tab_path(USER, JOB)},
        )
    )

    response = retry(h.client)

    assert response.status_code == 409
    assert "every step" in response.json()["detail"]
    assert h.arranged == []


def test_retry_refuses_the_browser_s_idea_when_the_row_disagrees():
    """A screen acting on a poll from a minute ago must not re-run a finished stage."""
    h = harness(job=picked_job(status="failed", stem_paths=None))

    response = retry(h.client, stage="extract")

    assert response.status_code == 409
    assert h.separated == []


def test_retry_agrees_when_the_browser_is_right():
    h = harness(job=picked_job(status="failed", stem_paths=None))

    assert retry(h.client, stage="separate").status_code == 200


def test_retry_will_not_run_a_stage_whose_input_is_gone():
    h = harness(job=picked_job(status="failed", stem_paths=None), present=False)

    response = retry(h.client)

    assert response.status_code == 409
    assert "no longer there" in response.json()["detail"]
    assert h.separated == []


def test_retry_refuses_a_row_aimed_at_another_folder():
    h = harness(job=picked_job(status="failed", stem_paths=None,
                               audio_path=storage.audio_path(OTHER, JOB)))

    response = retry(h.client)

    assert response.status_code == 409
    assert h.separated == []


def test_retry_will_not_touch_someone_else_s_job():
    h = harness(job=picked_job(status="failed", user_id=OTHER))

    response = retry(h.client)

    assert response.status_code == 404
    assert response.json()["detail"] == "No such job."


def test_retry_rejects_an_id_that_is_not_an_id():
    h = harness(job=picked_job(status="failed"))

    assert retry(h.client, job="../../etc/passwd").status_code == 404


def test_retry_closes_its_client_even_when_it_refuses():
    h = harness(job=picked_job())

    retry(h.client)

    assert h.supabase.closed == 1


def test_a_row_with_an_unreadable_timestamp_can_still_be_restarted():
    """Otherwise a row nobody can parse is a job nobody can ever restart."""
    h = harness(job=picked_job(status="separating", stem_paths=None, updated_at="not a time"))

    assert retry(h.client).status_code == 200
