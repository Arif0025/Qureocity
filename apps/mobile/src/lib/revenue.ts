export type RevenueEstimate = {
  membership: number;
  walk_in: number;
  special: number;
  party?: number;
  party_priced?: number;
  party_unpriced?: number;
  priced: number;
  unpriced: number;
};

export function formatRevenue(amount: number) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency', currency: 'INR', maximumFractionDigits: 2, minimumFractionDigits: 0,
  }).format(amount);
}

export function estimatedRevenue(estimate: RevenueEstimate | null | undefined) {
  if (!estimate) return null;
  const priced = estimate.priced + (estimate.party_priced ?? Number(Boolean(estimate.party)));
  if (!priced && missingRevenuePrices(estimate)) return null;
  return estimate.membership + estimate.walk_in + estimate.special + (estimate.party ?? 0);
}

export function missingRevenuePrices(estimate: RevenueEstimate | null | undefined) {
  return (estimate?.unpriced ?? 0) + (estimate?.party_unpriced ?? 0);
}

export function shiftRevenueDay(day: string, offset: number) {
  return new Date(Date.parse(day) + offset * 86_400_000).toISOString().slice(0, 10);
}

export function revenueMonthRange(month: string, today: string) {
  const nextMonth = new Date(month);
  nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
  const lastDay = shiftRevenueDay(nextMonth.toISOString().slice(0, 10), -1);
  return { start: month, end: lastDay < today ? lastDay : today };
}

export const MAX_REVENUE_RANGE_DAYS = 31;

export function revenueDayCount(start: string, end: string) {
  return (Date.parse(end) - Date.parse(start)) / 86_400_000 + 1;
}

export function isRevenueRangeAllowed(start: string, end: string) {
  const days = revenueDayCount(start, end);
  return Number.isInteger(days) && days >= 1 && days <= MAX_REVENUE_RANGE_DAYS;
}

export function estimateProfit(revenue: number, expenses: string[]) {
  let expensePaise = 0;
  for (const entry of expenses) {
    const amount = entry.trim().replace(',', '.');
    if (!amount) continue;
    if (!/^\d{1,9}(\.\d{0,2})?$/.test(amount)) return null;
    const [rupees, paise = ''] = amount.split('.');
    expensePaise += Number(rupees) * 100 + Number(paise.padEnd(2, '0'));
  }
  return { expenses: expensePaise / 100, profit: (Math.round(revenue * 100) - expensePaise) / 100 };
}
