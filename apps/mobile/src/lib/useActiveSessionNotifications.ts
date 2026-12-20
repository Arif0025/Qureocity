import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { supabase } from './supabase';
import { NOTIFICATION_CATEGORIES, registerNotificationCategories } from './notificationActions';
import { ensureAlertChannel } from './pushRegistration';

type ActiveSession = { session_id: string; child_name: string; start_time: string; end_time: string | null; status: string; visit_type?: string | null };
type LocalAlert = { key: string; sessionId: string; endTime: string; event: 'session_ending' | 'session_overdue'; fireAt: number; childName: string; canExtend: boolean };

const STATE_KEY = 'qureocity.local-session-alerts.v1';
const WARNING_MINUTES = 10;
const SESSION_REFRESH_MS = 30_000;
const NOTIFICATION_CHANNEL = 'staff-updates';

function alertKey(sessionId: string, endTime: string, event: LocalAlert['event']) {
  return `${sessionId}:${new Date(endTime).getTime()}:${event}`;
}

function futureFireTime(time: number, now: number) {
  return Math.max(time, now + 1_000);
}

/**
 * Schedules timed check-in alerts on this device. It reads the current active
 * list, and reconciles scheduled alerts whenever the app opens, a session
 * changes, or the app returns to the foreground. Changing end_time therefore
 * cancels the old warning/overdue notifications and arms the updated times.
 */
export function useActiveSessionNotifications(enabled = true) {
  const syncing = useRef(false);
  const queued = useRef(false);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    let debounce: ReturnType<typeof setTimeout> | null = null;

    const sync = async () => {
      if (!live) return;
      if (syncing.current) { queued.current = true; return; }
      syncing.current = true;
      try {
        const permission = await Notifications.getPermissionsAsync();
        if (!live || !permission.granted) return;
        await ensureAlertChannel();
        await registerNotificationCategories().catch(() => undefined);

        const { data, error } = await supabase.rpc('dashboard_list_checked_in_kids');
        if (!live || error) return;
        const active = ((data ?? []) as ActiveSession[]).filter(session =>
          session.status === 'active' && !!session.session_id && !!session.end_time && Number.isFinite(Date.parse(session.end_time)),
        );
        const now = Date.now();
        const desired = new Map<string, LocalAlert>();
        for (const session of active) {
          const endAt = Date.parse(session.end_time!);
          if (endAt > now) {
            const warningAt = endAt - WARNING_MINUTES * 60_000;
            const key = alertKey(session.session_id, session.end_time!, 'session_ending');
            desired.set(key, {
              key, sessionId: session.session_id, endTime: session.end_time!, event: 'session_ending',
              fireAt: futureFireTime(warningAt, now), childName: session.child_name || 'A child', canExtend: session.visit_type === 'walk_in' || session.visit_type === 'membership',
            });
          }
          const overdueKey = alertKey(session.session_id, session.end_time!, 'session_overdue');
          desired.set(overdueKey, {
            key: overdueKey, sessionId: session.session_id, endTime: session.end_time!, event: 'session_overdue',
            fireAt: futureFireTime(endAt, now), childName: session.child_name || 'A child', canExtend: session.visit_type === 'walk_in' || session.visit_type === 'membership',
          });
        }

        const scheduled = await Notifications.getAllScheduledNotificationsAsync();
        if (!live) return;
        const currentLocal = scheduled.filter(item => item.content.data?.localSessionAlert === true);
        const currentByKey = new Map(currentLocal.map(item => [String(item.content.data?.localSessionAlertKey ?? ''), item.identifier]));
        const presented = await Notifications.getPresentedNotificationsAsync();
        for (const item of presented) {
          const data = item.request.content.data;
          if (data?.localSessionAlert === true && !desired.has(String(data.localSessionAlertKey ?? ''))) {
            await Notifications.dismissNotificationAsync(item.request.identifier);
          }
        }
        const saved = await SecureStore.getItemAsync(STATE_KEY).catch(() => null);
        let known: Record<string, string> = {};
        if (saved) {
          try { known = JSON.parse(saved) as Record<string, string>; } catch { known = {}; }
        }
        const nextKnown: Record<string, string> = {};

        for (const [key, id] of currentByKey) {
          if (!desired.has(key)) await Notifications.cancelScheduledNotificationAsync(id);
          else nextKnown[key] = id;
        }

        for (const alert of desired.values()) {
          if (nextKnown[alert.key] || known[alert.key]) {
            nextKnown[alert.key] = nextKnown[alert.key] ?? known[alert.key];
            continue;
          }
          const identifier = await Notifications.scheduleNotificationAsync({
            content: {
              title: alert.event === 'session_ending' ? 'Session ending soon' : 'Session time is up',
              body: alert.event === 'session_ending'
                ? `${alert.childName}’s session is due to end in ${WARNING_MINUTES} minutes.`
                : `${alert.childName}’s session has passed its end time.`,
              sound: 'default',
              ...(alert.canExtend ? { categoryIdentifier: NOTIFICATION_CATEGORIES.sessionExtend } : {}),
              data: {
                localSessionAlert: true,
                localSessionAlertKey: alert.key,
                event: alert.event,
                session_id: alert.sessionId,
                end_time: alert.endTime,
              },
            },
            trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(alert.fireAt), channelId: NOTIFICATION_CHANNEL },
          });
          nextKnown[alert.key] = identifier;
        }

        if (live) await SecureStore.setItemAsync(STATE_KEY, JSON.stringify(nextKnown));
      } catch (error) {
        console.warn('[notifications] Could not sync active session alerts', error);
      } finally {
        syncing.current = false;
        if (queued.current && live) {
          queued.current = false;
          void sync();
        }
      }
    };

    const scheduleSync = () => {
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(() => void sync(), 350);
    };

    void sync();
    const channel = supabase.channel('mobile-local-session-alerts')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'play_sessions' }, scheduleSync)
      .subscribe();
    const interval = setInterval(() => void sync(), SESSION_REFRESH_MS);
    const appState = AppState.addEventListener('change', state => { if (state === 'active') void sync(); });

    return () => {
      live = false;
      if (debounce) clearTimeout(debounce);
      clearInterval(interval);
      appState.remove();
      void supabase.removeChannel(channel);
    };
  }, [enabled]);
}
