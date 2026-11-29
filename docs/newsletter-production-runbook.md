# Runbook: newsletter migration in production

Applies `supabase/migrations/20261122000000_email_subscribers.sql` to the production Supabase project, then ships the newsletter code. Run the steps in order. Stop at any step whose check fails.

**Don't merge the newsletter PR until step 6.** Merging to `main` deploys to Production automatically, and the new code calls database functions that exist only once the migration has run. Deploying first would break the waitlist and newsletter signups until step 4.

Run steps 1 to 5 from a checkout of `feature/newsletter`, after the migrations PR (`chore/restore-entitlements-migrations`) is merged and `main` has been merged into this branch, so the checkout has both `20261121000000` and `20261122000000`:

```sh
git fetch origin
git switch feature/newsletter
git merge origin/main
```

## Before you start

- [ ] Pick a quiet time. The migration runs in seconds, but steps 4 to 6 should happen within a few minutes of each other.
- [ ] Log in to the CLI: `supabase login`. Check the repo is linked to production: `supabase projects list` marks the linked project.
- [ ] Have the database password ready. The CLI asks for it, or reads `SUPABASE_DB_PASSWORD`.
- [ ] Set the newsletter env vars in Vercel **Production**: `LOOPS_API_KEY`, `LOOPS_CONFIRM_TRANSACTIONAL_ID`, `LOOPS_NEWSLETTER_LIST_ID`, `LOOPS_WEBHOOK_SECRET`, `EMAIL_HASH_SECRET`, `CRON_SECRET`. See `docs/newsletter.md`.
- [ ] Finish the Loops setup in `docs/newsletter.md`, steps 1 to 7.

## 1. Back up

Write the backup **outside the repo**. The data dump contains every email address on the waitlist, so never commit it and never upload it anywhere public.

```sh
BK=~/deepcrated-backups/$(date +%Y-%m-%d)-pre-newsletter
mkdir -p "$BK" && chmod 700 "$BK"
supabase db dump --linked -f "$BK/schema.sql"
supabase db dump --linked --data-only -f "$BK/data.sql"
supabase db dump --linked --role-only -f "$BK/roles.sql"
```

Check that the three files exist and that `data.sql` contains `COPY public.waitlist` or `INSERT INTO public.waitlist`. These dumps cover your own schemas but not `auth.users`. Also check that Supabase's own backups are on, under Database > Backups.

## 2. Confirm that only the newsletter migration is pending

```sh
supabase migration list --linked
```

The **Local** and **Remote** columns must match on every row, except one: `20261122000000`, which appears under Local only.

- **Any version appears under Remote only:** stop. Don't run `migration repair` to hide it, and don't push. Production has a migration this repo doesn't, so find out where it came from before going on.
- **Any version other than `20261122000000` appears under Local only:** stop, and find out why it is pending before going on. The exception is `20261121000000_reconcile_production.sql`, if this is the first push since `chore/restore-entitlements-migrations` was merged: it is safe to apply in the same push, and `db push` then lists two migrations below.

Then preview what `db push` would do:

```sh
supabase db push --linked --dry-run
```

It must list `20261122000000_email_subscribers.sql`, and nothing else except `20261121000000_reconcile_production.sql` if it is still pending.

## 3. Record the waitlist count

```sql
select count(*) as waitlist_rows from public.waitlist;
```

Write the number down. Step 5 checks against it.

## 4. Apply the migration

```sh
supabase db push --linked
```

**If the CLI login or connection fails,** use the SQL editor instead:

1. Open the Supabase dashboard > SQL Editor.
2. Paste the whole file `supabase/migrations/20261122000000_email_subscribers.sql` and run it once.
3. Record it as applied, so the CLI doesn't try to run it again:

   ```sh
   supabase migration repair --status applied 20261122000000 --linked
   ```

If the SQL editor reports an error, the migration has been rolled back and nothing was applied. Don't run `migration repair`. Fix the cause and run the file again.

