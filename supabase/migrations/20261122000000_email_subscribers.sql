-- Email newsletter and cloud waitlist: subscribers, consent, double opt-in.
-- See lib/newsletter/* and app/api/newsletter/*.
--
-- Supabase is the source of truth for who agreed to what. Loops (the email
-- provider) is a mirror that the server keeps in step; it is never trusted to
-- turn an unsubscribe back into a subscription.
--
-- Service role only: RLS is enabled with NO policies on every table, and table
-- privileges are revoked from anon/authenticated as a second lock. Functions
-- are revoked from public/anon/authenticated and granted to service_role.
--
-- Model
--   email_subscribers         one row per address. status is global:
--                             active | unsubscribed | blocked.
--                             blocked = hard bounce or spam report; permanent.
--   email_consents            one row per address per interest (newsletter,
--                             cloud_waitlist), with the exact wording and
--                             version the person agreed to.
--   email_consent_log         append-only history of requests, confirmations,
--                             withdrawals and blocks.
--   email_confirmation_tokens SHA-256 of the emailed token only. 24 h expiry,
--                             single use, revoked by a newer request or by an
--                             unsubscribe.
--   email_guard_events        database-backed rate limits and send counter.
--                             IP and email are stored only as HMACs.
--   loops_webhook_events      processed Loops webhook ids (idempotency).
--
-- The existing public.waitlist table is kept, unchanged apart from a comment.
-- Its rows are copied below as legacy, confirmed cloud_waitlist consents.
--
-- ── Roll back ────────────────────────────────────────────────────────────
-- Additive only. To undo, run in this order:
--   drop function if exists public.newsletter_check_ip(text, int, int);
--   drop function if exists public.newsletter_request(text, text, text, text, text, text, text, text, text, timestamptz, int, int, int, int);
--   drop function if exists public.newsletter_confirm(text);
--   drop function if exists public.newsletter_mark_unsubscribed(text, text);
--   drop function if exists public.newsletter_prune();
--   drop table if exists public.loops_webhook_events;
--   drop table if exists public.email_guard_events;
--   drop table if exists public.email_confirmation_tokens;
--   drop table if exists public.email_consent_log;
--   drop table if exists public.email_consents;
--   drop table if exists public.email_subscribers;
--   comment on table public.waitlist is null;
-- then `supabase migration repair --status reverted 20261122000000`.
-- public.waitlist is untouched, so no waitlist data is lost by rolling back.
-- Unsubscribes recorded only in the new tables WOULD be lost: export them first.

create table public.email_subscribers (
  id                  uuid primary key default gen_random_uuid(),
  email               text not null,
  status              text not null default 'active'
                        check (status in ('active', 'unsubscribed', 'blocked')),
  dj_type             text check (dj_type in ('bedroom', 'working', 'professional', 'veteran', 'collector')),
  dj_software         text check (char_length(dj_software) <= 100),
  -- The most recent unsubscribe or block, kept after a re-subscribe as history.
  unsubscribed_at     timestamptz,
  unsubscribe_reason  text check (unsubscribe_reason in
                        ('loops_unsubscribe', 'list_unsubscribe', 'hard_bounce', 'spam_report', 'reconcile', 'legacy')),
  -- Set when an unsubscribed address confirms a fresh opt-in. It is the ONLY
  -- thing that lets the server send subscribed:true for a contact Loops has
  -- unsubscribed. Cleared once Loops is updated.
  pending_resubscribe boolean not null default false,
  -- Loops mirror state. sync_generation changes every time a sync is needed,
  -- so a slow sync cannot clear a newer request.
  loops_sync_needed   boolean not null default false,
  sync_generation     bigint not null default 0,
  loops_sync_attempts int not null default 0,
  loops_last_error    text check (char_length(loops_last_error) <= 64),
  loops_synced_at     timestamptz,
  loops_checked_at    timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint email_subscribers_email_lowercase check (email = lower(email)),
  constraint email_subscribers_email_length check (char_length(email) <= 254)
);

create unique index email_subscribers_email_key on public.email_subscribers (email);
create index email_subscribers_sync_idx on public.email_subscribers (updated_at) where loops_sync_needed;
create index email_subscribers_checked_idx on public.email_subscribers (loops_checked_at nulls first) where status = 'active';

create table public.email_consents (
  id              uuid primary key default gen_random_uuid(),
  subscriber_id   uuid not null references public.email_subscribers (id) on delete cascade,
  interest        text not null check (interest in ('newsletter', 'cloud_waitlist')),
  status          text not null check (status in ('pending', 'confirmed', 'withdrawn')),
  consent_text    text not null check (char_length(consent_text) <= 500),
  consent_version text not null check (char_length(consent_version) <= 64),
  source          text not null check (char_length(source) <= 32),
  requested_at    timestamptz not null default now(),
  confirmed_at    timestamptz,
  withdrawn_at    timestamptz,
  constraint email_consents_one_per_interest unique (subscriber_id, interest)
);

create table public.email_consent_log (
  id              bigint generated always as identity primary key,
  subscriber_id   uuid not null references public.email_subscribers (id) on delete cascade,
  interest        text check (interest in ('newsletter', 'cloud_waitlist')),
  event           text not null check (event in ('requested', 'confirmed', 'withdrawn', 'blocked', 'legacy_import')),
  consent_text    text,
  consent_version text,
  source          text,
  reason          text,
  created_at      timestamptz not null default now()
);

create index email_consent_log_subscriber_idx on public.email_consent_log (subscriber_id, created_at);

create table public.email_confirmation_tokens (
  id         uuid primary key default gen_random_uuid(),
  consent_id uuid not null references public.email_consents (id) on delete cascade,
  token_hash text not null check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  used_at    timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create unique index email_confirmation_tokens_hash_key on public.email_confirmation_tokens (token_hash);
create index email_confirmation_tokens_consent_idx on public.email_confirmation_tokens (consent_id);

create table public.email_guard_events (
  id         bigint generated always as identity primary key,
  kind       text not null check (kind in ('signup_attempt', 'confirmation_sent')),
  ip_hash    text check (ip_hash ~ '^[0-9a-f]{64}$'),
  email_hash text check (email_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);

create index email_guard_events_ip_idx on public.email_guard_events (ip_hash, created_at) where kind = 'signup_attempt';
create index email_guard_events_email_idx on public.email_guard_events (email_hash, created_at) where kind = 'confirmation_sent';
create index email_guard_events_kind_created_idx on public.email_guard_events (kind, created_at);

create table public.loops_webhook_events (
  webhook_id  text primary key check (char_length(webhook_id) <= 128),
  event_type  text not null check (char_length(event_type) <= 64),
  received_at timestamptz not null default now()
);

create index loops_webhook_events_received_idx on public.loops_webhook_events (received_at);

alter table public.email_subscribers enable row level security;
alter table public.email_consents enable row level security;
alter table public.email_consent_log enable row level security;
alter table public.email_confirmation_tokens enable row level security;
alter table public.email_guard_events enable row level security;
alter table public.loops_webhook_events enable row level security;

revoke all on table public.email_subscribers from anon, authenticated;
revoke all on table public.email_consents from anon, authenticated;
revoke all on table public.email_consent_log from anon, authenticated;
revoke all on table public.email_confirmation_tokens from anon, authenticated;
revoke all on table public.email_guard_events from anon, authenticated;
revoke all on table public.loops_webhook_events from anon, authenticated;

-- ── newsletter_check_ip ──────────────────────────────────────────────────
-- Signup attempts per IP (HMAC). Records the attempt and returns true when it
-- is under both limits; returns false and records nothing when it is not, so
-- a flood cannot grow the table past the daily limit per IP.
create or replace function public.newsletter_check_ip(
  p_ip_hash    text,
  p_hour_limit int,
  p_day_limit  int
) returns boolean
language plpgsql
set search_path = public
as $$
declare
  v_hour int;
  v_day  int;
begin
  perform pg_advisory_xact_lock(hashtextextended('newsletter_ip:' || p_ip_hash, 0));
  select count(*) filter (where g.created_at > now() - interval '1 hour'), count(*)
    into v_hour, v_day
    from public.email_guard_events g
    where g.kind = 'signup_attempt' and g.ip_hash = p_ip_hash and g.created_at > now() - interval '1 day';
  if v_hour >= p_hour_limit or v_day >= p_day_limit then
    return false;
  end if;
  insert into public.email_guard_events (kind, ip_hash) values ('signup_attempt', p_ip_hash);
  return true;
end;
$$;

-- ── newsletter_request ───────────────────────────────────────────────────
-- A signup for one interest. In one transaction:
--   blocked address                 -> 'blocked', nothing else
--   already confirmed (and active)  -> 'already_confirmed', nothing else
--   otherwise the consent becomes pending with this wording and version, then
--   the send guard runs (global cap first, then per email):
--     over a limit                  -> 'global_capped' | 'email_limited', no token
--     under                         -> older unused tokens are revoked, a new
--                                      token hash is stored, the send is
--                                      counted, and 'send' + the token id.
-- A voluntarily unsubscribed address may request again: that is the fresh
-- double opt-in. It only counts once the emailed link is confirmed.
-- sends_30d is the global count INCLUDING this send, for the 80% warning.
create or replace function public.newsletter_request(
  p_email                 text,
  p_email_hash            text,
  p_interest              text,
  p_consent_text          text,
  p_consent_version       text,
  p_source                text,
  p_dj_type               text,
  p_dj_software           text,
  p_token_hash            text,
  p_token_expires_at      timestamptz,
  p_email_limit           int,
  p_email_window_seconds  int,
  p_global_cap            int,
  p_global_window_seconds int
) returns table (result text, token_id uuid, sends_30d int)
language plpgsql
set search_path = public
as $$
#variable_conflict use_column
declare
  v_sub     public.email_subscribers%rowtype;
  v_consent public.email_consents%rowtype;
  v_global  int;
  v_email   int;
  v_token   uuid;
begin
  insert into public.email_subscribers (email) values (p_email) on conflict (email) do nothing;
  select * into v_sub from public.email_subscribers s where s.email = p_email for update;

  if v_sub.status = 'blocked' then
    return query select 'blocked'::text, null::uuid, null::int;
    return;
  end if;

  update public.email_subscribers s
    set dj_type = coalesce(p_dj_type, s.dj_type),
        dj_software = coalesce(p_dj_software, s.dj_software),
        updated_at = now()
    where s.id = v_sub.id;

  select * into v_consent from public.email_consents c
    where c.subscriber_id = v_sub.id and c.interest = p_interest for update;
  if found and v_consent.status = 'confirmed' and v_sub.status = 'active' then
    return query select 'already_confirmed'::text, null::uuid, null::int;
    return;
  end if;

  insert into public.email_consents as c
      (subscriber_id, interest, status, consent_text, consent_version, source, requested_at)
    values (v_sub.id, p_interest, 'pending', p_consent_text, p_consent_version, p_source, now())
    on conflict (subscriber_id, interest) do update
      set status = 'pending',
          consent_text = excluded.consent_text,
          consent_version = excluded.consent_version,
          source = excluded.source,
          requested_at = now(),
          confirmed_at = null,
          withdrawn_at = null
    returning * into v_consent;

  insert into public.email_consent_log (subscriber_id, interest, event, consent_text, consent_version, source)
    values (v_sub.id, p_interest, 'requested', p_consent_text, p_consent_version, p_source);

  -- One lock for the whole send guard, so the global cap cannot be overshot by
  -- parallel signups.
  perform pg_advisory_xact_lock(hashtextextended('newsletter_send_guard', 0));

  select count(*) into v_global from public.email_guard_events g
    where g.kind = 'confirmation_sent'
      and g.created_at > now() - make_interval(secs => p_global_window_seconds);
  if v_global >= p_global_cap then
    return query select 'global_capped'::text, null::uuid, v_global;
    return;
  end if;

  select count(*) into v_email from public.email_guard_events g
    where g.kind = 'confirmation_sent' and g.email_hash = p_email_hash
      and g.created_at > now() - make_interval(secs => p_email_window_seconds);
  if v_email >= p_email_limit then
    return query select 'email_limited'::text, null::uuid, v_global;
    return;
  end if;

  update public.email_confirmation_tokens t
    set revoked_at = now()
    where t.consent_id = v_consent.id and t.used_at is null and t.revoked_at is null;

  insert into public.email_confirmation_tokens (consent_id, token_hash, expires_at)
    values (v_consent.id, p_token_hash, p_token_expires_at)
    returning id into v_token;

  insert into public.email_guard_events (kind, email_hash) values ('confirmation_sent', p_email_hash);

  return query select 'send'::text, v_token, v_global + 1;
end;
$$;

-- ── newsletter_confirm ───────────────────────────────────────────────────
-- Uses a token exactly once. The token row is claimed with a single
-- UPDATE ... WHERE used_at IS NULL AND revoked_at IS NULL AND expires_at > now(),
-- so two parallel clicks cannot both succeed.
-- Results: confirmed | already_confirmed | used | expired | invalid | blocked.
-- 'expired' covers revoked tokens (a newer request, or an unsubscribe after
-- the link was sent). On 'confirmed' the subscriber becomes active, is queued
-- for a Loops sync, and pending_resubscribe is set if it was unsubscribed.
create or replace function public.newsletter_confirm(p_token_hash text)
returns table (result text, interest text, subscriber_id uuid)
language plpgsql
set search_path = public
as $$
#variable_conflict use_column
declare
  v_consent_id uuid;
  v_sub        public.email_subscribers%rowtype;
  v_tok        public.email_confirmation_tokens%rowtype;
  v_consent    public.email_consents%rowtype;
begin
  select t.consent_id into v_consent_id from public.email_confirmation_tokens t where t.token_hash = p_token_hash;
  if not found then
    return query select 'invalid'::text, null::text, null::uuid;
    return;
  end if;

  -- Lock the subscriber first (same order as newsletter_request) to avoid a
  -- deadlock with a parallel signup for the same address.
  select s.* into v_sub from public.email_subscribers s
    join public.email_consents c on c.subscriber_id = s.id
    where c.id = v_consent_id
    for update of s;

  -- A block revokes every link, so check it before the token: the person is
  -- told the address is blocked, not that the link expired.
  if v_sub.status = 'blocked' then
    return query select 'blocked'::text,
      (select c.interest from public.email_consents c where c.id = v_consent_id), null::uuid;
    return;
  end if;

  update public.email_confirmation_tokens t
    set used_at = now()
    where t.token_hash = p_token_hash and t.used_at is null and t.revoked_at is null and t.expires_at > now()
    returning * into v_tok;

  select * into v_consent from public.email_consents c where c.id = v_consent_id for update;

  if v_tok.id is null then
    select * into v_tok from public.email_confirmation_tokens t where t.token_hash = p_token_hash;
    if v_tok.used_at is not null then
      if v_consent.status = 'confirmed' and v_sub.status = 'active' then
        return query select 'already_confirmed'::text, v_consent.interest, v_sub.id;
      else
        return query select 'used'::text, v_consent.interest, null::uuid;
      end if;
    else
      return query select 'expired'::text, v_consent.interest, null::uuid;
    end if;
    return;
  end if;

  update public.email_consents c
    set status = 'confirmed', confirmed_at = now(), withdrawn_at = null
    where c.id = v_consent_id;

  insert into public.email_consent_log (subscriber_id, interest, event, consent_text, consent_version, source)
    values (v_sub.id, v_consent.interest, 'confirmed', v_consent.consent_text, v_consent.consent_version, v_consent.source);

  update public.email_subscribers s
    set status = 'active',
        pending_resubscribe = s.pending_resubscribe or v_sub.status = 'unsubscribed',
        loops_sync_needed = true,
        sync_generation = s.sync_generation + 1,
        loops_sync_attempts = 0,
        loops_last_error = null,
        updated_at = now()
    where s.id = v_sub.id;

  return query select 'confirmed'::text, v_consent.interest, v_sub.id;
end;
$$;

-- ── newsletter_mark_unsubscribed ─────────────────────────────────────────
-- Global unsubscribe (any interest, any list) or permanent block.
--   hard_bounce | spam_report                  -> blocked (never undone; an
--                                                 unknown address gets a
--                                                 blocked row so it stays blocked)
--   loops_unsubscribe | list_unsubscribe | reconcile -> unsubscribed
-- Withdraws every consent and revokes every unused token. A blocked address is
-- never downgraded to unsubscribed. Queues a Loops push of subscribed:false
-- unless Loops itself reported the unsubscribe.
-- Returns blocked | unsubscribed | already_blocked | already_unsubscribed | not_found.
create or replace function public.newsletter_mark_unsubscribed(p_email text, p_reason text)
returns text
language plpgsql
set search_path = public
as $$
#variable_conflict use_column
declare
  v_block boolean := p_reason in ('hard_bounce', 'spam_report');
  v_sub   public.email_subscribers%rowtype;
begin
  if p_reason not in ('loops_unsubscribe', 'list_unsubscribe', 'hard_bounce', 'spam_report', 'reconcile') then
    raise exception 'unknown unsubscribe reason';
  end if;

  if v_block then
    insert into public.email_subscribers (email) values (p_email) on conflict (email) do nothing;
  end if;

  select * into v_sub from public.email_subscribers s where s.email = p_email for update;
  if not found then return 'not_found'; end if;
  if v_sub.status = 'blocked' then return 'already_blocked'; end if;
  if v_sub.status = 'unsubscribed' and not v_block then return 'already_unsubscribed'; end if;

  update public.email_consents c
    set status = 'withdrawn', withdrawn_at = now()
    where c.subscriber_id = v_sub.id and c.status <> 'withdrawn';

  update public.email_confirmation_tokens t
    set revoked_at = now()
    where t.used_at is null and t.revoked_at is null
      and t.consent_id in (select c.id from public.email_consents c where c.subscriber_id = v_sub.id);

  insert into public.email_consent_log (subscriber_id, event, reason)
    values (v_sub.id, case when v_block then 'blocked' else 'withdrawn' end, p_reason);

  update public.email_subscribers s
    set status = case when v_block then 'blocked' else 'unsubscribed' end,
        unsubscribed_at = now(),
        unsubscribe_reason = p_reason,
        pending_resubscribe = false,
        loops_sync_needed = p_reason not in ('loops_unsubscribe', 'reconcile'),
        sync_generation = s.sync_generation + 1,
        loops_sync_attempts = 0,
        loops_last_error = null,
        updated_at = now()
    where s.id = v_sub.id;

  return case when v_block then 'blocked' else 'unsubscribed' end;
end;
$$;

-- ── newsletter_prune ─────────────────────────────────────────────────────
-- Run by the daily sync job, which makes these the retention periods the
-- privacy policy states (each row is gone within a day of its limit):
--   rate-limit records (guard events) once 30 days old: kept up to 31 days.
--     The longest window that reads them is the 30-day confirmation cap.
--   sign-ups never confirmed, 30 days after their last request: the pending
--     consent, its tokens (cascade) and its 'requested' log rows. This holds
--     for every pending consent, including one for a second interest of an
--     address that is otherwise confirmed, or a re-request after unsubscribing.
--   active subscribers left with no consent at all (a sign-up that was never
--     confirmed), together with their DJ type and software (cascade).
--   webhook ids older than 30 days; tokens that expired more than 30 days ago.
-- Unsubscribed and blocked rows are kept: they are how an unsubscribe is
-- honored. Returns the number of rows deleted from each.
create or replace function public.newsletter_prune()
returns table (guard_events int, webhook_events int, tokens int, pending_consents int, consent_log int, subscribers int)
language plpgsql
set search_path = public
as $$
#variable_conflict use_column
declare
  v_cutoff  timestamptz := now() - interval '30 days';
  v_guard   int;
  v_webhook int;
  v_tokens  int;
  v_log     int;
  v_consent int;
  v_subs    int;
begin
  delete from public.email_guard_events g where g.created_at < v_cutoff;
  get diagnostics v_guard = row_count;

  delete from public.loops_webhook_events w where w.received_at < v_cutoff;
  get diagnostics v_webhook = row_count;

  delete from public.email_confirmation_tokens t where t.expires_at < v_cutoff;
  get diagnostics v_tokens = row_count;

  -- 'requested' rows of a stale pending consent that no later event (confirm,
  -- withdraw, block, legacy import) follows. Earlier history is kept.
  delete from public.email_consent_log l
    using public.email_consents c
    where c.status = 'pending'
      and c.requested_at < v_cutoff
      and l.subscriber_id = c.subscriber_id
      and l.interest = c.interest
      and l.event = 'requested'
      and not exists (
        select 1 from public.email_consent_log l2
        where l2.subscriber_id = l.subscriber_id
          and (l2.interest = l.interest or l2.interest is null)
          and l2.event <> 'requested'
          and l2.created_at > l.created_at);
  get diagnostics v_log = row_count;

  delete from public.email_consents c where c.status = 'pending' and c.requested_at < v_cutoff;
  get diagnostics v_consent = row_count;

  delete from public.email_subscribers s
    where s.status = 'active'
      and not exists (select 1 from public.email_consents c where c.subscriber_id = s.id);
  get diagnostics v_subs = row_count;

  return query select v_guard, v_webhook, v_tokens, v_consent, v_log, v_subs;
end;
$$;

revoke all on function public.newsletter_check_ip(text, int, int) from public, anon, authenticated;
revoke all on function public.newsletter_request(text, text, text, text, text, text, text, text, text, timestamptz, int, int, int, int) from public, anon, authenticated;
revoke all on function public.newsletter_confirm(text) from public, anon, authenticated;
revoke all on function public.newsletter_mark_unsubscribed(text, text) from public, anon, authenticated;
revoke all on function public.newsletter_prune() from public, anon, authenticated;
grant execute on function public.newsletter_check_ip(text, int, int) to service_role;
grant execute on function public.newsletter_request(text, text, text, text, text, text, text, text, text, timestamptz, int, int, int, int) to service_role;
grant execute on function public.newsletter_confirm(text) to service_role;
grant execute on function public.newsletter_mark_unsubscribed(text, text) to service_role;
grant execute on function public.newsletter_prune() to service_role;

-- ── Legacy waitlist import ───────────────────────────────────────────────
-- Waitlist rows were added to Loops as subscribed without a confirmation
-- email. They are imported as confirmed for cloud_waitlist ONLY, with a note
-- saying so. They are NOT subscribed to the newsletter; that needs a fresh
-- confirmation. Each is queued for a Loops sync, which adds the contact to the
-- list with interests=cloud_waitlist, or, if Loops already has the contact as
-- unsubscribed, records the unsubscribe here instead (never the reverse).
insert into public.email_subscribers
    (email, status, dj_type, dj_software, unsubscribed_at, unsubscribe_reason, loops_sync_needed, sync_generation, created_at)
  select w.email,
         case when w.unsubscribed_at is null then 'active' else 'unsubscribed' end,
         w.dj_type,
         left(w.dj_software, 100),
         w.unsubscribed_at,
         case when w.unsubscribed_at is null then null else 'legacy' end,
         w.unsubscribed_at is null,
         1,
         w.created_at
  from public.waitlist w
  on conflict (email) do nothing;

insert into public.email_consents
    (subscriber_id, interest, status, consent_text, consent_version, source, requested_at, confirmed_at, withdrawn_at)
  select s.id,
         'cloud_waitlist',
         case when w.unsubscribed_at is null then 'confirmed' else 'withdrawn' end,
         'Legacy: joined the cloud waitlist on the website before confirmation emails existed. '
           || 'The wording shown at the time was not recorded and the address was not confirmed by email. '
           || 'confirmed_at is the original signup time.',
         'legacy-waitlist-2026-10',
         left(coalesce(w.source, 'waitlist'), 32),
         w.created_at,
         case when w.unsubscribed_at is null then w.created_at else null end,
         w.unsubscribed_at
  from public.waitlist w
  join public.email_subscribers s on s.email = w.email
  on conflict (subscriber_id, interest) do nothing;

insert into public.email_consent_log (subscriber_id, interest, event, consent_version, source, created_at)
  select c.subscriber_id, c.interest, 'legacy_import', c.consent_version, c.source, now()
  from public.email_consents c
  where c.consent_version = 'legacy-waitlist-2026-10';

comment on table public.waitlist is
  'Frozen 2026-11-22. Rows were copied to email_subscribers/email_consents as legacy cloud_waitlist consents. New signups go to email_subscribers.';
