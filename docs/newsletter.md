# Email newsletter and cloud waitlist

DeepCrated's email signups use double opt-in. Supabase is the source of truth for subscribers and consent. Loops sends the email and mirrors what Supabase has decided.

Code: `lib/newsletter/*`, `app/api/newsletter/*`, `app/api/waitlist/route.ts`, `app/newsletter/*`.
Schema: `supabase/migrations/20261122000000_email_subscribers.sql` and `20261201000000_newsletter_pending_answers.sql` (waitlist answers stay on the confirmation link until it is confirmed).
Tests: `node --test tests/newsletter.test.mts`.

## How it works

1. **Sign up** (`/newsletter` or `/waitlist`). The visitor ticks an unticked consent box and submits.
   - The endpoint always answers `200 {"ok":true}`, and the real work runs after the response.
   - The work is: database rate limits, then the consent is stored as **pending** with its wording and version, then a single-use token is created (only its SHA-256 is stored), then Loops sends the confirmation email.
2. **Confirm** (`/newsletter/confirm?token=…`). The page shows a button and does not confirm on load, because mail scanners open links.
   - The token works once, for 24 hours. A newer signup or an unsubscribe revokes it.
   - On confirm, Supabase marks the consent confirmed. Then Loops is updated: the contact is added to the list with its `interests` and `source`.
   - If Loops fails, the visitor still sees success and the daily job retries.
3. **Unsubscribe** happens in Loops. Its webhook tells Supabase.
   - Unsubscribing is global: it withdraws every interest and revokes pending links.
   - A hard bounce or spam report blocks the address permanently.
   - After a voluntary unsubscribe, the person can only come back through a fresh signup and confirmation.
4. **Daily job** (Vercel Cron, `GET /api/newsletter/sync`) does four things:
   - deletes old rows (the retention cleanup, below);
   - retries failed Loops syncs;
   - finds unsubscribes whose webhook was missed;
   - logs a warning at 80% of the confirmation cap.

   The cleanup runs first and needs only the database. It still runs when the Loops variables are missing, and a cleanup failure doesn't stop the Loops work. Either problem makes the run return 500, so it shows as a failed cron run.

   **`CRON_SECRET` must be set in Production.** Without it the route refuses every call, including Vercel's, and nothing runs, not even the cleanup the privacy policy promises.

The server never sends `subscribed: true` for a contact that Loops reports as unsubscribed. The only exception is an address that unsubscribed earlier and has since confirmed a fresh opt-in.

No marketing email is sent from code. Newsletters and launch emails are sent from the Loops dashboard to the list.

## Retention cleanup (`newsletter_prune`)

The privacy policy's retention periods depend on this. Each row is gone within a day of its limit, because the job runs daily.

| What | Deleted |
|---|---|
| Rate-limit records (hashed IP and email) | once 30 days old, so kept up to 31 days |
| Sign-ups never confirmed: the pending consent, its links and its "requested" history | 30 days after the last request. This also covers a second interest the person never confirmed, and a re-signup after unsubscribing |
| Subscribers left with no consent at all | in the same run |
| Processed webhook ids | after 30 days |
| Confirmation links | 30 days after they expire |

Unsubscribed and blocked addresses are kept. They are how an unsubscribe is honored. The run logs `[newsletter] pruned` with the counts and returns them in the JSON response.

## Limits (`lib/newsletter/config.ts`)

| Limit | Value |
|---|---|
| Signups per IP | 5 per hour, 20 per day |
| Confirmation emails per address | 3 per 24 hours |
| Confirmation emails, all addresses | 1,000 per rolling 30 days, warning logged at 800. This leaves 3,000 of the Loops free plan's 4,000 sends for newsletters |

When a limit is hit, the visitor sees the same response and no email is sent.

## Loops setup (once per Loops team)

Use a separate Loops team for Preview and local. Loops has no sandbox.

1. **API key:** Settings > API. Put it in `LOOPS_API_KEY`.
2. **Mailing list:** Audience > Lists. Create one list (for example "DeepCrated") and put its ID in `LOOPS_NEWSLETTER_LIST_ID`.
3. **Contact property:** Audience > Properties. Add a **string** property named `interests`. Its value is comma-separated, `newsletter` and/or `cloud_waitlist`. Add a second **string** property named `djSoftware`: one of `Serato`, `Rekordbox`, `Traktor`, `Virtual DJ`, `Other`, set only for waitlist signups that answered "What do you DJ with?". `source` is a standard Loops field and should already be there; check it under Audience > Properties.
   - Loops says properties must exist before the API uses them.
   - It does not document what happens if one is missing.
4. **Transactional email:** Transactional. Create and publish "Confirm your subscription".
   - It must use the data variables `confirmUrl` (the button link) and `topic`. `topic` is either "the DeepCrated newsletter" or "the DeepCrated cloud waitlist".
   - Put its ID in `LOOPS_CONFIRM_TRANSACTIONAL_ID`.
   - Transactional emails go even to unsubscribed contacts, so the server decides who gets one.
5. **Webhook:** Settings > Webhooks. Endpoint `https://<site>/api/newsletter/loops-webhook`.
   - Events: `contact.unsubscribed`, `contact.mailingList.unsubscribed`, `email.hardBounced`, `email.spamReported`.
   - Put the signing secret (`whsec_…`) in `LOOPS_WEBHOOK_SECRET`.
   - Loops allows only one webhook endpoint per team.
   - If your plan has no webhooks, the daily job still catches unsubscribes, within a day.
