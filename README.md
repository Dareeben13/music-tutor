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
modal deploy musictutor/app.py                     # deploys the web endpoints
```

Secrets live in Modal, not in files: `modal secret create supabase SUPABASE_URL=... SUPABASE_SERVICE_KEY=...` and the same pattern for `anthropic`.

## Checks

CI runs these on every push:

```sh
cd web && npm run check && npm run build
cd pipeline && ruff check . && pytest
```

## One-time setup still needed

* Create the Supabase project, run `supabase/migrations/0001_jobs.sql` in its SQL editor, enable magic-link auth.
* Create the Modal account and set the two secrets above.
* Create the GitHub repo and push, which turns on CI.