## 5. Verify

Run these in the SQL editor. Each states the expected result.

**The legacy row counts match the old table.** All three numbers must equal the count from step 3. If `waitlist_rows` has grown since then, someone signed up through the old code after the migration ran. Those rows are the difference, and step 6 copies them.

```sql
select
  (select count(*) from public.waitlist) as waitlist_rows,
  (select count(*) from public.email_consents where consent_version = 'legacy-waitlist-2026-10') as legacy_consents,
  (select count(*) from public.email_consent_log where event = 'legacy_import') as legacy_log_rows;
```

**Legacy rows are cloud-waitlist only and queued for Loops.** Expect `newsletter_consents = 0`, and `queued` equal to the number of waitlist rows with no `unsubscribed_at`:

```sql
select
  (select count(*) from public.email_consents c
     join public.email_subscribers s on s.id = c.subscriber_id
     where c.interest = 'newsletter') as newsletter_consents,
  (select count(*) from public.email_subscribers where loops_sync_needed) as queued,
  (select count(*) from public.waitlist where unsubscribed_at is null) as waitlist_active;
```

**RLS is on and there are no policies.** Expect six rows, all `rls = true`, and `policies = 0`:

```sql
select c.relname as table_name, c.relrowsecurity as rls
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in ('email_subscribers', 'email_consents', 'email_consent_log',
                    'email_confirmation_tokens', 'email_guard_events', 'loops_webhook_events');

select count(*) as policies from pg_policies
where schemaname = 'public'
  and tablename in ('email_subscribers', 'email_consents', 'email_consent_log',
                    'email_confirmation_tokens', 'email_guard_events', 'loops_webhook_events');
```

**anon and authenticated have no privileges.** Expect zero rows:

```sql
select r.role, t.table_name, p.priv
from (values ('anon'), ('authenticated')) r(role)
cross join (values ('email_subscribers'), ('email_consents'), ('email_consent_log'),
                   ('email_confirmation_tokens'), ('email_guard_events'), ('loops_webhook_events')) t(table_name)
cross join (values ('select'), ('insert'), ('update'), ('delete')) p(priv)
where has_table_privilege(r.role, 'public.' || t.table_name, p.priv)
union all
select r.role, f.fn, 'execute'
from (values ('anon'), ('authenticated')) r(role)
cross join (values ('public.newsletter_check_ip(text, int, int)'),
                   ('public.newsletter_request(text, text, text, text, text, text, text, text, text, timestamptz, int, int, int, int)'),
                   ('public.newsletter_confirm(text)'),
                   ('public.newsletter_mark_unsubscribed(text, text)'),
                   ('public.newsletter_prune()')) f(fn)
where has_function_privilege(r.role, f.fn, 'execute');
```

**The anon key is denied over the API.** Use the public anon key, never the service role key. Every line must print `401` (Postgres code `42501`, permission denied).

The function calls send real argument names, because with wrong arguments the API answers 404 whether or not access is allowed, and that would prove nothing. `newsletter_request` is covered by the privilege query above.

```sh
SB=https://<project-ref>.supabase.co
ANON=<anon key>
for t in email_subscribers email_consents email_consent_log email_confirmation_tokens email_guard_events loops_webhook_events; do
  printf '%s ' "$t"; curl -s -o /dev/null -w '%{http_code}\n' "$SB/rest/v1/$t?select=*&limit=1" -H "apikey: $ANON" -H "Authorization: Bearer $ANON"
done
H64=0000000000000000000000000000000000000000000000000000000000000000
rpc() { printf '%s ' "$1"; curl -s -o /dev/null -w '%{http_code}\n' -X POST "$SB/rest/v1/rpc/$1" \
  -H "apikey: $ANON" -H "Authorization: Bearer $ANON" -H 'Content-Type: application/json' -d "$2"; }
rpc newsletter_confirm "{\"p_token_hash\":\"$H64\"}"
rpc newsletter_prune '{}'
rpc newsletter_check_ip "{\"p_ip_hash\":\"$H64\",\"p_hour_limit\":5,\"p_day_limit\":20}"
rpc newsletter_mark_unsubscribed '{"p_email":"anon-check@example.com","p_reason":"spam_report"}'
```

