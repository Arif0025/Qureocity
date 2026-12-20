-- Enforce valid ages on future writes. Legacy rows can be corrected in place.
alter table public.membership_plans
  add constraint membership_plans_age_range_check
  check (
    (min_age is null or min_age >= 0)
    and (max_age is null or max_age >= 0)
    and (min_age is null or max_age is null or min_age <= max_age)
  ) not valid;
