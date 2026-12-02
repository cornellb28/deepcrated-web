# Database notes

All schema changes go through `supabase/migrations/` in this repo. These notes cover objects in production that the migrations don't create.

## `public.rls_auto_enable()`

An event-trigger function that turns on row level security for every new table in `public`. It comes from Supabase's automatic RLS setting for the project, not from a migration in this repo, so it appears in a production schema dump but not on a database rebuilt from the migrations.

- It doesn't replace explicit RLS. Every migration that creates a table must still run `alter table ... enable row level security`, because a local or fresh database doesn't have the function.
- `anon` and `authenticated` hold EXECUTE on it by Supabase's default grants. That's harmless: an event-trigger function can't be called directly.
- Don't drop it from a migration. Turn the setting off in the dashboard if it's ever unwanted.

## `public.subscriptions`

A table in production that no migration in this repo creates. It is left in place on purpose. The entitlement record is `public.entitlements`.

## Drift found on 2026-11-28

A schema-only comparison of production with a replay of the migrations found two hand-made changes on `desktop_auth_handoffs`: a default on `expires_at` and a missing index. Migration `20261121000000_reconcile_production.sql` brings both into the history.
