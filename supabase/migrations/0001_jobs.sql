-- Jobs table: one row per uploaded video working through the pipeline.
-- Run via the Supabase SQL editor or `supabase db push` once the project exists.

create table if not exists public.jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'uploaded'
    check (status in ('uploaded', 'extracting', 'separating', 'awaiting_pick',
                      'transcribing', 'arranging', 'ready', 'failed')),
  source_path text,         -- storage path of the uploaded video
  stem_paths jsonb,         -- storage paths of separated stems, keyed by source name
  picked_stem text,         -- which stem the user chose to learn
  transcription jsonb,      -- MIDI-derived note data with confidence
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Policies filter on user_id, so it needs an index.
create index if not exists jobs_user_id_idx on public.jobs (user_id);

alter table public.jobs enable row level security;

-- Users see and touch only their own jobs. The Python side uses the service
-- key, which bypasses RLS. auth.uid() is wrapped in a subselect so Postgres
-- evaluates it once per query, not once per row.
create policy "own jobs select" on public.jobs
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "own jobs insert" on public.jobs
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "own jobs update" on public.jobs
  for update to authenticated using ((select auth.uid()) = user_id);

-- Private bucket for uploads and stems, pathed by user id.
insert into storage.buckets (id, name, public)
values ('media', 'media', false)
on conflict (id) do nothing;

create policy "own media read" on storage.objects
  for select to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid()::text));
create policy "own media write" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid()::text));