6. **Unsubscribe page (optional):** if Loops lets you set a redirect after unsubscribing, use `https://<site>/newsletter/unsubscribed`. (Not verified.)
7. **Segments, and who a campaign goes to:** Audience > Segments. Create two segments on the `interests` property:
   - "Newsletter": `interests` contains `newsletter`;
   - "Cloud waitlist": `interests` contains `cloud_waitlist`.

   `contains` is safe here because neither value contains the other. (Check that Loops offers `contains` for string properties; if not, use one boolean property per interest instead and update `syncSubscriber`.)

   **Send every campaign to the right segment. Never send a campaign to the whole audience, or to the list without a segment.**
   - Newsletters go to "Newsletter". Launch emails go to "Cloud waitlist".
   - Legacy waitlist contacts are on the list and subscribed in Loops, but they never agreed to the newsletter.
   - Contacts added to Loops before this system existed may not be in Supabase at all.

8. **Footer address:** TODO(email-footer). Loops requires a physical postal address in the email footer (Settings > Sending). It isn't set yet. Decide which address to use before sending any newsletter.

## Environment variables

These are server only and set per environment. See `.env.local.example`.

| Variable | Purpose |
|---|---|
| `LOOPS_API_KEY` | Loops API |
| `LOOPS_CONFIRM_TRANSACTIONAL_ID` | The confirmation email |
| `LOOPS_NEWSLETTER_LIST_ID` | The one list |
| `LOOPS_WEBHOOK_SECRET` | Verifies Loops webhooks |
| `EMAIL_HASH_SECRET` | Keys the IP and email HMACs in the rate-limit table (`openssl rand -base64 32`) |
| `CRON_SECRET` | Vercel Cron's bearer token for `/api/newsletter/sync` |

If any of the first five (plus the Supabase variables) is missing, signups still get the normal response, but nothing is stored or sent. The server logs `[newsletter] not_configured`.

## Production

To apply the migration in production, follow [newsletter-production-runbook.md](newsletter-production-runbook.md).

## Integration test against a real Supabase

`npm run test:newsletter:integration` runs the migrations and `lib/newsletter/service.ts` against a real Postgres and PostgREST. Loops is faked, so nothing is sent.

**It wipes the target database.** Use a throwaway project, or a local stack started with `supabase start`, which needs Docker. The script refuses to run when:
- the target is the project this repo is linked to, or the one in `.env.local`;
- the target has any auth users or entitlements;
- `NEWSLETTER_IT_CONFIRM_WIPE` isn't set to the target's project ref.

Set these variables in your shell, not in `.env.local`:

| Variable | Value |
|---|---|
| `NEWSLETTER_IT_SUPABASE_URL` | `https://<ref>.supabase.co` |
| `NEWSLETTER_IT_SERVICE_ROLE_KEY` | the throwaway project's service role key |
| `NEWSLETTER_IT_ANON_KEY` | the throwaway project's anon key |
| `NEWSLETTER_IT_DB_URL` | the **session pooler** connection string (Connect > Session pooler), percent-encoded. The direct host is IPv6 only. |
| `NEWSLETTER_IT_CONFIRM_WIPE` | `<ref>` |

What the script does:
1. Resets the database to the migration before the newsletter one.
2. Seeds five `waitlist` rows.
3. Pushes the newsletter migration and any after it, so the legacy copy runs on real rows.
4. Checks:
   - the legacy counts;
   - that the anon key is denied;
   - subscribe and confirm, and that each link works only once (including 5 parallel clicks);
   - expired and revoked links;
   - the IP and per-address limits;
   - unsubscribe, resubscribe and blocking, through signed webhooks;
   - that waitlist answers count only once their own link is confirmed;
   - the store queries;
   - the daily job;
   - the 30-day cleanup.

## Testing against Loops

There's no test mode. Use a separate Loops team, or an address you control, with the steps below. Loops accepts `@example.com` and `@test.com` addresses but delivers nothing to them. That checks the API call but not the email.

1. Apply the migration to a non-production Supabase project.
2. Set the env vars for that environment, then run the site.
3. Sign up at `/newsletter` with an address you control. Check that:
   - one email arrives;
   - `email_consents.status` is `pending`.
4. Open the link and press Confirm. Check that:
   - the consent is now `confirmed`;
   - the contact is on the list in Loops, with `interests`.
5. Unsubscribe from the email footer. Check that:
   - `email_subscribers.status` becomes `unsubscribed` (from the webhook);
   - signing up again sends a new confirmation, and only confirming it resubscribes.
6. Run the job by hand: `curl -H "Authorization: Bearer $CRON_SECRET" https://<site>/api/newsletter/sync`.

## Existing waitlist rows

The migration copies `public.waitlist` into the new tables as **confirmed `cloud_waitlist` only**, with a "Legacy" consent note. They are not subscribed to the newsletter. Each one is queued for the daily job, which then does one of two things:

- adds the contact to the list with `interests=cloud_waitlist` (the property is overwritten with exactly that);
- or, if Loops already has the contact as unsubscribed, records the unsubscribe in Supabase.

The job syncs 50 queued rows per run, so a backlog of N legacy rows takes about N/50 days. Don't send a launch email to the "Cloud waitlist" segment until the queue is empty. Check with `select count(*) from email_subscribers where loops_sync_needed;`.

`public.waitlist` is kept, but nothing writes to it any more.
