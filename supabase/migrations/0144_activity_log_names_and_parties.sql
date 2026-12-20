-- =====================================================================
-- 0144 Activity log: child names for renewals and special days, and
-- party booking requests.
--
-- Renewal and special-day registrations often leave child_name and
-- parent_name blank and point at the existing child instead, so 0143
-- logged them without a name. Names now fall back to the linked child
-- and customer, and today's existing rows are repaired.
-- Party booking requests, quotes, confirmations and cancellations are
-- now logged as requests too.
-- Also: special-day passes added directly by an admin are logged, and
-- the default feed is a rolling 24 hours instead of since midnight.
-- =====================================================================

create index if not exists activity_events_occurred_idx on public.activity_events(occurred_at desc);

alter table public.activity_events drop constraint if exists activity_events_kind_check;
alter table public.activity_events add constraint activity_events_kind_check check (kind in (
  'checkin_requested', 'child_checkin', 'checkin_discarded',
  'child_checkout', 'auto_checkout',
  'membership_submitted', 'membership_added', 'membership_confirmed',
  'membership_discarded', 'membership_removed',
  'party_submitted', 'party_quoted', 'party_confirmed', 'party_cancelled',
  'special_pass_added'));

-- Best available child and parent names for a registration.
create or replace function public.activity_registration_names(
  p_reg public.membership_registrations, out child_name text, out parent_name text)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_child_id uuid := coalesce(p_reg.child_id, p_reg.renewal_child_id);
  v_customer_id uuid := coalesce(p_reg.customer_id, p_reg.renewal_customer_id);
begin
  child_name := nullif(btrim(p_reg.child_name), '');
  parent_name := nullif(btrim(p_reg.parent_name), '');
  if child_name is null and v_child_id is not null then
    select c.name, coalesce(parent_name, cu.name) into child_name, parent_name
    from public.children c left join public.customers cu on cu.id = c.customer_id
    where c.id = v_child_id;
  end if;
  if parent_name is null and v_customer_id is not null then
    select cu.name into parent_name from public.customers cu where cu.id = v_customer_id;
  end if;
end;
$$;
revoke all on function public.activity_registration_names(public.membership_registrations) from public, anon, authenticated;

create or replace function public.trg_activity_registration_events()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.membership_registrations;
  v_kind text;
  v_actor record;
  v_names record;
begin
  if tg_op = 'DELETE' then
    v_row := old; v_kind := 'membership_removed';
  elsif tg_op = 'INSERT' then
    v_row := new;
    v_kind := case new.status::text when 'pending' then 'membership_submitted' when 'confirmed' then 'membership_added' end;
  elsif new.status is distinct from old.status then
    v_row := new;
    v_kind := case new.status::text when 'confirmed' then 'membership_confirmed' when 'discarded' then 'membership_discarded' end;
  end if;
  if v_kind is null then return null; end if;

  begin
    select * into v_actor from public.activity_current_actor();
    select * into v_names from public.activity_registration_names(v_row);
    insert into public.activity_events(kind, subject_id, child_name, parent_name, detail, actor_id, actor_name, actor_type)
    values (v_kind, v_row.id, v_names.child_name, v_names.parent_name, public.activity_registration_detail(v_row),
            v_actor.actor_id, v_actor.actor_name, v_actor.actor_type);
    if random() < 0.02 then
      delete from public.activity_events
      where day < (now() at time zone 'Asia/Kolkata')::date - 90;
    end if;
  exception when others then
    raise warning 'activity log (registration) skipped: %', sqlerrm;
  end;
  return null;
end;
$$;

-- ---------------------------------------------------------------------
-- Party bookings
-- ---------------------------------------------------------------------
create or replace function public.activity_party_detail(p_booking public.party_bookings)
returns text
language sql
stable
set search_path = ''
as $$
  select concat_ws(' · ',
    'Party',
    p_booking.plan_name,
    to_char(p_booking.starts_at at time zone 'Asia/Kolkata', 'DD Mon, HH12:MI AM'),
    p_booking.kids_count::text || case when p_booking.kids_count = 1 then ' kid' else ' kids' end);
$$;
revoke all on function public.activity_party_detail(public.party_bookings) from public, anon, authenticated;

create or replace function public.trg_activity_party_events()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_kind text;
  v_actor record;
begin
  if tg_op = 'INSERT' then
    v_kind := case when new.status = 'confirmed' then 'party_confirmed' else 'party_submitted' end;
  elsif new.status is distinct from old.status then
    v_kind := case new.status when 'quoted' then 'party_quoted' when 'confirmed' then 'party_confirmed' when 'cancelled' then 'party_cancelled' end;
  end if;
  if v_kind is null then return null; end if;

  begin
    select * into v_actor from public.activity_current_actor();
    insert into public.activity_events(kind, subject_id, child_name, parent_name, detail, actor_id, actor_name, actor_type)
    values (v_kind, new.id, nullif(btrim(new.child_name), ''), nullif(btrim(new.parent_name), ''),
            public.activity_party_detail(new), v_actor.actor_id, v_actor.actor_name, v_actor.actor_type);
  exception when others then
    raise warning 'activity log (party) skipped: %', sqlerrm;
  end;
  return null;
