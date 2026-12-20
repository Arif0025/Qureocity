export function venueDays(start: string, end: string) {
  const days: string[] = [];
  const cursor = new Date(`${start.slice(0, 10)}T00:00:00Z`);
  const last = new Date(`${end.slice(0, 10)}T00:00:00Z`);
  while (cursor <= last && days.length < 92) {
    if (cursor.getUTCDay() !== 2) days.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return days;
}
