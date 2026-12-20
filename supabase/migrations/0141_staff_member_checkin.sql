-- Allow employees as well as admins to check members in with a selected
-- included visit length from the staff directory.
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
  if not (public.is_admin_member() or public.is_staff_member()) then
    raise exception 'Staff access required.' using errcode = '42501';
  end if;
  if p_duration_mins not in (60, 120) then
    raise exception 'Choose a 1-hour or 2-hour visit.' using errcode = '22023';
  end if;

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

notify pgrst, 'reload schema';
