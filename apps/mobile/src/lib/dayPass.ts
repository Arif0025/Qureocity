export type DayPassPlan = {
  id: string;
  name: string;
  duration_mins: number | null;
  price: number;
  active: boolean;
};

export type DayPassOptions = {
  plans: Omit<DayPassPlan, 'active'>[];
  covered_child_ids: string[];
  catalog_configured?: boolean;
};

export function dayPassDraft(plan?: DayPassPlan) {
  return {
    name: plan?.name ?? '',
    minutes: plan ? plan.duration_mins?.toString() ?? '' : '60',
    price: plan ? String(plan.price) : '',
    unlimited: !!plan && plan.duration_mins == null,
    active: plan?.active ?? true,
  };
}

export function dayPassPayload(draft: ReturnType<typeof dayPassDraft>) {
  const name = draft.name.trim();
  const price = draft.price.trim().replace(',', '.');
  const duration = draft.minutes.trim();
  if (!name) return 'Enter a pass name.';
  if (!draft.unlimited && (!/^\d{1,4}$/.test(duration) || Number(duration) < 1 || Number(duration) > 1440)) {
    return 'Choose a duration from 1 to 1,440 minutes, or select Unlimited.';
  }
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(price)) return 'Enter a non-negative rupee amount with up to two decimal places.';
  return { name, duration_mins: draft.unlimited ? null : Number(duration), price: Number(price), active: draft.active };
}

export function dayPassDuration(minutes: number | null) {
  if (minutes == null) return 'Unlimited';
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return hours ? `${hours}h${remainder ? ` ${remainder}m` : ''}` : `${minutes} min`;
}
