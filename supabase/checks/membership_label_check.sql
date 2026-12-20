-- Read-only check (changes nothing). Paste into the Supabase SQL editor.
-- Lists children whose membership history may be labelled wrongly:
--   first_saved_as_renewal : the child's earliest confirmed membership is stored as a renewal
--                            (the app now shows it as "First membership").
--   possible_accidental    : two confirmed memberships for the same child added within 7 days
--                            of each other - one of them may have been assigned by mistake.
with history as (
  select coalesce(r.renewal_child_id, r.child_id) as child_id, r.id, r.receipt_number, r.registration_type,
    coalesce(r.reviewed_at, r.submitted_at) as added_at, r.membership_started_on, r.membership_expires_on,
    coalesce(r.plan_name_snapshot, p.name) as plan_name,
    row_number() over (partition by coalesce(r.renewal_child_id, r.child_id) order by coalesce(r.reviewed_at, r.submitted_at), r.id) as position,
    lag(coalesce(r.reviewed_at, r.submitted_at)) over (partition by coalesce(r.renewal_child_id, r.child_id) order by coalesce(r.reviewed_at, r.submitted_at), r.id) as previous_added_at
  from public.membership_registrations r
  left join public.membership_plans p on p.id = r.plan_id
  where r.status = 'confirmed' and r.registration_type in ('new', 'renewal')
    and coalesce(r.renewal_child_id, r.child_id) is not null
)
select case when h.position = 1 then 'first_saved_as_renewal' else 'possible_accidental' end as issue,
  c.name as child, cu.name as parent, cu.phone, h.receipt_number, h.plan_name, h.registration_type as saved_as,
  (h.added_at at time zone 'Asia/Kolkata')::date as added_on, h.membership_started_on, h.membership_expires_on,
  (select count(*) from public.membership_assignment_removal_history x where x.child_id = h.child_id) as removed_assignments
from history h
join public.children c on c.id = h.child_id
left join public.customers cu on cu.id = c.customer_id
where (h.position = 1 and h.registration_type = 'renewal')
   or (h.position > 1 and h.added_at - h.previous_added_at < interval '7 days')
order by issue, child, added_on;
