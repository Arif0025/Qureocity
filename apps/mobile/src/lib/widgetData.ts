import type { WidgetConfig } from './widgetConfig';

export type Finding = {
  day: string; kind: string; subject_id: string | null;
  details: { punches?: unknown; visits?: unknown; price_items?: unknown };
};
export const CHECKED_FINDINGS_KEY = 'qc_checked_daily_findings';
export const checkKey = (item: Finding) => [item.day, item.kind, item.subject_id,
  JSON.stringify(item.details.punches ?? item.details.visits ?? item.details.price_items ?? '')].join('|');

export function deadline(value?: string | null) {
  return value ? Date.parse(value) || 0 : 0;
}

// Earlier deadlines always precede later ones, even as timers cross zero.
export function urgency(a: number, b: number) {
  return (a || Number.MAX_SAFE_INTEGER) - (b || Number.MAX_SAFE_INTEGER);
}

export type Snapshot = {
  owner: string; total: number; kids: {name: string; end: string | null}[];
} & ({role: 'admin'; pending: number; checks: Finding[]; staff: string[]}
  | {role: 'staff'; onDuty: boolean});

type TeamRow = {employee_name: string; role?: string; status: string; punch_in: string | null};
type KidRow = {child_name: string; end_time: string | null};

export function adminRows(kids: KidRow[], team: TeamRow[], config: WidgetConfig) {
  const staff = team.filter(row => row.status === 'present' && row.role !== 'admin')
    .map(row => ({name: row.employee_name, punch: deadline(row.punch_in)}));
  if (config.staffOrder !== 'source') staff.sort((a,b) => a.name.localeCompare(b.name));
  if (config.staffOrder === 'reverse') staff.reverse();
  return {kids: kids.map(k => ({name:k.child_name, end:k.end_time})), staff};
}

export function widgetData(data: Snapshot, checked: string[], config?: WidgetConfig) {
  const kids = data.kids.map(k => ({name: k.name, until: deadline(k.end)}));
  const order = config?.kidOrder ?? (data.role === 'staff' ? 'urgency' : 'name');
  if (order === 'urgency') kids.sort((a, b) => urgency(a.until, b.until));
  if (order === 'name') kids.sort((a, b) => a.name.localeCompare(b.name));
  // Existing Android builds pick a palette using system night mode. Supply the
  // selected palette for both modes when the widget theme is pinned.
  const pinned = config?.theme === 'light' || config?.theme === 'dark' ? config[config.theme] : null;
  const base = {at: Date.now(), role: data.role, total: data.total,
    config: pinned ? {...config, light: pinned, dark: pinned} : config, kidCount: data.kids.length,
    kids: config?.show.kids === false ? [] : kids};
  if (data.role === 'staff') {
    return {...base, onDuty: data.onDuty};
  }
  const dismissed = new Set(checked);
  const staff = config?.show.staff === false ? [] : [...data.staff];
  if (config?.staffOrder !== 'source') staff.sort((a, b) => a.localeCompare(b));
  if (config?.staffOrder === 'reverse') staff.reverse();
  return {...base, staff, staffCount: data.staff.length,
    attention: data.pending + data.checks.filter(item => !dismissed.has(checkKey(item))).length};
}
