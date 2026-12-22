# Music Tutor

Upload a video of someone playing, pick the part you want to learn, and an AI tutor teaches it to you phrase by phrase. Planning lives in Linear under the AI Music Tutor MVP project.

## Layout

* `web/` React + TypeScript SPA, built with Rsbuild. Talks to Supabase directly and to the pipeline through its Modal endpoints.
* `pipeline/` Python package deployed to Modal. GPU pipeline stages (stem separation, transcription), the FastAPI web endpoints, and the tutor's LLM calls.
* `supabase/migrations/` SQL for the jobs table, row-level security, and the media storage bucket.

## Running the web app

```sh
cd web
cp ../.env.example .env.local   # fill in the PUBLIC_ values
pnpm install
pnpm dev
```

## Running the pipeline

Needs a Modal account and `pip install modal && modal setup` once.

```sh
cd pipeline
pip install -e ".[dev]"
modal run musictutor/app.py::separate_stems_demo   # one-off GPU hello world
modal serve musictutor/app.py                      # temporary endpoints, torn down on Ctrl-C
```

Secrets live in Modal, not in files: `modal secret create supabase SUPABASE_URL=... SUPABASE_SERVICE_KEY=...` and the same pattern for `anthropic`. The Supabase service key is labelled "Secret key" in the dashboard and starts with `sb_secret_`.

## Signing in

Supabase Auth emails a one-time link. There are no passwords. The link lands on
`/auth/callback` with the tokens in the URL fragment, which the app reads once
and then wipes from the address bar.

Two things have to be set in the Supabase dashboard, under Authentication, or
every link comes back as expired:

* **Site URL**: where the link should land, `http://localhost:3000` while you
  develop.
* **Redirect URLs**: add every origin you sign in from, including the deployed
  one. Supabase refuses to redirect anywhere not on this list.

While the beta is closed, turn off **Allow new users to sign up** and add testers
by email. The invite code on the sign-in screen is a speed bump, not a gate: the
bundle is public, so anybody can read the code out of it.

With no `PUBLIC_SUPABASE_URL` set, a development build falls back to a mock
sign-in client that accepts any email, which is how the dev state bar reaches
every designed screen. `PUBLIC_AUTH_MOCK=1` asks for the mock even with a
project configured, for working on the screens without waiting on an email each
time. A production build refuses to start with no project, and ignores
`PUBLIC_AUTH_MOCK`, because a mock sign-in is a front door with no lock on it.

## Who can call the endpoints

Every endpoint that does work wants the signed-in user's Supabase access token:

```sh
curl -X POST -H "Authorization: Bearer $ACCESS_TOKEN" "$ENDPOINT"
```

The pipeline checks that signature against the project's public JWKS, so it
keeps no shared secret for this and the service key stays out of the request
path. Anything without a valid token gets a 401, including the publishable key
and the secret key, neither of which is a user. Endpoints read the user id from
the token and never from the request body, so a caller cannot name another
account. `health` is open on purpose: it returns a fixed string and does no work.

Signing in is not a rate limit. The GPU function is capped at two containers so
one account cannot start an unbounded row of T4s, but per-user request limits
are still open (DAR-25).

## Checks

CI runs these on every push:

```sh
cd web && pnpm check && pnpm test && pnpm build
cd pipeline && ruff check . && pytest
```

## Setting up your own copy

The shared services are already running, so this only applies to a fresh environment.

* Point at a Supabase project and apply every file in `supabase/migrations/` in order.
* Copy `.env.example` to `web/.env.local` and fill in the project URL and publishable key.
* Set the Site URL and Redirect URLs for sign-in, as above.
* Run `modal setup`, then create the `supabase` secret above.
* Set the `anthropic` secret before starting the tutor tickets.
