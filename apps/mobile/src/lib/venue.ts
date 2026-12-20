export const VENUE_CAPACITY = 60;

export type VenueVisit = { start_time: string; ended_at: string | null; status: string };
export type VenueMetrics = { peakPeriod: string | null; peakCheckins: number; avgMinutes: number | null };

const venueHour = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata', hour: '2-digit', hourCycle: 'h23',
});
const formatHour = (hour: number) => String(hour % 24).padStart(2, '0') + ':00';

export function summarizeVenueVisits(rows: VenueVisit[]): VenueMetrics {
  const hourlyCheckins = Array<number>(24).fill(0);
  let completed = 0;
  let totalMinutes = 0;
  for (const row of rows) {
    const start = Date.parse(row.start_time);
    if (!Number.isFinite(start)) continue;
    hourlyCheckins[Number(venueHour.format(start))]++;

    const end = Date.parse(row.ended_at ?? '');
    if (row.status === 'completed' && end > start) {
      totalMinutes += (end - start) / 60_000;
      completed++;
    }
  }
  const peakCheckins = Math.max(...hourlyCheckins);
  const peakHour = hourlyCheckins.indexOf(peakCheckins);
  return {
    peakPeriod: peakCheckins ? `${formatHour(peakHour)}–${formatHour(peakHour + 1)}` : null,
    peakCheckins,
    avgMinutes: completed ? Math.round(totalMinutes / completed) : null,
  };
}
