-- Let admins select a free timed visit for an eligible membership.
-- Day-pass callers omit p_duration_mins and keep the existing 60-minute
-- duration for membership-covered children.
create or replace function public.create_checkin_sessions_with_pass(
  p_customer_id uuid,
  p_child_ids uuid[],
  p_duration_mins int,
  p_client_key text,
  p_status public.session_status,
  p_day_pass_id uuid,
  p_require_pass boolean
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_bad_count int;
  v_already_in_count int;
  v_sessions json;
  v_exhausted_name text;
  v_day_pass public.day_pass_plans%rowtype;
  v_covered uuid[];
begin
  if not check_rate_limit('session:' || p_client_key, 10, 60) then
    raise exception 'Too many attempts. Please wait a moment and try again.' using errcode = 'P0001';
  end if;
  if coalesce(cardinality(p_child_ids), 0) = 0 or
     cardinality(p_child_ids) <> (select count(distinct cid) from unnest(p_child_ids) cid) then
    raise exception 'Choose at least one child, without duplicates.' using errcode = '22023';
  end if;
  if p_status is distinct from 'active' then raise exception 'Walk-in sessions are recorded as active.'; end if;

  select count(*) into v_bad_count from unnest(p_child_ids) as cid
  where not exists (select 1 from children c where c.id = cid and c.customer_id = p_customer_id);
  if v_bad_count > 0 then raise exception 'One or more selected children could not be verified.' using errcode = 'P0001'; end if;

  perform 1 from public.children where id = any(p_child_ids) order by id for update;
  select count(*) into v_already_in_count from unnest(p_child_ids) as cid
  where exists (select 1 from play_sessions ps where ps.child_id = cid and ps.status = 'active');
  if v_already_in_count > 0 then raise exception 'One or more selected children are already checked in.' using errcode = 'P0001'; end if;
  if p_duration_mins is not null and p_duration_mins not in (60, 120) then raise exception 'Invalid duration.'; end if;

  perform checkin_claim_special_passes(p_child_ids);
  select ch.name into v_exhausted_name
  from unnest(p_child_ids) as cid
  join children ch on ch.id = cid
  join child_subscriptions cs on cs.child_id = cid
  where cs.active = true
    and (cs.expires_on is null or cs.expires_on >= (now() at time zone 'Asia/Kolkata')::date)
    and cs.max_visits is not null
    and cs.visits_used >= cs.max_visits
    and not exists (
      select 1 from child_special_passes csp
      where csp.child_id = cid and csp.event_date = (now() at time zone 'Asia/Kolkata')::date
    )
  limit 1;
  if v_exhausted_name is not null and not p_require_pass then
    raise exception '% has no visits left on their plan.', v_exhausted_name using errcode = 'P0001';
  end if;

  v_covered := public.checkin_covered_children(p_child_ids);
  if p_require_pass and exists (select 1 from unnest(p_child_ids) cid where not (cid = any(v_covered))) then
    if p_day_pass_id is null then
      raise exception 'Choose a day pass for children without an eligible membership or special pass.' using errcode = '22023';
    end if;
    select * into v_day_pass from public.day_pass_plans where id = p_day_pass_id and active and archived_at is null for share;
    if not found then raise exception 'This day pass is no longer available. Reopen the pass list.' using errcode = '22023'; end if;
  end if;

  with inserted as (
    insert into play_sessions (child_id, duration_mins, status, special_pass_id, day_pass_id)
    select cid,
      case when p_require_pass then case when cid = any(v_covered) then coalesce(p_duration_mins, 60) else v_day_pass.duration_mins end else p_duration_mins end,
      'active'::session_status,
      (select csp.id from child_special_passes csp where csp.child_id = cid and csp.event_date = (now() at time zone 'Asia/Kolkata')::date limit 1),
      case when not (cid = any(v_covered)) then v_day_pass.id end
    from unnest(p_child_ids) as cid
    returning id, child_id, start_time, end_time, status, special_pass_id
  )
  select json_agg(json_build_object(
    'session_id', i.id, 'child_id', i.child_id, 'start_time', i.start_time,
    'end_time', i.end_time, 'status', i.status, 'special_pass_id', i.special_pass_id
  )) into v_sessions from inserted i;

  update child_subscriptions cs
  set visits_used = cs.visits_used + 1, updated_at = now()
  where cs.child_id in (
    select cid from unnest(p_child_ids) as cid
    where (not p_require_pass or cid = any(v_covered)) and not exists (
      select 1 from child_special_passes csp where csp.child_id = cid and csp.event_date = (now() at time zone 'Asia/Kolkata')::date
    )
  )
  and cs.active = true
  and (cs.expires_on is null or cs.expires_on >= (now() at time zone 'Asia/Kolkata')::date)
  and cs.max_visits is not null;

  return json_build_object('sessions', v_sessions);
end;
$$;
revoke all on function public.create_checkin_sessions_with_pass(uuid, uuid[], integer, text, public.session_status, uuid, boolean) from public, anon, authenticated;

create or replace function public.checkin_create_member_sessions(
  p_customer_id uuid,
  p_child_ids uuid[],
  p_duration_mins integer,
  p_client_key text
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ineligible_name text;
begin
  if not public.is_admin_member() then raise exception 'Admin access required.' using errcode = '42501'; end if;
  if p_duration_mins not in (60, 120) then raise exception 'Choose a 1-hour or 2-hour visit.' using errcode = '22023'; end if;

  select ch.name into v_ineligible_name
  from unnest(p_child_ids) as selected(child_id)
  join public.children ch on ch.id = selected.child_id
  where not exists (
    select 1 from public.child_subscriptions cs
    where cs.child_id = selected.child_id
      and cs.started_on <= (now() at time zone 'Asia/Kolkata')::date
      and public.child_membership_is_active(
        cs.active, cs.expires_on, cs.max_visits, cs.visits_used,
        (now() at time zone 'Asia/Kolkata')::date
      )
  )
  limit 1;
  if v_ineligible_name is not null then
    raise exception '% does not have an active membership visit available.', v_ineligible_name using errcode = 'P0001';
  end if;

  return public.create_checkin_sessions_with_pass(
    p_customer_id, p_child_ids, p_duration_mins, p_client_key,
    'active'::public.session_status, null, true
  );
end;
$$;
revoke all on function public.checkin_create_member_sessions(uuid, uuid[], integer, text) from public, anon;
grant execute on function public.checkin_create_member_sessions(uuid, uuid[], integer, text) to authenticated;

-- Extending an active timed membership session does not change its price or
-- visit count. Special-day passes and untimed sessions remain non-extendable.
create or replace function public.staff_extend_walkin_session(
  p_session_id uuid,
  p_minutes integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.play_sessions%rowtype;
  v_end_time timestamptz;
begin
  if not public.is_staff_member() then raise exception 'Staff access required.' using errcode = '42501'; end if;
  if p_minutes is null or p_minutes not in (30, 45, 60) then
    raise exception 'Choose 30 minutes, 45 minutes, or 1 hour.' using errcode = '22023';
  end if;

  select * into v_session from public.play_sessions where id = p_session_id for update;
  if not found or v_session.status <> 'active' then raise exception 'This session is no longer active.' using errcode = 'P0002'; end if;
  if v_session.special_pass_id is not null then raise exception 'Special-pass sessions cannot be extended here.' using errcode = '22023'; end if;
  if v_session.duration_mins is null then raise exception 'This session has no timed checkout to extend.' using errcode = '22023'; end if;

  v_end_time := v_session.start_time + make_interval(mins => v_session.duration_mins + p_minutes);
  update public.play_sessions
  set duration_mins = v_session.duration_mins + p_minutes,
      end_time = v_end_time
  where id = p_session_id;
  return jsonb_build_object('ok', true, 'added_minutes', p_minutes, 'end_time', v_end_time);
end;
$$;
revoke all on function public.staff_extend_walkin_session(uuid, integer) from public, anon;
grant execute on function public.staff_extend_walkin_session(uuid, integer) to authenticated;

notify pgrst, 'reload schema';