end;
$$;

drop trigger if exists trg_activity_party_events on public.party_bookings;
create trigger trg_activity_party_events
  after insert or update of status on public.party_bookings
  for each row execute function public.trg_activity_party_events();

-- ---------------------------------------------------------------------
-- Special-day passes an admin adds straight from a customer's profile.
-- Passes created by approving a special-day request are already logged
-- as that approval, so those are skipped.
-- ---------------------------------------------------------------------
create or replace function public.trg_activity_special_pass_events()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor record;
  v_child text;
  v_parent text;
  v_plan text;
begin
  begin
    if exists (
      select 1 from public.membership_registrations r
      where r.registration_type = 'special'
        and coalesce(r.child_id, r.renewal_child_id) = new.child_id
        and r.status::text = 'confirmed'
        and r.reviewed_at > now() - interval '2 minutes'
    ) then
      return null;
    end if;
    select c.name, cu.name into v_child, v_parent
    from public.children c left join public.customers cu on cu.id = c.customer_id
    where c.id = new.child_id;
    select p.name into v_plan from public.membership_plans p where p.id = new.plan_id;
    select * into v_actor from public.activity_current_actor();
    insert into public.activity_events(kind, subject_id, child_name, parent_name, detail, actor_id, actor_name, actor_type)
    values ('special_pass_added', new.id, v_child, v_parent,
            concat_ws(' · ', 'Special day', v_plan, to_char(new.event_date, 'DD Mon')),
            v_actor.actor_id, v_actor.actor_name, v_actor.actor_type);
  exception when others then
    raise warning 'activity log (special pass) skipped: %', sqlerrm;
  end;
  return null;
end;
$$;

drop trigger if exists trg_activity_special_pass_events on public.child_special_passes;
create trigger trg_activity_special_pass_events
  after insert on public.child_special_passes
  for each row execute function public.trg_activity_special_pass_events();

-- ---------------------------------------------------------------------
-- Feed counts: check-ins, check-outs, and requests (membership, renewal,
-- special day and party), counted once per request.
-- ---------------------------------------------------------------------
create or replace function public.admin_activity_feed(p_day date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  -- No day given: a rolling 24 hours, so an event stays listed until the
  -- same time the next day. A day given: that calendar day in India.
  v_rolling boolean := p_day is null;
  v_day date := coalesce(p_day, (now() at time zone 'Asia/Kolkata')::date);
  v_from timestamptz := case when p_day is null then now() - interval '24 hours'
                             else (p_day::timestamp at time zone 'Asia/Kolkata') end;
  v_to timestamptz := case when p_day is null then now() + interval '1 minute'
                           else ((p_day + 1)::timestamp at time zone 'Asia/Kolkata') end;
begin
  if not public.is_admin_member() then
    raise exception 'Admin access required.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'day', v_day,
    'rolling', v_rolling,
    'from', v_from,
    'counts', (
      select jsonb_build_object(
        'checkins', count(*) filter (where kind = 'child_checkin'),
        'checkouts', count(*) filter (where kind in ('child_checkout', 'auto_checkout')),
        'requests', count(distinct subject_id) filter (where kind like 'membership\_%' or kind like 'party\_%' or kind = 'special_pass_added'))
      from public.activity_events where occurred_at >= v_from and occurred_at < v_to
    ),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', e.id, 'at', e.occurred_at, 'kind', e.kind, 'subject_id', e.subject_id,
        'child_name', e.child_name, 'parent_name', e.parent_name, 'detail', e.detail,
        'actor_name', e.actor_name, 'actor_type', e.actor_type) order by e.occurred_at desc, e.id desc)
      from (
        select * from public.activity_events
        where occurred_at >= v_from and occurred_at < v_to
        order by occurred_at desc, id desc
        limit 500
      ) e
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.admin_activity_feed(date) from public, anon;
grant execute on function public.admin_activity_feed(date) to authenticated;

-- ---------------------------------------------------------------------
-- Repair: fill in missing names on logged registration events, and add
-- today's party bookings once.
-- ---------------------------------------------------------------------
update public.activity_events e
set child_name = coalesce(nullif(btrim(e.child_name), ''), n.child_name),
    parent_name = coalesce(nullif(btrim(e.parent_name), ''), n.parent_name)
from public.membership_registrations r
cross join lateral public.activity_registration_names(r) n
where e.subject_id = r.id
  and e.kind like 'membership\_%'
  and (nullif(btrim(e.child_name), '') is null or nullif(btrim(e.parent_name), '') is null);

do $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if exists (select 1 from public.activity_events where day = v_today and kind like 'party\_%') then return; end if;
  insert into public.activity_events(occurred_at, day, kind, subject_id, child_name, parent_name, detail, actor_name, actor_type)
  select b.created_at, v_today, 'party_submitted', b.id, nullif(btrim(b.child_name), ''), nullif(btrim(b.parent_name), ''),
         public.activity_party_detail(b), 'Not recorded', 'unknown'
  from public.party_bookings b
  where (b.created_at at time zone 'Asia/Kolkata')::date = v_today;
end $$;

notify pgrst, 'reload schema';
