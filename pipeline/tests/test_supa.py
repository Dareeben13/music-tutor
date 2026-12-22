"""The Supabase client, against a stand-in transport rather than a network."""

import json

import httpx
import pytest

from musictutor import supa
from musictutor.supa import Credentials, MediaTooLarge, Supabase, SupabaseError

CREDENTIALS = Credentials(url="https://proj.supabase.co", service_key="sb_secret_test")
JOB = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
USER = "11111111-2222-3333-4444-555555555555"

ROW = {"id": JOB, "user_id": USER, "status": "uploaded", "source_path": f"{USER}/{JOB}/source.mp4"}


def build(handler) -> Supabase:
    """A client whose every request goes to `handler` instead of the network."""
    return Supabase(CREDENTIALS, client=httpx.Client(transport=httpx.MockTransport(handler)))


def recorder(response):
    """A handler that answers with `response` and keeps what it was asked."""
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return response() if callable(response) else response

    handler.seen = seen
    return handler


class TestCredentials:
    def test_from_env_reads_the_modal_secret(self, monkeypatch):
        monkeypatch.setenv("SUPABASE_URL", "https://proj.supabase.co/")
        monkeypatch.setenv("SUPABASE_SERVICE_KEY", "sb_secret_x")
        credentials = Credentials.from_env()
        # The trailing slash has to go, or every URL gets a double slash in it.
        assert credentials.url == "https://proj.supabase.co"

    @pytest.mark.parametrize("missing", ["SUPABASE_URL", "SUPABASE_SERVICE_KEY"])
    def test_from_env_raises_rather_than_half_working(self, monkeypatch, missing):
        monkeypatch.setenv("SUPABASE_URL", "https://proj.supabase.co")
        monkeypatch.setenv("SUPABASE_SERVICE_KEY", "sb_secret_x")
        monkeypatch.delenv(missing)
        # A deploy-time mistake, so it must not come back as an HTTP error that
        # a caller could mistake for something they did.
        with pytest.raises(RuntimeError):
            Credentials.from_env()

    def test_both_key_headers_are_sent(self):
        # PostgREST reads apikey, the storage API reads the bearer token.
        headers = CREDENTIALS.headers()
        assert headers["apikey"] == "sb_secret_test"
        assert headers["Authorization"] == "Bearer sb_secret_test"


class TestCreateJob:
    def test_inserts_one_row_and_returns_it(self):
        handler = recorder(httpx.Response(201, json=[ROW]))
        created = build(handler).create_job(
            job_id=JOB, user_id=USER, title="clip.mp4", source_path=ROW["source_path"]
        )
        assert created == ROW

        request = handler.seen[0]
        assert request.method == "POST"
        assert request.url.path == "/rest/v1/jobs"
        # return=representation, or the insert comes back empty and we cannot
        # tell a write that happened from one that matched nothing.
        assert request.headers["Prefer"] == "return=representation"

    def test_the_new_job_starts_as_uploaded(self):
        handler = recorder(httpx.Response(201, json=[ROW]))
        build(handler).create_job(
            job_id=JOB,
            user_id=USER,
            title="clip.mp4",
            source_path=ROW["source_path"],
            size_bytes=12_000_000,
        )
        sent = json.loads(handler.seen[0].content)
        assert sent == [
            {
                "id": JOB,
                "user_id": USER,
                "title": "clip.mp4",
                "source_path": ROW["source_path"],
                "size_bytes": 12_000_000,
                "status": "uploaded",
            }
        ]

    def test_a_job_with_no_size_still_writes_the_column(self):
        """Explicitly null, not absent: a row is easier to read than a diff."""
        handler = recorder(httpx.Response(201, json=[ROW]))
        build(handler).create_job(
            job_id=JOB, user_id=USER, title="clip.mp4", source_path=ROW["source_path"]
        )
        assert json.loads(handler.seen[0].content)[0]["size_bytes"] is None

    def test_a_write_that_returns_no_row_is_an_error(self):
        with pytest.raises(SupabaseError):
            build(recorder(httpx.Response(201, json=[]))).create_job(
                job_id=JOB, user_id=USER, title="c.mp4", source_path="p"
            )

    def test_a_write_that_returns_several_rows_is_an_error(self):
        with pytest.raises(SupabaseError):
            build(recorder(httpx.Response(201, json=[ROW, ROW]))).create_job(
                job_id=JOB, user_id=USER, title="c.mp4", source_path="p"
            )


