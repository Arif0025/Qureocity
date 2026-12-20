import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { supabase } from './supabase';
import { ensureAlertChannel } from './pushRegistration';

export type ReminderParty = {
  id: string;
  status: 'confirmed' | 'cancelled';
  child_name: string;
  parent_name: string;
  phone: string;
  plan_name: string;
  area_type: 'party_room' | 'entire_play_area';
  kids_count: number;
  adults_count: number;
  duration_minutes: number;
  starts_at: string;
  ends_at: string;
  custom_request: boolean;
  request_message: string | null;
  special_notes: string | null;
  cancelled_at: string | null;
};
type Feed = { reminders_enabled: boolean; staff_reminders_enabled?: boolean; parties: ReminderParty[] };
type PlannedReminder = { key: string; fireAt: number; title: string; body: string; partyId: string };

const STATE_KEY = 'qureocity.party-reminders.v1';
const CHANNEL = 'staff-updates';
const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;
const REFRESH_MS = 10 * 60_000;

const istParts = (time: number) => {
  const shifted = new Date(time + IST_OFFSET_MS);
  return { y: shifted.getUTCFullYear(), m: shifted.getUTCMonth(), d: shifted.getUTCDate() };
};
/** A wall-clock time in India on the same calendar day as `time`, shifted by `dayOffset` days. */
const istAt = (time: number, dayOffset: number, hour: number, minute = 0) => {
  const { y, m, d } = istParts(time);
  return Date.UTC(y, m, d + dayOffset, hour, minute) - IST_OFFSET_MS;
};
const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
const dayLabel = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short' });
const areaLabel = (area: string) => (area === 'entire_play_area' ? 'Entire play area' : 'Party room');
const childLabel = (party: ReminderParty) => (party.child_name?.trim() ? `${party.child_name.trim()}’s party` : 'A party');

function plan(parties: ReminderParty[], now: number): PlannedReminder[] {
  const out: PlannedReminder[] = [];
  for (const party of parties) {
    if (party.status !== 'confirmed') continue;
    const start = Date.parse(party.starts_at);
    if (!Number.isFinite(start) || start <= now) continue;
    const guests = `${party.kids_count} kids, ${party.adults_count} adults`;
    const note = party.special_notes?.trim() ? ` · Note: ${party.special_notes.trim().slice(0, 90)}` : '';
    const twoDays = istAt(start, -2, 10);
    if (twoDays > now) {
      out.push({
        key: `${party.id}:${party.starts_at}:two_days`, partyId: party.id, fireAt: twoDays,
        title: 'Party in 2 days',
        body: `${childLabel(party)} · ${dayLabel(party.starts_at)}, ${clock(party.starts_at)} · ${areaLabel(party.area_type)} · ${guests}${note}`,
      });
    }
    let dayOf = istAt(start, 0, 9);
    if (dayOf > start - 60 * 60_000) dayOf = start - 2 * 60 * 60_000;
    if (dayOf > now) {
      out.push({
        key: `${party.id}:${party.starts_at}:day_of`, partyId: party.id, fireAt: dayOf,
        title: 'Party today',
        body: `${childLabel(party)} at ${clock(party.starts_at)} · ${areaLabel(party.area_type)} · ${guests}${note}`,
      });
    }
  }
  return out;
}

/**
 * Loads upcoming parties for this signed-in admin or active staff member and
 * keeps local reminders in step: 2 days before (10 AM) and on the day (9 AM,
 * or 2 hours before an early party). Cancelled or moved parties lose their old
 * reminders the next time the app syncs; the server also sends an immediate
 * "Party cancelled" / "Party changed" notification.
 */
export function usePartyReminders({ live = false }: { live?: boolean } = {}) {
  const [parties, setParties] = useState<ReminderParty[]>([]);
  const [available, setAvailable] = useState(false);
  const syncing = useRef(false);
  const queued = useRef(false);
  const alive = useRef(true);

  const sync = useCallback(async () => {
    if (syncing.current) { queued.current = true; return; }
    syncing.current = true;
    try {
      const { data, error } = await supabase.rpc('party_reminder_feed');
      if (!alive.current) return;
      if (error) { setAvailable(false); return; } // migration not applied yet, or signed out
      const feed = (data ?? { reminders_enabled: false, parties: [] }) as Feed;
      const list = Array.isArray(feed.parties) ? feed.parties : [];
      setParties(list);
      setAvailable(true);

      const permission = await Notifications.getPermissionsAsync();
      if (permission.granted) await ensureAlertChannel();
      const desired = new Map((feed.reminders_enabled && permission.granted ? plan(list, Date.now()) : []).map(item => [item.key, item]));
      const scheduled = await Notifications.getAllScheduledNotificationsAsync();
      const ours = scheduled.filter(item => item.content.data?.partyReminder === true);
      const nextKnown: Record<string, string> = {};
      for (const item of ours) {
        const key = String(item.content.data?.partyReminderKey ?? '');
        if (desired.has(key) && !nextKnown[key]) nextKnown[key] = item.identifier;
        else await Notifications.cancelScheduledNotificationAsync(item.identifier);
      }
      for (const reminder of desired.values()) {
        if (nextKnown[reminder.key]) continue;
        nextKnown[reminder.key] = await Notifications.scheduleNotificationAsync({
          content: {
            title: reminder.title,
            body: reminder.body,
            sound: 'default',
            data: { partyReminder: true, partyReminderKey: reminder.key, event: 'party_reminder', booking_id: reminder.partyId },
          },
          trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(reminder.fireAt), channelId: CHANNEL },
        });
      }
      await SecureStore.setItemAsync(STATE_KEY, JSON.stringify(nextKnown)).catch(() => undefined);
    } catch (error) {
      console.warn('[party reminders] sync failed', error);
    } finally {
      syncing.current = false;
      if (queued.current && alive.current) { queued.current = false; void sync(); }
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void sync();
    const timer = setInterval(() => void sync(), REFRESH_MS);
    const appState = AppState.addEventListener('change', state => { if (state === 'active') void sync(); });
    // A party notification arriving while the app is open means something changed.
    const received = Notifications.addNotificationReceivedListener(notification => {
      if (notification.request.content.data?.event === 'party_update') void sync();
    });
    let debounce: ReturnType<typeof setTimeout> | null = null;
    const channel = live ? supabase.channel('mobile-party-reminders')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'party_bookings' }, () => {
        if (debounce) clearTimeout(debounce);
        debounce = setTimeout(() => void sync(), 600);
      })
      .subscribe() : null;
    return () => {
      alive.current = false;
      clearInterval(timer);
      appState.remove();
      received.remove();
      if (debounce) clearTimeout(debounce);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [live, sync]);

  return { parties, available, refresh: sync };
}
