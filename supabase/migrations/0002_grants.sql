-- Fix table privileges on public.jobs. The project's default privileges gave
-- the API roles TRUNCATE (which bypasses RLS) but no DML.

revoke all on public.jobs from anon, authenticated, service_role;

-- Signed-in users: RLS policies scope these to their own rows.
grant select, insert, update on public.jobs to authenticated;

-- The pipeline uses the service key and manages jobs fully.
grant select, insert, update, delete on public.jobs to service_role;
