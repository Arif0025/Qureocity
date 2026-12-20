create or replace function public.admin_delete_daily_log_checkin(
  p_session_id uuid,
  p_restore_membership_visit boolean default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_child_id uuid;
  v_visit_day date;
  v_visit_type text;
  v_walkin_price numeric(10, 2);
  v_max_visits integer;
  v_visits_used integer;
  v_plan_name text;
  v_subscription_found boolean := false;
begin
  if not public.is_admin_member() then
    raise exception 'Not authorized.' using errcode = 'P0001';
  end if;

  select ps.child_id, (ps.start_time at time zone 'Asia/Kolkata')::date,
         ps.revenue_visit_type, ps.estimated_walkin_price
    into v_child_id, v_visit_day, v_visit_type, v_walkin_price
  from public.play_sessions ps
  where ps.id = p_session_id;

  if not found then
    return jsonb_build_object('success', false, 'reason', 'not_found');
  end if;

  perform pg_advisory_xact_lock(hashtext(v_child_id::text));

  if v_visit_type = 'membership' then
    select cs.max_visits, cs.visits_used, mp.name
      into v_max_visits, v_visits_used, v_plan_name
    from public.child_subscriptions cs
    left join public.membership_plans mp on mp.id = cs.plan_id
    where cs.child_id = v_child_id
      and cs.max_visits is not null
      and coalesce(cs.visits_used, 0) > 0
      and cs.started_on <= v_visit_day
      and (cs.expires_on is null or cs.expires_on >= v_visit_day)
    for update of cs;
    v_subscription_found := found;
  end if;

  if v_subscription_found and p_restore_membership_visit is null then
    return jsonb_build_object(
      'success', false,
      'needs_visit_restore_choice', true,
      'plan_name', v_plan_name,
      'max_visits', v_max_visits,
      'visits_used', v_visits_used
    );
  end if;

  if p_restore_membership_visit is true and not v_subscription_found then
    raise exception 'The limited membership visit could not be matched. Refresh the Daily Log and try again.' using errcode = 'P0001';
  end if;

  if v_subscription_found and p_restore_membership_visit is true then
    update public.child_subscriptions
    set visits_used = visits_used - 1, updated_at = now()
    where child_id = v_child_id and visits_used > 0;
    if not found then
      raise exception 'The membership visit count changed. Refresh the Daily Log and try again.' using errcode = 'P0001';
    end if;
  end if;

  delete from public.play_sessions where id = p_session_id;
  if not found then
    raise exception 'The check-in changed while it was being deleted. Refresh the Daily Log and try again.' using errcode = 'P0001';
  end if;

  return jsonb_build_object(
    'success', true,
    'session_id', p_session_id,
    'revenue_removed', case when v_visit_type = 'walk_in' then coalesce(v_walkin_price, 0) else 0 end,
    'membership_visit_restored', coalesce(p_restore_membership_visit, false) and v_subscription_found
  );
end;
$$;

revoke all on function public.admin_delete_daily_log_checkin(uuid, boolean) from public, anon;
grant execute on function public.admin_delete_daily_log_checkin(uuid, boolean) to authenticated;
notify pgrst, 'reload schema';
