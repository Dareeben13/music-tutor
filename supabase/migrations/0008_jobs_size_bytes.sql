-- How big the upload was.
--
-- The processing screen's first row reads "48s · 12.4 MB" and the Library card
-- shows the same figure, both from the File object the browser had in hand. On
-- a reload, or on another device, that object is gone and the number with it.
-- It is the one fact about an upload that nothing else in the row implies, so
-- `create_job` writes down what the browser reported.
--
-- bigint, not integer: 500 MB fits in an int4, but a cap is a product decision
-- and this column should not be the reason one cannot be raised.

alter table public.jobs add column if not exists size_bytes bigint;
