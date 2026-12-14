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
npm install
npm run dev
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

Hold off on `modal deploy` until DAR-24 lands. It makes the endpoint URLs permanent, and they currently have no auth while `demo_job` starts a T4 GPU on every POST.

## Checks

CI runs these on every push:

```sh
cd web && npm run check && npm run build
cd pipeline && ruff check . && pytest
```

## Setting up your own copy

The shared services are already running, so this only applies to a fresh environment.

* Point at a Supabase project and apply both files in `supabase/migrations/` in order.
* Copy `.env.example` to `web/.env.local` and fill in the project URL and publishable key.
* Run `modal setup`, then create the `supabase` secret above.
* Set the `anthropic` secret before starting the tutor tickets.
