-- Admin-only individual child removal with safeguards for active visits,
-- memberships, and unresolved registrations.
create or replace function public.admin_remove_child_from_family(p_child_id uuid)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_child public.children%rowtype;
begin
  if not public.is_admin_member() then
    raise exception 'Not authorized.' using errcode = 'P0001';
  end if;

  select * into v_child from public.children where id = p_child_id for update;
  if not found then
    raise exception 'Child not found.' using errcode = 'P0001';
  end if;

  if exists (select 1 from public.play_sessions where child_id = p_child_id and status = 'active') then
    raise exception 'Check this child out before removing them from the family.' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.child_subscriptions cs
    where cs.child_id = p_child_id and cs.active
      and cs.started_on <= (now() at time zone 'Asia/Kolkata')::date
      and (cs.expires_on is null or cs.expires_on >= (now() at time zone 'Asia/Kolkata')::date)
      and (cs.max_visits is null or coalesce(cs.visits_used, 0) < cs.max_visits)
  ) then
    raise exception 'Cancel or wait for this child’s active membership before removing them.' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.membership_registrations
    where status = 'pending' and (child_id = p_child_id or renewal_child_id = p_child_id)
  ) then
    raise exception 'Resolve this child’s pending membership request before removing them.' using errcode = 'P0001';
  end if;

  -- Keep registration history as snapshots without links that would block deletion.
  update public.membership_registrations
  set child_id = null, renewal_child_id = null
  where child_id = p_child_id or renewal_child_id = p_child_id;

  delete from public.children where id = p_child_id;
  return json_build_object('success', true, 'child_name', v_child.name);
end;
$$;
revoke all on function public.admin_remove_child_from_family(uuid) from public, anon;
grant execute on function public.admin_remove_child_from_family(uuid) to authenticated;

notify pgrst, 'reload schema';

-- Track the registration receipt created by a direct admin assignment so an
-- accidental assignment can remove only its own history.
alter table public.child_subscriptions
  add column if not exists assignment_registration_id uuid
  references public.membership_registrations(id) on delete set null;

-- Existing receipts do not record whether the subscription came from a direct
-- assignment. Only link receipts created by the RPC below.
create function public.clear_replaced_assignment_receipt()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.assignment_registration_id := null;
  return new;
end;
$$;

-- apply_plan_to_child sets plan_id on every replacement, including same-plan renewals.
create trigger clear_replaced_assignment_receipt
before update of plan_id on public.child_subscriptions
for each row execute function public.clear_replaced_assignment_receipt();

revoke all on function public.clear_replaced_assignment_receipt() from public, anon, authenticated;

