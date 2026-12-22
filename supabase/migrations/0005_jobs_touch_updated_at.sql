-- Keep updated_at honest.
--
-- 0001 defaults updated_at and then never moves it, so every row has looked
-- freshly created since the day it was written. A trigger is the only version
-- of this that stays true, because it does not rely on each caller remembering.
--
-- search_path is pinned empty and now() is qualified: an unpinned search_path on
-- a function is what lets someone shadow a built-in with one of their own.

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = pg_catalog.now();
  return new;
end;
$$;

drop trigger if exists jobs_touch_updated_at on public.jobs;
create trigger jobs_touch_updated_at
  before update on public.jobs
  for each row execute function public.touch_updated_at();
