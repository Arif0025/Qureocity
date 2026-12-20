import { widgetConfig, refreshInterval } from './widgetConfig';
import { useEffect, useRef } from 'react';
import { AppState, Linking, Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import * as Tasks from 'expo-task-manager';
import * as Background from 'expo-background-task';
import * as SecureStore from 'expo-secure-store';
import { supabase } from './supabase';
import { adminRows, CHECKED_FINDINGS_KEY, widgetData, type Snapshot } from './widgetData';

const native = requireOptionalNativeModule<{
  installed(): boolean;
  setAdmin(admin: boolean): void;
  publish(json: string | null): Promise<void>;
}>('QureoFloor');
const task = 'qureocity-floor-refresh';
let generation = 0;
let enabled = true;

export async function refreshWidgets() {
  if (!native || !enabled || !native.installed()) return true;
  const request = ++generation;
  try {
    const {data, error} = await supabase.rpc('mobile_widget_snapshot');
    const snapshot = data as Snapshot | null;
    const session = (await supabase.auth.getSession()).data.session;
    const saved = snapshot?.role === 'admin' ? await SecureStore.getItemAsync(CHECKED_FINDINGS_KEY) : null;
    if (request !== generation) return true;
    if (error || !snapshot || snapshot.owner !== session?.user.id) {
      await native.publish(null);
      return false;
    }
    const config = widgetConfig[snapshot.role];
    // The original snapshot omits admin deadlines and punch times.
    let team;
    if (snapshot.role === 'admin') {
      const day = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
      const [floor, roster] = await Promise.all([
        supabase.rpc('dashboard_list_checked_in_kids'),
        supabase.rpc('dashboard_list_team_on_day', {p_day: day}),
      ]);
      if (request !== generation) return true;
      if (floor.error || roster.error) throw floor.error ?? roster.error;
      const rows = adminRows(floor.data ?? [], roster.data ?? [], config);
      snapshot.kids = rows.kids;
      team = rows.staff;
    }
    const tile = widgetData(snapshot, JSON.parse(saved || '[]'), config);
    const staff = config.show.staff ? team : undefined;
    await native.publish(JSON.stringify({...tile, kids:tile.kids.slice(0,4),
      staff:staff?.slice(0,4), staffCount:staff?.length, format:2}));
    return true;
  } catch {
    if (request === generation) await native.publish(null).catch(() => undefined);
    return false;
  }
}

if (native) Tasks.defineTask(task, async () => (await refreshWidgets())
  ? Background.BackgroundTaskResult.Success : Background.BackgroundTaskResult.Failed);

// Expo ignores register calls for an existing task. Serialize account changes and
// replace the registration only when an OTA actually changes its interval.
let scheduling = Promise.resolve();
function schedule(interval: number | null) {
  scheduling = scheduling.then(async () => {
    const current = await Tasks.getTaskOptionsAsync<{minimumInterval: number}>(task);
    if (current && current.minimumInterval === interval) return;
    if (current) await Background.unregisterTaskAsync(task);
    if (interval !== null) await Background.registerTaskAsync(task, {minimumInterval: interval});
  }).catch(() => console.warn('Widget background refresh could not be scheduled'));
}

export function useWidgetSession(owner: string | null, role: keyof typeof widgetConfig | undefined, loading: boolean) {
  useEffect(() => {
    if (!native || loading) return;
    native.setAdmin(Boolean(owner && role === 'admin'));
    enabled = !!owner;
    generation++;
    if (!owner || !role) {
      void native.publish(null).catch(() => undefined);
      schedule(null);
      return;
    }
    const config = widgetConfig[role];
    schedule(refreshInterval(config));
    void refreshWidgets();
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active' && config.refreshOnResume) void refreshWidgets();
    });
    return () => { generation++; sub.remove(); };
  }, [owner, role, loading]);
}

let initialHandled = false;
export function useWidgetLink(role: 'staff' | 'admin', open: (scan: boolean, list?: 'kids' | 'staff') => void) {
  const callback = useRef(open);
  callback.current = open;
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    let active = true;
    function handle(url: string | null) {
      if (!active) return;
      if (role === 'admin' && (url === 'qureocity://widget/admin/kids' || url === 'qureocity://widget/admin/staff')) {
        callback.current(false, url.endsWith('/kids') ? 'kids' : 'staff');
        return;
      }
      const scan = role === 'staff' && url === 'qureocity://widget/punch';
      if (scan || url === 'qureocity://widget/open' || url === 'qureocity://widget/' + role) callback.current(scan);
    }
    const sub = Linking.addEventListener('url', event => { initialHandled = true; handle(event.url); });
    void Linking.getInitialURL().then(url => {
      if (!active || initialHandled) return;
      initialHandled = true;
      handle(url ?? null);
    });
    return () => { active = false; sub.remove(); };
  }, [role]);
}
