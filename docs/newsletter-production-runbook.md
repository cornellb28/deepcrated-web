# Runbook: newsletter migration in production

Applies `supabase/migrations/20261122000000_email_subscribers.sql` and `20261201000000_newsletter_pending_answers.sql` to the production Supabase project, then ships the newsletter code. Run the steps in order. Stop at any step whose check fails.

**Don't merge the newsletter PR until step 6.** Merging to `main` deploys to Production automatically, and the new code calls database functions that exist only once the migration has run. Deploying first would break the waitlist and newsletter signups until step 4.

Run steps 1 to 5 from a checkout of `feature/newsletter`, after the migrations PR (`chore/restore-entitlements-migrations`) is merged and `main` has been merged into this branch, so the checkout has `20261121000000`, `20261122000000` and `20261201000000` (the last comes with `feature/newsletter-form-polish`, so merge that in first too):

```sh
git fetch origin
git switch feature/newsletter
git merge origin/main
```

## Before you merge

Tick all of these before step 4. Details for each are in `docs/newsletter.md`.

### Vercel Production environment variables

Names only; never paste values into a ticket or chat. All are server-only except the two `NEXT_PUBLIC_` ones.

- [ ] `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (already set for the rest of the site)
- [ ] `NEXT_PUBLIC_SITE_URL`: the custom domain with `https://`. Without it, confirmation links use the deployment's generated `*.vercel.app` hostname.
- [ ] `EMAIL_HASH_SECRET`: 32+ random bytes
- [ ] `LOOPS_API_KEY`
- [ ] `LOOPS_CONFIRM_TRANSACTIONAL_ID`
- [ ] `LOOPS_NEWSLETTER_LIST_ID`
- [ ] `LOOPS_WEBHOOK_SECRET`
- [ ] `CRON_SECRET`: without it the daily job gets 401 and never runs

Check them without printing any value:

```sh
vercel env pull --environment=production .env.production.local
npm run newsletter:preflight -- .env.production.local
rm .env.production.local
```

Every line must say `OK`. `EMPTY` usually means a Sensitive variable, which `vercel env pull` can't read: check that one in the dashboard instead. If any of the first six is missing, `/api/waitlist` and `/api/newsletter/subscribe` answer 503 to every visitor, and the logs show `[newsletter] not_configured` with the variable's name.

### Loops setup

The code uses these exact strings.

- [ ] **Mailing list** created. Its ID is in `LOOPS_NEWSLETTER_LIST_ID`.
- [ ] **Contact property** `interests`, type string. The code writes `newsletter`, `cloud_waitlist`, or both, comma-separated. It also writes `source` (`newsletter`, `waitlist` or `welcome`), which is a standard Loops contact field: check it exists under Audience > Properties.
- [ ] **Contact property** `djSoftware`, type string. Waitlist signups only, when given: exactly one of `Serato`, `Rekordbox`, `Traktor`, `Virtual DJ`, `Other`. Old waitlist rows with free text are sent as `Other` unless they name one of the four.
- [ ] **Transactional email** "Confirm your subscription", **published**, ID in `LOOPS_CONFIRM_TRANSACTIONAL_ID`. It uses the data variables `confirmUrl` (the button link) and `topic`. `topic` is `the DeepCrated newsletter` or `the DeepCrated cloud waitlist`.
- [ ] **Webhook** endpoint `https://<site>/api/newsletter/loops-webhook`, subscribed to `contact.unsubscribed`, `contact.mailingList.unsubscribed`, `email.hardBounced` and `email.spamReported`. Its signing secret is in `LOOPS_WEBHOOK_SECRET`.
- [ ] **Segments** "Newsletter" (`interests` contains `newsletter`) and "Cloud waitlist" (`interests` contains `cloud_waitlist`). Never send a campaign to the whole audience.
- [ ] **Footer postal address** (Settings > Sending): still `TODO(email-footer)` in `docs/newsletter.md`. Needed before any newsletter goes out, not before the merge.

### Placeholders still in the privacy draft

None are in the newsletter pages or the docs. In `lib/privacy-policy.tsx`:

| Line | Placeholder |
|---|---|
| 37 | `TODO(legal)`: Terms of Service still need to be written |
| 88 | `TODO(legal)`: restore the app update-check description once the desktop updater is configured |
| 100 | `TODO(legal)`: re-check both 2.6 paragraphs (local wifi sync, cloud sync) against the released apps |
| 118 | `TODO(legal)`: newsletter and waitlist wording, owner-approved but the policy is still unreviewed; update `POLICY_CONFIG.lastUpdated` if it ships on a later date |
| 125 | `TODO(legal)`: AI features section is a draft of a planned design (hidden) |
| 134 | Hidden: `[CONFIRM: AI provider name]`, `[CONFIRM: verify against the provider's current API terms]`, `[CONFIRM: provider retention period]` |
| 143 | `TODO(legal)`: cloud sync identifiers section is a draft of a planned design |
| 195 | `[CONFIRM: Supabase storage region]` |
| 202 | Hidden: `[CONFIRM: AI provider name]` |
| 237 | `TODO(legal)`: draft retention periods (14 / 60 / 60 days); the cloud retention pipeline isn't built |
| 248 | `[CONFIRM: backup retention]` |
| 252 | `[CONFIRM: server log retention]` |
| 282 | `[CONFIRM: ...]` regions for Supabase, Vercel, Backblaze B2, Loops and Stripe |
| 283 | Hidden: `[CONFIRM: AI provider region]` |
| 284 | `[CONFIRM: transfer statement, once the regions above are confirmed]` |
| 295 | `[CONFIRM: TODO(legal): add jurisdiction-specific sections (California, Texas, EU/UK) after legal review]` |

