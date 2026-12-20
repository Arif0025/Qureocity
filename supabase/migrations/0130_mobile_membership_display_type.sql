-- Label requests from membership history, independent of the submission form.
create or replace function public.admin_mobile_pending_registration_list(p_limit integer default 30, p_offset integer default 0)
returns json
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if not is_admin_member() then
    raise exception 'Admin access required.' using errcode = '42501';
  end if;
  return (
    select coalesce(json_agg(q.row_data order by q.submitted_at, q.registration_id), '[]'::json)
    from (
      select r.id as registration_id, r.submitted_at, json_build_object(
        'id', r.id,
        'receipt_number', r.receipt_number,
        'registration_type', r.registration_type,
        'membership_display_type', case
          when r.registration_type = 'special' then 'special'
          when exists (
              select 1 from public.membership_registrations prior
              where (prior.child_id = identity.child_id or prior.renewal_child_id = identity.child_id)
                and prior.status = 'confirmed'
                and prior.registration_type in ('new', 'renewal')
                and coalesce(prior.reviewed_at, prior.submitted_at) <= r.submitted_at
            )
            or exists (
              select 1 from public.child_subscriptions subscription
              where subscription.child_id = identity.child_id
                and subscription.started_on <= (r.submitted_at at time zone 'Asia/Kolkata')::date
            )
          then 'renewal'
          else 'new'
        end,
        'child_name', coalesce(r.child_name, rc.name, 'Existing child'),
        'child_age', date_part('year', age((now() at time zone 'Asia/Kolkata')::date, coalesce(r.date_of_birth, rc.date_of_birth))),
        'parent_name', coalesce(r.parent_name, ru.name, 'Parent unavailable'),
        'plan_name', coalesce(p.name, r.plan_name_snapshot),
        'submitted_at', r.submitted_at
      ) as row_data
      from public.membership_registrations r
      left join public.membership_plans p on p.id = r.plan_id
      left join public.children rc on rc.id = r.renewal_child_id
      left join public.customers ru on ru.id = r.renewal_customer_id
      left join lateral (
        select coalesce(r.renewal_child_id, (
          select (array_agg(child.id))[1]
          from public.customers customer
          join public.children child on child.customer_id = customer.id
          where r.registration_type = 'new'
            and customer.phone = r.phone
            and child.date_of_birth = r.date_of_birth
            and lower(btrim(child.name)) = lower(btrim(r.child_name))
          having count(*) = 1
        )) as child_id
      ) identity on true
      where r.status = 'pending'
      order by r.submitted_at, r.id
      limit greatest(1, least(coalesce(p_limit, 30), 100))
      offset greatest(coalesce(p_offset, 0), 0)
    ) q
  );
end;
$$;

notify pgrst, 'reload schema';
