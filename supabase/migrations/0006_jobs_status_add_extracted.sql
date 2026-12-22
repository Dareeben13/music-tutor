-- 'extracted' sits between 'extracting' and 'separating'. Without it a job that
-- has its audio and is waiting for a GPU is indistinguishable from one still
-- inside ffmpeg, so a retry cannot tell what it would be redoing.

alter table public.jobs drop constraint if exists jobs_status_check;
alter table public.jobs add constraint jobs_status_check check (
  status in ('uploaded', 'extracting', 'extracted', 'separating', 'awaiting_pick',
             'transcribing', 'arranging', 'ready', 'failed')
);
