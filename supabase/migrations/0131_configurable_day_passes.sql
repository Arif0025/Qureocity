create table public.day_pass_plans (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  duration_mins integer check (duration_mins between 1 and 1440),
  price numeric(10, 2) not null check (price >= 0),
  active boolean not null default true,
  archived_at timestamptz
);

alter table public.day_pass_plans enable row level security;
revoke all on public.day_pass_plans from public, anon, authenticated;
grant select, insert, update on public.day_pass_plans to authenticated;
create policy "admins read day passes" on public.day_pass_plans
  for select to authenticated using ((select public.is_admin_member()));
create policy "admins add day passes" on public.day_pass_plans
  for insert to authenticated with check ((select public.is_admin_member()));
create policy "admins edit day passes" on public.day_pass_plans
  for update to authenticated using ((select public.is_admin_member())) with check ((select public.is_admin_member()));

insert into public.day_pass_plans (name, duration_mins, price)
select '1 Hour Day Pass', 60, walkin_rate_60 from public.app_settings where id and walkin_rate_60 is not null
union all
select '2 Hour Day Pass', 120, walkin_rate_120 from public.app_settings where id and walkin_rate_120 is not null;

alter table public.play_sessions
  add column day_pass_id uuid references public.day_pass_plans(id),
  add column day_pass_name text;

create function public.checkin_covered_children(p_child_ids uuid[])
returns uuid[]
language sql
stable
set search_path = ''
as $$
  with today as (select (now() at time zone 'Asia/Kolkata')::date as day)
  select coalesce(array_agg(child.id), '{}'::uuid[])
  from public.children child cross join today
  where child.id = any(p_child_ids)
    and (
      exists (
        select 1 from public.child_subscriptions s
        where s.child_id = child.id and s.started_on <= today.day
          and public.child_membership_is_active(s.active, s.expires_on, s.max_visits, s.visits_used, today.day)
      )
      or exists (
        select 1 from public.child_special_passes s
        left join public.membership_plans p on p.id = s.plan_id
        where s.child_id = child.id and (
          s.event_date = today.day
          or (s.event_date is null and p.plan_type = 'special' and today.day = any(p.event_dates)
            and not exists (
              select 1 from public.play_sessions ps where ps.special_pass_id = s.id and ps.status in ('active', 'pending_payment')
            ))
        )
      )
    );
$$;

create function public.checkin_day_pass_options(p_customer_id uuid, p_child_ids uuid[])
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_customer_id is null or not exists (select 1 from public.customers where id = p_customer_id)
    or exists (
      select 1 from unnest(p_child_ids) cid
      where not exists (select 1 from public.children where id = cid and customer_id = p_customer_id)
    ) then
    raise exception 'One or more children could not be verified.' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'catalog_configured', exists (select 1 from public.day_pass_plans),
    'plans', (
      select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'duration_mins', p.duration_mins, 'price', p.price)
        order by p.duration_mins nulls last, p.name, p.id), '[]'::jsonb)
      from public.day_pass_plans p where p.active and p.archived_at is null
    ),
    'covered_child_ids', public.checkin_covered_children(p_child_ids)
  );
end;
$$;

create or replace function public.capture_visit_revenue()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  visit_day date;
begin
  if tg_op = 'UPDATE' then
    new.day_pass_id := old.day_pass_id;
    new.day_pass_name := old.day_pass_name;
    new.revenue_visit_type := old.revenue_visit_type;
    new.estimated_walkin_price := old.estimated_walkin_price;
    return new;
  end if;

  visit_day := (new.start_time at time zone 'Asia/Kolkata')::date;
  new.estimated_walkin_price := null;
  new.day_pass_name := null;
  if new.day_pass_id is not null then
    select p.name, p.price into new.day_pass_name, new.estimated_walkin_price
    from public.day_pass_plans p
    where p.id = new.day_pass_id and p.active and p.archived_at is null and p.duration_mins is not distinct from new.duration_mins;
    if not found then
      raise exception 'This day pass is unavailable for the selected duration.' using errcode = '22023';
    end if;
    new.revenue_visit_type := 'walk_in';
    return new;
  end if;
  if new.special_pass_id is not null then
    new.revenue_visit_type := 'special';
  elsif exists (
    select 1 from public.child_subscriptions cs
    where cs.child_id = new.child_id and cs.started_on <= visit_day
      and public.child_membership_is_active(cs.active, cs.expires_on, cs.max_visits, cs.visits_used, visit_day)
  ) then
    new.revenue_visit_type := 'membership';
  else
    new.revenue_visit_type := 'walk_in';
    if visit_day = (now() at time zone 'Asia/Kolkata')::date then
      select case new.duration_mins when 60 then s.walkin_rate_60 when 120 then s.walkin_rate_120 end
      into new.estimated_walkin_price
      from public.app_settings s where s.id = true;
    end if;
  end if;
  return new;