Then confirm the last call created nothing. Expect `0`:

```sql
select count(*) from public.email_subscribers where email = 'anon-check@example.com';
```

**The migration is recorded.** `supabase migration list --linked` shows `20261122000000` under both Local and Remote.

## 6. Merge, deploy, then catch up

Right after step 5, merge the newsletter PR into `main`. That starts the Production deploy; wait for it to finish in Vercel. Until the new code is live, the old `/api/waitlist` still writes to `public.waitlist`, and those rows are not copied. After the deploy, check for them:

```sql
select count(*) as missed
from public.waitlist w
where not exists (select 1 from public.email_subscribers s where s.email = w.email);
```

If `missed` is above 0, run this once. It copies only the missed rows, with the same rules as the migration:

```sql
begin;
with missed as (
  select w.* from public.waitlist w
  where not exists (select 1 from public.email_subscribers s where s.email = w.email)
), subs as (
  insert into public.email_subscribers
      (email, status, dj_type, dj_software, unsubscribed_at, unsubscribe_reason, loops_sync_needed, sync_generation, created_at)
    select m.email,
           case when m.unsubscribed_at is null then 'active' else 'unsubscribed' end,
           m.dj_type, left(m.dj_software, 100), m.unsubscribed_at,
           case when m.unsubscribed_at is null then null else 'legacy' end,
           m.unsubscribed_at is null, 1, m.created_at
    from missed m
    on conflict (email) do nothing
    returning id, email
), cons as (
  insert into public.email_consents
      (subscriber_id, interest, status, consent_text, consent_version, source, requested_at, confirmed_at, withdrawn_at)
    select s.id, 'cloud_waitlist',
           case when m.unsubscribed_at is null then 'confirmed' else 'withdrawn' end,
           'Legacy: joined the cloud waitlist on the website before confirmation emails existed. '
             || 'The wording shown at the time was not recorded and the address was not confirmed by email. '
             || 'confirmed_at is the original signup time.',
           'legacy-waitlist-2026-10', left(coalesce(m.source, 'waitlist'), 32),
           m.created_at,
           case when m.unsubscribed_at is null then m.created_at else null end,
           m.unsubscribed_at
    from subs s join missed m on m.email = s.email
    returning subscriber_id, interest, consent_version, source
)
insert into public.email_consent_log (subscriber_id, interest, event, consent_version, source)
  select subscriber_id, interest, 'legacy_import', consent_version, source from cons;
commit;
```

Then run the first query of step 5 again. All three numbers must match.

## 7. Smoke test

1. Sign up at `/newsletter` with an address you control. One confirmation email should arrive.
2. Press Confirm. Check the contact is on the list in Loops with `interests=newsletter`.
3. Run the daily job once by hand:

   ```sh
   curl -H "Authorization: Bearer $CRON_SECRET" https://<site>/api/newsletter/sync
   ```

   Expect `"ok":true`, and a `pruned` object with the deletion counts.
4. Over the next days, check the legacy sync queue drains. It syncs 50 rows per daily run:

   ```sql
   select count(*) from public.email_subscribers where loops_sync_needed;
   ```

## Rolling back

The migration only adds tables and functions. It changes nothing that exists, apart from a comment on `public.waitlist`. To undo it, run the `drop` statements in the migration's header, in order, then `supabase migration repair --status reverted 20261122000000 --linked`.

Rolling back deletes every consent record collected since the migration. Take a fresh data dump (step 1) first. Before you roll back the database, roll back the code: the newsletter endpoints call the functions the rollback drops.
