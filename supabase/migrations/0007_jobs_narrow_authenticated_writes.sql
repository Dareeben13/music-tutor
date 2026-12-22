-- Narrow what a signed-in user may write.
--
-- 0002 granted them INSERT and a whole-table UPDATE, from back when the browser
-- was going to create its own job rows. It does not: `create_job` does that with
-- the service key, so that the row's user_id comes from a verified token.
--
-- A table-wide UPDATE let someone set their own job's status to 'ready' and
-- paste in a transcription the pipeline never produced. Harmless on your own
-- lesson, not harmless once a lesson can be shared. The only column a learner
-- legitimately writes is the part they chose to learn (DAR-8), so that is the
-- only one they get. RLS still scopes it to their own rows; grants decide which
-- columns, policies decide which rows, and both have to agree.

revoke insert, update on public.jobs from authenticated;
grant update (picked_stem) on public.jobs to authenticated;