end;
$$;

drop trigger capture_visit_revenue on public.play_sessions;
create trigger capture_visit_revenue
before insert or update of revenue_visit_type, estimated_walkin_price, day_pass_id, day_pass_name on public.play_sessions
for each row execute function public.capture_visit_revenue();

create function public.create_checkin_sessions_with_pass(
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
  if v_bad_count > 0 then raise exception 'One or more selected children could not be verified.'; end if;

  -- Serialize check-ins for the same child so two requests cannot start two active sessions.
  perform 1 from public.children where id = any(p_child_ids) order by id for update;

  select count(*) into v_already_in_count from unnest(p_child_ids) as cid
  where exists (select 1 from play_sessions ps where ps.child_id = cid and ps.status = 'active');
  if v_already_in_count > 0 then raise exception 'One or more selected children are already checked in.'; end if;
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
    if not found then
      raise exception 'This day pass is no longer available. Reopen the pass list.' using errcode = '22023';
    end if;
  end if;

  with inserted as (
    insert into play_sessions (child_id, duration_mins, status, special_pass_id, day_pass_id)
    select cid,
      case when p_require_pass then case when cid = any(v_covered) then 60 else v_day_pass.duration_mins end else p_duration_mins end,
      'active'::session_status,
      (select csp.id from child_special_passes csp
       where csp.child_id = cid and csp.event_date = (now() at time zone 'Asia/Kolkata')::date
       limit 1),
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
      select 1 from child_special_passes csp
      where csp.child_id = cid and csp.event_date = (now() at time zone 'Asia/Kolkata')::date
    )
  )
  and cs.active = true
  and (cs.expires_on is null or cs.expires_on >= (now() at time zone 'Asia/Kolkata')::date)
  and cs.max_visits is not null;

  return json_build_object('sessions', v_sessions);
end;
$$;

create or replace function public.checkin_create_sessions(
  p_customer_id uuid, p_child_ids uuid[], p_duration_mins integer, p_client_key text,
  p_status public.session_status default 'active'
)
returns json
language sql
security definer
set search_path = ''
as $$
  select public.create_checkin_sessions_with_pass(p_customer_id, p_child_ids, p_duration_mins, p_client_key, p_status, null, false);
$$;

create function public.checkin_create_day_pass_sessions(
  p_customer_id uuid, p_child_ids uuid[], p_day_pass_id uuid, p_client_key text
)
returns json
language sql
security definer
set search_path = ''
as $$
  select public.create_checkin_sessions_with_pass(p_customer_id, p_child_ids, null, p_client_key, 'active', p_day_pass_id, true);
$$;

revoke all on function public.checkin_covered_children(uuid[]) from public, anon, authenticated;
revoke all on function public.create_checkin_sessions_with_pass(uuid, uuid[], integer, text, public.session_status, uuid, boolean) from public, anon, authenticated;
revoke all on function public.checkin_day_pass_options(uuid, uuid[]) from public;
revoke all on function public.checkin_create_day_pass_sessions(uuid, uuid[], uuid, text) from public;
grant execute on function public.checkin_day_pass_options(uuid, uuid[]) to anon, authenticated;
grant execute on function public.checkin_create_day_pass_sessions(uuid, uuid[], uuid, text) to anon, authenticated;

notify pgrst, 'reload schema';
