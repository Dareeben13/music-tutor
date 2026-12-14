-- The update policy in 0001 had USING but no WITH CHECK.
--
-- USING decides which rows a user may update. WITH CHECK validates the row they
-- write back. With only USING, a signed-in user could take one of their own
-- jobs and set user_id to somebody else's id, dropping a row they authored into
-- that person's account. Postgres does not imply one clause from the other.

alter policy "own jobs update" on public.jobs
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
