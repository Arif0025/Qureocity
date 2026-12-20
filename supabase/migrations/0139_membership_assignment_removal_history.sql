-- Keep an append-only audit record when an admin removes a mistaken,
-- unused membership assignment and its associated receipt.
create table if not exists public.membership_assignment_removal_history (
  id uuid primary key default gen_random_uuid(),
  child_id uuid,
  customer_id uuid,
  child_name text not null,
  parent_name text,
  plan_id uuid,
  plan_name text,
  receipt_number text,
  estimated_plan_price numeric(10, 2),
  membership_started_on date,
  membership_expires_on date,
  removed_by uuid references public.employees(id) on delete set null,
  removed_at timestamptz not null default now()
);

create index if not exists membership_assignment_removal_history_removed_at_idx
  on public.membership_assignment_removal_history (removed_at desc, id desc);

alter table public.membership_assignment_removal_history enable row level security;
drop policy if exists "admins can read membership assignment removal history"
  on public.membership_assignment_removal_history;
create policy "admins can read membership assignment removal history"
  on public.membership_assignment_removal_history
  for select to authenticated using (public.is_admin_member());
revoke all on public.membership_assignment_removal_history from anon, authenticated;
grant select on public.membership_assignment_removal_history to authenticated;

create or replace function public.admin_remove_child_membership_assignment(p_child_id uuid)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sub public.child_subscriptions%rowtype;
  v_registration public.membership_registrations%rowtype;
  v_customer_id uuid;
  v_child_name text;
  v_parent_name text;
  v_plan_name text;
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

  select ch.customer_id, ch.name, c.name
    into v_customer_id, v_child_name, v_parent_name
  from public.children ch
  left join public.customers c on c.id = ch.customer_id
  where ch.id = p_child_id;

  select name into v_plan_name from public.membership_plans where id = v_sub.plan_id;
  if v_registration.id is not null then
    v_plan_name := coalesce(v_registration.plan_name_snapshot, v_plan_name);
  end if;

  -- Insert before deleting either source row. If deletion fails, the whole
  -- transaction rolls back so the audit event cannot diverge from the action.
  insert into public.membership_assignment_removal_history (
    child_id, customer_id, child_name, parent_name, plan_id, plan_name,
    receipt_number, estimated_plan_price, membership_started_on,
    membership_expires_on, removed_by
  ) values (
    p_child_id, v_customer_id, coalesce(v_child_name, 'Child'), v_parent_name,
    v_sub.plan_id, v_plan_name, v_registration.receipt_number,
    v_registration.estimated_plan_price, v_sub.started_on, v_sub.expires_on,
    auth.uid()
  );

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