class TestGetJob:
    def test_returns_the_row(self):
        assert build(recorder(httpx.Response(200, json=[ROW]))).get_job(JOB) == ROW

    def test_returns_none_when_there_is_no_such_job(self):
        assert build(recorder(httpx.Response(200, json=[]))).get_job(JOB) is None

    def test_filters_on_the_id(self):
        handler = recorder(httpx.Response(200, json=[ROW]))
        build(handler).get_job(JOB)
        assert handler.seen[0].url.params["id"] == f"eq.{JOB}"

    def test_does_not_filter_on_the_owner(self):
        # Ownership is the endpoint's business, not this method's. Saying so in
        # a test because a reader may expect the filter to be here.
        handler = recorder(httpx.Response(200, json=[ROW]))
        build(handler).get_job(JOB)
        assert "user_id" not in handler.seen[0].url.params


class TestUpdateJob:
    def test_patches_the_named_columns(self):
        handler = recorder(httpx.Response(200, json=[ROW]))
        build(handler).update_job(JOB, status="extracted", duration_sec=12.5)
        request = handler.seen[0]
        assert request.method == "PATCH"
        assert request.url.params["id"] == f"eq.{JOB}"
        assert json.loads(request.content) == {"status": "extracted", "duration_sec": 12.5}

    def test_refuses_an_empty_update(self):
        # Would patch every row the filter matched with nothing, and report
        # success. Better to be a bug at the call site.
        with pytest.raises(ValueError):
            build(recorder(httpx.Response(200, json=[ROW]))).update_job(JOB)

    def test_fail_job_records_a_reason(self):
        handler = recorder(httpx.Response(200, json=[ROW]))
        build(handler).fail_job(JOB, "this file has no audio track")
        assert json.loads(handler.seen[0].content) == {
            "status": "failed",
            "error": "this file has no audio track",
        }


class TestErrors:
    def test_a_refusal_names_what_was_being_done(self):
        with pytest.raises(SupabaseError) as caught:
            build(recorder(httpx.Response(500, text="boom"))).get_job(JOB)
        assert caught.value.action == "read job"
        assert caught.value.status_code == 500

    def test_a_long_refusal_body_is_trimmed(self):
        # Something in front of the API can answer with a whole HTML page.
        with pytest.raises(SupabaseError) as caught:
            build(recorder(httpx.Response(502, text="x" * 10_000))).get_job(JOB)
        assert len(str(caught.value)) < 400

    def test_the_service_key_is_not_in_the_message(self):
        with pytest.raises(SupabaseError) as caught:
            build(recorder(httpx.Response(401, text="unauthorised"))).get_job(JOB)
        assert "sb_secret_test" not in str(caught.value)


class TestExists:
    def test_true_when_the_object_is_there(self):
        assert build(recorder(httpx.Response(200))).exists("a/b/source.mp4")

    def test_false_when_it_is_not(self):
        for code in (400, 404):
            assert not build(recorder(httpx.Response(code))).exists("a/b/source.mp4")

    def test_anything_else_is_an_error(self):
        # A 500 means we do not know, and "we do not know" must not read as
        # "the upload never arrived".
        with pytest.raises(SupabaseError):
            build(recorder(httpx.Response(503))).exists("a/b/source.mp4")

    def test_asks_the_media_bucket(self):
        handler = recorder(httpx.Response(200))
        build(handler).exists(f"{USER}/{JOB}/source.mp4")
        assert handler.seen[0].method == "HEAD"
        assert handler.seen[0].url.path == f"/storage/v1/object/media/{USER}/{JOB}/source.mp4"


