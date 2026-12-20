export function planWholeNumber(value: string, minimum: number) {
  const text = value.trim();
  const number = Number(text);
  return /^\d+$/.test(text) && number >= minimum && number <= 2_147_483_647 ? number : undefined;
}

export function planPrice(value: string) {
  const text = value.trim().replace(',', '.');
  const number = Number(text);
  return /^\d+(\.\d{1,2})?$/.test(text) && number <= 99_999_999.99 ? number : undefined;
}

export function planVisitHours(value: string) {
  const text = value.trim().replace(',', '.');
  const number = Number(text);
  return /^\d*\.?\d+$/.test(text) && Number.isFinite(number) && number >= 0.5 ? number : undefined;
}

export function planAgeRange(minimum: string, maximum: string) {
  const min = minimum.trim() ? planWholeNumber(minimum, 0) : null;
  const max = maximum.trim() ? planWholeNumber(maximum, 0) : null;
  if (min === undefined || max === undefined) return 'Ages must be whole numbers of 0 or more.';
  if (min !== null && max !== null && min > max) return 'Minimum age cannot exceed maximum age.';
  return { min_age: min, max_age: max };
}

export function isPlanEventDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function partyBookingWindow(open: string, close: string) {
  const minutes = (value: string) => {
    const parts = /^(\d{2}):(\d{2})(?::(\d{2}(?:\.\d+)?))?$/.exec(value);
    const hours = Number(parts?.[1]), minutes = Number(parts?.[2]), seconds = Number(parts?.[3] ?? 0);
    return hours < 24 && minutes < 60 && seconds < 60 ? hours * 60 + minutes + seconds / 60 : NaN;
  };
  const duration = minutes(close) - minutes(open);
  return duration > 0 ? Math.floor(duration) : undefined;
}
