-- Reconcile the migration history with production (schema diff of 2026-11-28).
--
-- Production had drifted from the files in two ways, both changed by hand:
--   1. desktop_auth_handoffs.expires_at had a default the migration lacked.
--   2. desktop_auth_handoffs_user_created_idx, created by 20261005000000, was
--      missing. The per-user rate limit on the handoff create endpoint scans it.
--
-- Safe to run on a database in either state: setting a default is idempotent,
-- and the index is created only if absent. See docs/database.md.

alter table public.desktop_auth_handoffs
  alter column expires_at set default (now() + interval '1 minute');

create index if not exists desktop_auth_handoffs_user_created_idx
  on public.desktop_auth_handoffs (user_id, created_at);
