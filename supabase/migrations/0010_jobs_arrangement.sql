-- Where the finished tab is recorded (DAR-10).
--
-- The notes themselves go to storage, same bargain as `transcription`: this
-- column carries the path, the counts and the two numbers a tab gets judged on
-- without opening it, which are how far up the neck it sits and how many times
-- the hand has to move. Any screen watching a job re-reads this row every few
-- seconds, and a few hundred fret numbers is not something to send down the
-- wire to a progress bar.
--
-- Nullable, and has to be: it is what `recovery.next_stage` reads to tell a job
-- that still needs arranging from one that has been all the way through. Both
-- of those are rows that exist, so the absence has to be the signal.
--
-- No status values to add. 0006 and 0009 already allow 'arranging' and 'ready',
-- which were written for the stage before it existed.
--
-- No grants either. The learner writes nothing on this table (0009) and reads
-- their own rows through the select policy in 0001, which covers every column.

alter table public.jobs add column if not exists arrangement jsonb;