"Hidden" rows are left off the page while `showAiFeaturesSection` is `false`.

Before the policy ships: check that `privacy@deepcrated.com` receives mail.

Also `app/waitlist/page.tsx:29` and `components/LoginForm.tsx:171`: `TODO(legal)`: add a Terms of Service link once that page exists.

### Production test with your own address

This needs the new code live, so run it **right after the deploy in step 6**, before the signup is linked or announced anywhere. If any check fails, roll back the code (see Rolling back).

1. [ ] Sign up at `https://<site>/newsletter` with your own address. Exactly one "Confirm your subscription" email arrives, and its button points at `https://<site>/newsletter/confirm?token=…` on your custom domain.
2. [ ] Open the link and press Confirm. The page says you're subscribed.
3. [ ] In Loops, find the contact: it is subscribed, on the mailing list, has `interests` = `newsletter`, and appears in the "Newsletter" segment (not "Cloud waitlist").
4. [ ] Unsubscribe with the link in a Loops email footer.
5. [ ] Within a minute, check it synced back. Expect `unsubscribed`, and the consent `withdrawn`:

   ```sql
   select s.status, c.interest, c.status as consent
   from public.email_subscribers s join public.email_consents c on c.subscriber_id = s.id
   where s.email = '<your address>';
   ```

   If it still says `active`, the webhook isn't reaching the site: check the endpoint URL and `LOOPS_WEBHOOK_SECRET`.

## Before you start

- [ ] Pick a quiet time. The migration runs in seconds, but steps 4 to 6 should happen within a few minutes of each other.
- [ ] Log in to the CLI: `supabase login`. Check the repo is linked to production: `supabase projects list` marks the linked project.
- [ ] Have the database password ready. The CLI asks for it, or reads `SUPABASE_DB_PASSWORD`.
- [ ] Everything in **Before you merge** above is ticked, apart from the production test.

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

## 2. Confirm that only the newsletter migrations are pending

```sh
supabase migration list --linked
```

The **Local** and **Remote** columns must match on every row, except two: `20261122000000` and `20261201000000`, which appear under Local only.

- **Any version appears under Remote only:** stop. Don't run `migration repair` to hide it, and don't push. Production has a migration this repo doesn't, so find out where it came from before going on.
- **Any version other than those two appears under Local only:** stop, and find out why it is pending before going on. The exception is `20261121000000_reconcile_production.sql`, if this is the first push since `chore/restore-entitlements-migrations` was merged: it is safe to apply in the same push, and `db push` then lists three migrations below.

Then preview what `db push` would do:

```sh
supabase db push --linked --dry-run
```

It must list `20261122000000_email_subscribers.sql` and `20261201000000_newsletter_pending_answers.sql`, and nothing else except `20261121000000_reconcile_production.sql` if it is still pending.

## 3. Record the waitlist count

```sql
select count(*) as waitlist_rows from public.waitlist;
```

Write the number down. Step 5 checks against it.

## 4. Apply the migrations

```sh
supabase db push --linked
```

**If the CLI login or connection fails,** use the SQL editor instead:

1. Open the Supabase dashboard > SQL Editor.
2. Paste the whole file `supabase/migrations/20261122000000_email_subscribers.sql` and run it once. Then do the same with `20261201000000_newsletter_pending_answers.sql`.
3. Record both as applied, so the CLI doesn't try to run them again:

   ```sh
   supabase migration repair --status applied 20261122000000 20261201000000 --linked
   ```

If the SQL editor reports an error, that file has been rolled back and none of it was applied. Don't run `migration repair`. Fix the cause and run the file again.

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

**The migrations are recorded.** `supabase migration list --linked` shows `20261122000000` and `20261201000000` under both Local and Remote.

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

1. Run the **Production test with your own address** from Before you merge.
2. Run the daily job once by hand:

   ```sh
   curl -H "Authorization: Bearer $CRON_SECRET" https://<site>/api/newsletter/sync
   ```

   Expect `"ok":true`, and a `pruned` object with the deletion counts.
3. Over the next days, check the legacy sync queue drains. It syncs 50 rows per daily run:

   ```sql
   select count(*) from public.email_subscribers where loops_sync_needed;
   ```

## Rolling back

To undo only `20261201000000`, follow the rollback note in its header.

Together the two migrations only add tables, columns and functions. They change nothing that exists, apart from a comment on `public.waitlist`. To undo both, run the `drop` statements in `20261122000000`'s header, in order (they also remove what `20261201000000` added), then `supabase migration repair --status reverted 20261122000000 20261201000000 --linked`.

Rolling back deletes every consent record collected since the migration. Take a fresh data dump (step 1) first. Before you roll back the database, roll back the code: the newsletter endpoints call the functions the rollback drops.
