create or replace function public.admin_mobile_pending_registration_detail(p_registration_id uuid)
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
    select json_build_object(
      'id', r.id,
      'receipt_number', r.receipt_number,
      'registration_type', r.registration_type,
      'child_name', coalesce(r.child_name, rc.name, 'Existing child'),
      'date_of_birth', coalesce(r.date_of_birth, rc.date_of_birth),
      'gender', r.gender,
      'school', r.school,
      'interests', r.interests,
      'allergies', r.allergies,
      'medical_conditions', r.medical_conditions,
      'special_instructions', r.special_instructions,
      'parent_name', coalesce(r.parent_name, ru.name, 'Parent unavailable'),
      'phone', coalesce(r.phone, ru.phone),
      'secondary_phone', r.secondary_phone,
      'address', r.address,
      'plan_name', coalesce(p.name, r.plan_name_snapshot),
      'previous_plan_name', previous.plan_name,
      'plan_event_date', p.event_date,
      'special_event_date', r.special_event_date,
      'how_heard', r.how_heard,
      'photo_consent', r.photo_consent,
      'whatsapp_consent', r.whatsapp_consent,
      'submitted_at', r.submitted_at
    )
    from public.membership_registrations r
    left join public.membership_plans p on p.id = r.plan_id
    left join public.children rc on rc.id = r.renewal_child_id
    left join public.customers ru on ru.id = r.renewal_customer_id
    left join lateral (
      select coalesce(prior.plan_name_snapshot, prior_plan.name) as plan_name
      from public.membership_registrations prior
      left join public.membership_plans prior_plan on prior_plan.id = prior.plan_id
      where r.renewal_child_id is not null
        and (prior.child_id = r.renewal_child_id or prior.renewal_child_id = r.renewal_child_id)
        and prior.status = 'confirmed'
        and prior.registration_type in ('new', 'renewal')
        and prior.reviewed_at <= r.submitted_at
      order by prior.reviewed_at desc, prior.submitted_at desc, prior.id desc
      limit 1
    ) previous on true
    where r.id = p_registration_id and r.status = 'pending'
  );
end;
$$;

notify pgrst, 'reload schema';
