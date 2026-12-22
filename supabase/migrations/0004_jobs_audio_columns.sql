-- What DAR-6 needs on the jobs table.
--
-- 0001 recorded where the upload went and where the stems will go, but nothing
-- in between: the audio ffmpeg pulls out of the video had nowhere to be written
-- down, and neither did how long the clip runs or what the file was called. The
-- Library screen shows both of the latter on every card.

alter table public.jobs add column if not exists title text;
alter table public.jobs add column if not exists audio_path text;
-- numeric, not real. A float round-trips 12.34 as 12.340000152587891, and this
-- number is read straight onto a Library card as a running time.
alter table public.jobs add column if not exists duration_sec numeric(8, 2);
