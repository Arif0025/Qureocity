export type MembershipOption = {id: string; name: string; plan_type: 'recurring'; event_date: null; price?: number};
export type ChildChoice = {
  checkIn: boolean;
  membership: boolean;
  passId?: string;
  plan?: MembershipOption;
};
export const noVisit: ChildChoice = {checkIn: false, membership: false};

export function visitMode(choice: ChildChoice, activeMember: boolean, staff: boolean) {
  if (!choice.checkIn) return 'none';
  if (activeMember || (choice.membership && !staff)) return 'membership';
  if (choice.membership) return 'approval';
  return 'day-pass';
}

export function toggleVisit(choice: ChildChoice, key: 'checkIn' | 'membership', activeMember: boolean, staff: boolean): ChildChoice {
  const next = {...choice, [key]: !choice[key]};
  // Staff can request a plan, but a pending request cannot fund a visit.
  if (visitMode(next, activeMember, staff) === 'approval') next.checkIn = false;
  if (visitMode(next, activeMember, staff) !== 'day-pass') delete next.passId;
  if (!next.membership) delete next.plan;
  return next;
}
