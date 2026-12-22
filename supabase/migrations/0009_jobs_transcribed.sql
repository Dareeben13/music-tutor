-- Two changes, both about who moves a job past the pick.
--
-- 'transcribed' sits between 'transcribing' and 'arranging', for the same
-- reason 'extracted' sits before 'separating' (0006): a job that has its notes
-- and is waiting for an arranger has to be distinguishable from one still
-- inside the model. Until DAR-10 exists it is also where a job stops, and a
-- status that says so is better than one that claims a stage is running when
-- nothing is.
--
-- The picked_stem grant goes back. 0007 narrowed the learner's writes to that
-- one column, on the reasoning that it was the only thing they legitimately
-- wrote. They no longer write it at all: /pick_stem records the choice and
-- starts transcription in the same breath, because a pick nothing acts on is
-- not a pick. A learner now writes no column of this table, and the service
-- key is the only thing that moves a job along.

alter table public.jobs drop constraint if exists jobs_status_check;
alter table public.jobs add constraint jobs_status_check check (
  status in ('uploaded', 'extracting', 'extracted', 'separating', 'awaiting_pick',
             'transcribing', 'transcribed', 'arranging', 'ready', 'failed')
);

revoke update (picked_stem) on public.jobs from authenticated;