class TestDownload:
    def test_streams_to_disk(self, tmp_path):
        destination = tmp_path / "source.mp4"
        written = build(recorder(httpx.Response(200, content=b"video bytes"))).download(
            f"{USER}/{JOB}/source.mp4", destination
        )
        assert destination.read_bytes() == b"video bytes"
        assert written == len(b"video bytes")

    def test_a_missing_object_raises(self, tmp_path):
        with pytest.raises(SupabaseError):
            build(recorder(httpx.Response(404, text="not found"))).download(
                f"{USER}/{JOB}/source.mp4", tmp_path / "out"
            )

    def test_refuses_something_too_big_to_read(self, tmp_path, monkeypatch):
        monkeypatch.setattr(supa, "MAX_DOWNLOAD_BYTES", 4)
        with pytest.raises(MediaTooLarge):
            build(recorder(httpx.Response(200, content=b"much more than four"))).download(
                f"{USER}/{JOB}/source.mp4", tmp_path / "out"
            )

    def test_the_cap_holds_when_nothing_declares_a_length(self, tmp_path, monkeypatch):
        # A chunked response makes no content-length claim, so the only place
        # left to stop is while the bytes are arriving.
        monkeypatch.setattr(supa, "MAX_DOWNLOAD_BYTES", 4)
        chunks = httpx.Response(200, content=iter([b"aaa", b"bbb", b"ccc"]))
        with pytest.raises(MediaTooLarge):
            build(recorder(chunks)).download(f"{USER}/{JOB}/source.mp4", tmp_path / "out")


class TestUpload:
    def test_sends_the_file_to_the_media_bucket(self, tmp_path):
        source = tmp_path / "audio.wav"
        source.write_bytes(b"RIFF....")
        handler = recorder(httpx.Response(200, json={"Key": "media/x"}))
        build(handler).upload(f"{USER}/{JOB}/audio.wav", source, "audio/wav")

        request = handler.seen[0]
        assert request.url.path == f"/storage/v1/object/media/{USER}/{JOB}/audio.wav"
        assert request.headers["Content-Type"] == "audio/wav"
        assert request.content == b"RIFF...."

    def test_overwrites_an_earlier_attempt(self, tmp_path):
        # A retried job writes its own audio.wav again. Without upsert the retry
        # fails on a name it put there itself.
        source = tmp_path / "audio.wav"
        source.write_bytes(b"x")
        handler = recorder(httpx.Response(200, json={}))
        build(handler).upload("a/b/audio.wav", source, "audio/wav")
        assert handler.seen[0].headers["x-upsert"] == "true"


class TestSignedUploadUrl:
    PATH = f"{USER}/{JOB}/source.mp4"
    SIGNED = f"/object/upload/sign/media/{USER}/{JOB}/source.mp4?token=tk-1"

    def test_it_asks_storage_to_sign_the_path_it_was_given(self):
        handler = recorder(httpx.Response(200, json={"url": self.SIGNED}))
        build(handler).signed_upload_url(self.PATH)
        request = handler.seen[0]
        assert request.method == "POST"
        assert str(request.url) == (
            f"https://proj.supabase.co/storage/v1/object/upload/sign/media/{self.PATH}"
        )

    def test_it_returns_an_absolute_url_the_browser_can_use(self):
        """Storage answers with the path part only. Putting the project back on
        here means the browser is handed one string and assembles nothing."""
        handler = recorder(httpx.Response(200, json={"url": self.SIGNED}))
        url = build(handler).signed_upload_url(self.PATH)
        assert url == f"https://proj.supabase.co/storage/v1{self.SIGNED}"

    def test_it_does_not_ask_for_upsert(self):
        """The old upload sent `x-upsert: false`. The same promise lives in the
        token now, so it must not be given away at signing time: a second
        create_job means a new job id and a new path, never an overwrite."""
        handler = recorder(httpx.Response(200, json={"url": self.SIGNED}))
        build(handler).signed_upload_url(self.PATH)
        assert "x-upsert" not in handler.seen[0].headers

    def test_a_refusal_raises_rather_than_returning_something_unusable(self):
        handler = recorder(httpx.Response(403, text="nope"))
        with pytest.raises(SupabaseError):
            build(handler).signed_upload_url(self.PATH)

    def test_an_answer_with_no_url_in_it_raises(self):
        """Better here than three screens later, when the upload POSTs to
        "undefined" and the learner is told to check their connection."""
        handler = recorder(httpx.Response(200, json={"message": "ok"}))
        with pytest.raises(SupabaseError):
            build(handler).signed_upload_url(self.PATH)
