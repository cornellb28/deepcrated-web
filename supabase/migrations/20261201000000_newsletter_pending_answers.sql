-- Waitlist answers count only once their own confirmation link is confirmed.
-- Until then they sit on the link's token row, so an unconfirmed signup can no
-- longer change the DJ type or software stored for an address.
--
-- Needs 20261122000000_email_subscribers.sql. Both functions keep their
-- signatures, so their grants (service_role only) carry over. Apart from the
-- answers they are identical to that migration's versions, whose comments
-- still describe them.
--
-- Rollback: re-run the create or replace function blocks for
-- newsletter_request and newsletter_confirm from 20261122000000, then
--   alter table public.email_confirmation_tokens drop column dj_type, drop column dj_software;
-- then `supabase migration repair --status reverted 20261201000000`.
-- Answers on links not yet confirmed are lost; nothing else is.

alter table public.email_confirmation_tokens
  add column dj_type text
    check (dj_type in ('bedroom', 'working', 'professional', 'veteran', 'collector')),
  add column dj_software text check (char_length(dj_software) <= 100);

-- Stores no answers on the subscriber; they go on the new link instead.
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

  insert into public.email_confirmation_tokens (consent_id, token_hash, expires_at, dj_type, dj_software)
    values (v_consent.id, p_token_hash, p_token_expires_at,
            case when p_interest = 'cloud_waitlist' then p_dj_type end,
            case when p_interest = 'cloud_waitlist' then p_dj_software end)
    returning id into v_token;

  insert into public.email_guard_events (kind, email_hash) values ('confirmation_sent', p_email_hash);

  return query select 'send'::text, v_token, v_global + 1;
end;
$$;

-- Copies the confirmed link's answers to the subscriber. A blank answer keeps
-- the stored one.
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
        dj_type = coalesce(v_tok.dj_type, s.dj_type),
        dj_software = coalesce(v_tok.dj_software, s.dj_software),
        pending_resubscribe = s.pending_resubscribe or v_sub.status = 'unsubscribed',
        loops_sync_needed = true,
        sync_generation = s.sync_generation + 1,
        loops_sync_attempts = 0,
        loops_last_error = null,
        updated_at = now()
    where s.id = v_sub.id;

  -- The answers now live on the subscriber. Drop every copy on this consent's
  -- links, including older revoked ones.
  update public.email_confirmation_tokens t
    set dj_type = null, dj_software = null
    where t.consent_id = v_consent_id
      and (t.dj_type is not null or t.dj_software is not null);

  return query select 'confirmed'::text, v_consent.interest, v_sub.id;
end;
$$;