-- Direct assignments now retain the exact receipt row to remove later.
create or replace function public.admin_apply_plan_to_child(
  p_child_id uuid,
  p_plan_id uuid,
  p_started_on date default current_date
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan public.membership_plans%rowtype;
  v_child public.children%rowtype;
  v_registration_id uuid;
  v_receipt text;
begin
  if not public.is_admin_member() then
    raise exception 'Not authorized.' using errcode = 'P0001';
  end if;
  select * into v_plan from public.membership_plans where id = p_plan_id;
  if not found then raise exception 'Plan not found.' using errcode = 'P0001'; end if;
  if v_plan.plan_type <> 'recurring' then
    raise exception 'Use the plan roster to register a child for a special day.' using errcode = 'P0001';
  end if;
  select * into v_child from public.children where id = p_child_id for update;
  if not found then raise exception 'Child not found.' using errcode = 'P0001'; end if;

  perform public.apply_plan_to_child(p_child_id, p_plan_id, p_started_on);
  v_receipt := public.next_receipt_number();
  insert into public.membership_registrations (
    receipt_number, status, registration_type, renewal_customer_id, renewal_child_id,
    plan_id, plan_name_snapshot, customer_id, child_id, reviewed_at, reviewed_by
  ) values (
    v_receipt, 'confirmed', 'renewal', v_child.customer_id, p_child_id,
    p_plan_id, v_plan.name, v_child.customer_id, p_child_id, now(), auth.uid()
  ) returning id into v_registration_id;

  update public.child_subscriptions
  set assignment_registration_id = v_registration_id
  where child_id = p_child_id;

  return json_build_object('success', true, 'registration_id', v_registration_id, 'receipt_number', v_receipt);
end;
$$;
revoke all on function public.admin_apply_plan_to_child(uuid, uuid, date) from public, anon;
grant execute on function public.admin_apply_plan_to_child(uuid, uuid, date) to authenticated;

create or replace function public.admin_remove_child_membership_assignment(p_child_id uuid)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sub public.child_subscriptions%rowtype;
  v_registration public.membership_registrations%rowtype;
begin
  if not public.is_admin_member() then
    raise exception 'Not authorized.' using errcode = 'P0001';
  end if;

  perform 1 from public.children where id = p_child_id for update;
  select * into v_sub from public.child_subscriptions where child_id = p_child_id for update;
  if not found then raise exception 'This child has no membership assignment to remove.' using errcode = 'P0001'; end if;
  if exists (select 1 from public.play_sessions where child_id = p_child_id and status = 'active') then
    raise exception 'Check this child out before removing the membership assignment.' using errcode = 'P0001';
  end if;
  if coalesce(v_sub.visits_used, 0) > 0 then
    raise exception 'This membership has been used. Cancel it instead of removing its history.' using errcode = 'P0001';
  end if;

  if v_sub.assignment_registration_id is not null then
    select * into v_registration from public.membership_registrations
    where id = v_sub.assignment_registration_id for update;
    if found and exists (
      select 1 from public.play_sessions ps
      where ps.child_id = p_child_id
        and ps.start_time >= coalesce(v_registration.reviewed_at, v_registration.submitted_at)
    ) then
      raise exception 'This membership has recorded visits. Cancel it instead of removing its history.' using errcode = 'P0001';
    end if;
  elsif exists (
    select 1 from public.play_sessions ps
    where ps.child_id = p_child_id
      and (ps.start_time at time zone 'Asia/Kolkata')::date >= v_sub.started_on
      and ps.revenue_visit_type = 'membership'
  ) then
    raise exception 'This membership has recorded visits. Cancel it instead of removing its history.' using errcode = 'P0001';
  end if;

  delete from public.child_subscriptions where child_id = p_child_id;
  if v_sub.assignment_registration_id is not null then
    delete from public.membership_registrations
    where id = v_sub.assignment_registration_id
      and registration_type = 'renewal'
      and renewal_child_id = p_child_id
      and plan_id = v_sub.plan_id;
  end if;

  return json_build_object('success', true);
end;
$$;
revoke all on function public.admin_remove_child_membership_assignment(uuid) from public, anon;
grant execute on function public.admin_remove_child_membership_assignment(uuid) to authenticated;

notify pgrst, 'reload schema';

-- Customer entry checks used by both the admin directory and the web check-in flow.
create or replace function public.admin_add_child_to_existing_family(
  p_customer_id uuid,
  p_name text,
  p_date_of_birth date
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_customer public.customers%rowtype;
  v_child_id uuid;
  v_name text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
begin
  if not public.is_admin_member() then raise exception 'Not authorized.' using errcode = 'P0001'; end if;
  if v_name = '' or length(v_name) > 120 or p_date_of_birth is null or p_date_of_birth > (now() at time zone 'Asia/Kolkata')::date then
    raise exception 'Enter a valid child name and date of birth.' using errcode = '22023';
  end if;
  select * into v_customer from public.customers where id = p_customer_id for update;
  if not found then raise exception 'Family not found.' using errcode = 'P0001'; end if;
  if exists (
    select 1 from public.children ch
    where ch.customer_id = p_customer_id
      and lower(regexp_replace(btrim(ch.name), '\s+', ' ', 'g')) = lower(v_name)
      and ch.date_of_birth = p_date_of_birth
  ) then raise exception 'This child with the same date of birth is already in the family.' using errcode = '23505'; end if;
  insert into public.children(customer_id, name, date_of_birth)
  values (p_customer_id, v_name, p_date_of_birth)
  returning id into v_child_id;
  return json_build_object('id', v_child_id, 'name', v_name, 'date_of_birth', p_date_of_birth,
    'age', date_part('year', age(current_date, p_date_of_birth)));
end;
$$;
revoke all on function public.admin_add_child_to_existing_family(uuid, text, date) from public, anon;
grant execute on function public.admin_add_child_to_existing_family(uuid, text, date) to authenticated;

create or replace function public.checkin_add_child(
  p_customer_id uuid,
  p_name text,
  p_date_of_birth date,
  p_client_key text
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_customer public.customers%rowtype;
  v_child_id uuid;
  v_name text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
begin
  if not public.check_rate_limit('addchild:' || p_client_key, 5, 60) then
    raise exception 'Too many attempts. Please wait a moment and try again.' using errcode = 'P0001';
  end if;
  if v_name = '' or length(v_name) > 120 or p_date_of_birth is null or p_date_of_birth > (now() at time zone 'Asia/Kolkata')::date then
    raise exception 'Enter a valid child name and date of birth.' using errcode = '22023';
  end if;
  select * into v_customer from public.customers where id = p_customer_id for update;
  if not found then raise exception 'Account not found.' using errcode = 'P0001'; end if;
  if exists (
    select 1 from public.children ch
    where ch.customer_id = p_customer_id
      and lower(regexp_replace(btrim(ch.name), '\s+', ' ', 'g')) = lower(v_name)
      and ch.date_of_birth = p_date_of_birth
  ) then raise exception 'This child with the same date of birth is already in the family.' using errcode = '23505'; end if;
  insert into public.children(customer_id, name, date_of_birth)
  values (p_customer_id, v_name, p_date_of_birth)
  returning id into v_child_id;
  return json_build_object('id', v_child_id, 'name', v_name,
    'age', date_part('year', age(current_date, p_date_of_birth)));
end;
$$;
revoke all on function public.checkin_add_child(uuid, text, date, text) from public;
grant execute on function public.checkin_add_child(uuid, text, date, text) to anon, authenticated;

create or replace function public.checkin_register(
  p_phone text,
  p_parent_name text,
  p_children json,
  p_client_key text
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_customer_id uuid;
  v_child json;
  v_phone text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
  v_parent_name text := btrim(coalesce(p_parent_name, ''));
begin
  if not public.check_rate_limit('register:' || p_client_key, 5, 60) then
    raise exception 'Too many attempts. Please wait a moment and try again.' using errcode = 'P0001';
  end if;
  if length(v_phone) not between 10 and 15 then raise exception 'Enter a valid phone number.' using errcode = '22023'; end if;
  if v_parent_name = '' or length(v_parent_name) > 120 then raise exception 'Enter a valid parent or guardian name.' using errcode = '22023'; end if;
  if exists (select 1 from public.customers where phone = v_phone) then
    raise exception 'This phone number is already registered. Look up the family and add the child there.' using errcode = '23505';
  end if;
  if coalesce(json_array_length(p_children), 0) < 1 or json_array_length(p_children) > 10 then
    raise exception 'Please add between 1 and 10 children.' using errcode = '22023';
  end if;
  if exists (
    select 1 from json_array_elements(p_children) as entry(value)
    where btrim(coalesce(entry.value->>'name', '')) = ''
      or length(btrim(entry.value->>'name')) > 120
      or nullif(entry.value->>'date_of_birth', '') is null
      or (entry.value->>'date_of_birth')::date > (now() at time zone 'Asia/Kolkata')::date
  ) then raise exception 'Enter a valid name and date of birth for every child.' using errcode = '22023'; end if;
  if exists (
    select 1 from (
      select lower(regexp_replace(btrim(entry.value->>'name'), '\s+', ' ', 'g')) as normalized_name,
        (entry.value->>'date_of_birth')::date as date_of_birth
      from json_array_elements(p_children) as entry(value)
      group by 1, 2 having count(*) > 1
    ) duplicates
  ) then raise exception 'The same child name and date of birth appear more than once.' using errcode = '23505'; end if;

  insert into public.customers(phone, name) values (v_phone, v_parent_name) returning id into v_customer_id;
  for v_child in select * from json_array_elements(p_children)
  loop
    insert into public.children(customer_id, name, date_of_birth)
    values (v_customer_id,
      regexp_replace(btrim(v_child->>'name'), '\s+', ' ', 'g'),
      (v_child->>'date_of_birth')::date);
  end loop;

  return json_build_object('found', true, 'customer_id', v_customer_id, 'children', (
    select json_agg(json_build_object('id', ch.id, 'name', ch.name,
      'age', date_part('year', age(current_date, ch.date_of_birth))) order by ch.created_at, ch.id)
    from public.children ch where ch.customer_id = v_customer_id
  ));
end;
$$;
revoke all on function public.checkin_register(text, text, json, text) from public;
grant execute on function public.checkin_register(text, text, json, text) to anon, authenticated;

notify pgrst, 'reload schema';
