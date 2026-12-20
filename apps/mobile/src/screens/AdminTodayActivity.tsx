import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { supabase } from '../lib/supabase';
import { useAppTheme, type StitchPalette } from '../theme/ThemeContext';
import Icon, { type IconName } from '../components/Icon';
import StaggeredEntrance from '../components/StaggeredEntrance';

type Kind =
  | 'checkin_requested' | 'child_checkin' | 'checkin_discarded' | 'child_checkout' | 'auto_checkout'
  | 'membership_submitted' | 'membership_added' | 'membership_confirmed' | 'membership_discarded' | 'membership_removed'
  | 'party_submitted' | 'party_quoted' | 'party_confirmed' | 'party_cancelled' | 'party_edited'
  | 'special_pass_added'
  | 'staff_punch_in' | 'staff_punch_out';
type ActorType = 'customer' | 'staff' | 'admin' | 'system' | 'unknown';
type ActivityEvent = {
  id: number | string; at: string; kind: Kind; subject_id: string | null;
  child_name: string | null; parent_name: string | null; detail: string | null;
  actor_name: string; actor_type: ActorType;
};
type Feed = { day: string; counts: { checkins: number; checkouts: number; requests: number }; events: ActivityEvent[] };
type Filter = 'all' | 'visits' | 'punches' | 'requests';
type PunchRow = {
  id: string; punch_in: string; punch_out: string | null;
  auto_punched_out: boolean; admin_punched_in: boolean; admin_punched_out: boolean;
  employees: { name: string } | null;
};

const REFRESH_MS = 45_000;
const COUNT_FILTERS: { value: Exclude<Filter, 'all'>; label: string }[] = [
  { value: 'visits', label: 'Check-in / out' },
  { value: 'punches', label: 'Punch in / out' },
  { value: 'requests', label: 'Requests' },
];

const indiaToday = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
const shiftDay = (day: string, by: number) => {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + by);
  return date.toISOString().slice(0, 10);
};
const dayLabel = (day: string | null) => {
  if (day === null) return 'Last 24 hours';
  const today = indiaToday();
  const pretty = new Date(`${day}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  if (day === today) return `Today · ${pretty}`;
  if (day === shiftDay(today, -1)) return `Yesterday · ${pretty}`;
  return pretty;
};
const timeLabel = (at: string) => new Date(at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

function matches(filter: Filter, kind: Kind) {
  if (filter === 'all') return true;
  if (filter === 'visits') return kind === 'checkin_requested' || kind === 'child_checkin' || kind === 'checkin_discarded'
    || kind === 'child_checkout' || kind === 'auto_checkout';
  if (filter === 'punches') return kind === 'staff_punch_in' || kind === 'staff_punch_out';
  return kind.startsWith('membership_') || kind.startsWith('party_') || kind === 'special_pass_added';
}

/** "Renewal", "Special day" or "Membership", from the saved detail line. */
function requestType(event: ActivityEvent) {
  const first = event.detail?.split(' · ')[0] ?? '';
  if (first === 'Renewal') return 'Renewal';
  if (first === 'Special day') return 'Special day';
  return 'Membership';
}

function describe(event: ActivityEvent): { title: string; icon: IconName; tone: 'good' | 'info' | 'warn' | 'bad' | 'plain' } {
  const child = event.child_name?.trim() || 'A child';
  switch (event.kind) {
    case 'checkin_requested': return { title: `${child} asked to check in`, icon: 'clock', tone: 'warn' };
    case 'child_checkin': return { title: `${child} checked in`, icon: 'personAdd', tone: 'good' };
    case 'checkin_discarded': return { title: `${child}’s check-in was declined`, icon: 'close', tone: 'bad' };
    case 'child_checkout': return { title: `${child} checked out`, icon: 'logout', tone: 'plain' };
    case 'auto_checkout': return { title: `${child} was checked out automatically`, icon: 'hourglass', tone: 'plain' };
    case 'membership_submitted': return { title: `${requestType(event)} request for ${child}`, icon: 'requests', tone: 'warn' };
    case 'membership_added': return { title: `${requestType(event)} added for ${child}`, icon: 'planCard', tone: 'info' };
    case 'membership_confirmed': return { title: `${requestType(event)} approved for ${child}`, icon: 'check', tone: 'good' };
    case 'membership_discarded': return { title: `${requestType(event)} declined for ${child}`, icon: 'close', tone: 'bad' };
    case 'membership_removed': return { title: `${requestType(event)} record removed for ${child}`, icon: 'close', tone: 'bad' };
    case 'party_submitted': return { title: `Party request for ${child}`, icon: 'party', tone: 'warn' };
    case 'party_quoted': return { title: `Party quote sent for ${child}`, icon: 'rupee', tone: 'info' };
    case 'party_confirmed': return { title: `Party confirmed for ${child}`, icon: 'party', tone: 'good' };
    case 'party_cancelled': return { title: `Party cancelled for ${child}`, icon: 'close', tone: 'bad' };
    case 'party_edited': return { title: `Party details changed for ${child}`, icon: 'party', tone: 'info' };
    case 'special_pass_added': return { title: `Special day pass added for ${child}`, icon: 'planCard', tone: 'info' };
    case 'staff_punch_in': return { title: `${event.actor_name} punched in`, icon: 'staff', tone: 'good' };
    case 'staff_punch_out': return { title: `${event.actor_name} punched out`, icon: 'logout', tone: 'plain' };
    // A kind this app version doesn't know yet (added by a newer migration)
    // must never crash the screen: show it as a plain entry.
    default: return { title: event.detail?.trim() || `Activity for ${child}`, icon: 'clock', tone: 'plain' };
  }
}

/** Staff punches for the window, as feed rows. Admins can read every attendance row. */
async function loadPunchEvents(day: string | null): Promise<ActivityEvent[] | null> {
  const end = day === null ? Date.now() : Date.parse(`${day}T00:00:00+05:30`) + 86_400_000;
  const start = end - 86_400_000;
  const startIso = new Date(start).toISOString();
  const { data, error } = await supabase.from('attendance_logs')
    .select('id,punch_in,punch_out,auto_punched_out,admin_punched_in,admin_punched_out,employees(name)')
    .lt('punch_in', new Date(end).toISOString())
    .or(`punch_in.gte.${startIso},punch_out.gte.${startIso}`)
    .order('punch_in', { ascending: false }).limit(200);
  if (error) return null;
  const inWindow = (at: string) => { const time = Date.parse(at); return time >= start && time < end; };
  const events: ActivityEvent[] = [];
  for (const row of (data ?? []) as unknown as PunchRow[]) {
    const name = row.employees?.name?.trim() || 'Staff member';
    const base = { subject_id: null, child_name: null, parent_name: null, actor_name: name };
    if (inWindow(row.punch_in)) events.push({ ...base, id: `in:${row.id}`, at: row.punch_in, kind: 'staff_punch_in',
      detail: row.admin_punched_in ? 'Added by an admin' : null, actor_type: row.admin_punched_in ? 'admin' : 'staff' });
    if (row.punch_out && inWindow(row.punch_out)) events.push({ ...base, id: `out:${row.id}`, at: row.punch_out, kind: 'staff_punch_out',
      detail: row.auto_punched_out ? 'Punched out automatically' : row.admin_punched_out ? 'Punched out by an admin' : null,
      actor_type: row.auto_punched_out ? 'system' : row.admin_punched_out ? 'admin' : 'staff' });
  }
  return events;
}

function actorLabel(event: ActivityEvent) {
  if (event.kind === 'staff_punch_in' || event.kind === 'staff_punch_out') {
    return event.actor_type === 'admin' ? 'Recorded by an admin' : event.actor_type === 'system' ? 'Automatic' : 'Staff QR punch';
  }
  if (event.actor_type === 'admin') return `${event.actor_name} · Admin`;
  if (event.actor_type === 'staff') return `${event.actor_name} · Staff`;
  if (event.actor_type === 'customer') return event.parent_name ? `${event.parent_name} at the kiosk` : 'Customer at the kiosk';
  if (event.actor_type === 'unknown') return 'Not recorded';
  return event.actor_name;
}

/** Admin Notifications > Today: everything that happened at the venue, and who did it. */
export default function AdminTodayActivity({ fontsLoaded = false }: { fontsLoaded?: boolean }) {
  const { palette } = useAppTheme();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const font = fontsLoaded ? styles.instrument : null;
  // null = rolling last 24 hours (the default); a date = that calendar day.
  const [day, setDay] = useState<string | null>(null);
  const [feed, setFeed] = useState<Feed | null>(null);
  const [punches, setPunches] = useState<ActivityEvent[]>([]);
  const [filter, setFilter] = useState<Filter>('all');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(0);

  const load = useCallback(async (mode: 'initial' | 'pull' | 'silent' = 'initial') => {
    const current = ++request.current;
    if (mode === 'initial') setLoading(true);
    if (mode === 'pull') setRefreshing(true);
    const [{ data, error: loadError }, punchEvents] = await Promise.all([
      supabase.rpc('admin_activity_feed', { p_day: day }),
      loadPunchEvents(day),
    ]);
    if (current !== request.current) return;
    setPunches(punchEvents ?? []);
    if (loadError) {
      if (mode !== 'silent') setError(loadError.code === 'PGRST202' ? 'Apply migrations 0143 and 0144 to start the activity log.' : 'Could not load today’s activity. Pull down to try again.');
    } else {
      setError('');
      setFeed(data as Feed);
    }
    setLoading(false); setRefreshing(false);
  }, [day]);

  useEffect(() => { void load('initial'); }, [load]);

  // Keep today's list fresh while it's on screen; past days don't change.
  useEffect(() => {
    if (day !== null) return;
    let timer = setInterval(() => void load('silent'), REFRESH_MS);
    const subscription = AppState.addEventListener('change', (state) => {
      clearInterval(timer);
      if (state === 'active') {
        void load('silent');
        timer = setInterval(() => void load('silent'), REFRESH_MS);
      }
    });
    return () => { clearInterval(timer); subscription.remove(); };
  }, [day, load]);

  const events = useMemo(() => [...(feed?.events ?? []), ...punches]
    .filter((event) => matches(filter, event.kind))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at)), [feed, punches, filter]);
  const isToday = day === null;
  const feedCounts = feed?.counts ?? { checkins: 0, checkouts: 0, requests: 0 };
  const counts: Record<Exclude<Filter, 'all'>, number> = {
    visits: feedCounts.checkins + feedCounts.checkouts,
    punches: punches.length,
    requests: feedCounts.requests,
  };

  const header = (
    <View>
      <View style={styles.dayRow}>
        <Pressable accessibilityRole="button" accessibilityLabel="Previous day" hitSlop={8} onPress={() => setDay((value) => shiftDay(value ?? indiaToday(), -1))} style={styles.dayArrow}>
          <Icon name="chevronLeft" size={18} color={palette.text} />
        </Pressable>
        <Text style={[styles.dayText, font]}>{dayLabel(day)}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Next day" accessibilityState={{ disabled: isToday }} disabled={isToday} hitSlop={8} onPress={() => setDay((value) => {
          if (value === null) return null;
          const next = shiftDay(value, 1);
          return next >= indiaToday() ? null : next;
        })} style={[styles.dayArrow, isToday && styles.disabled]}>
          <Icon name="chevronRight" size={18} color={palette.text} />
        </Pressable>
      </View>
      <View accessibilityRole="tablist" style={styles.counts}>
        {COUNT_FILTERS.map((option, index) => {
          const on = filter === option.value;
          return (
            <Pressable key={option.value} accessibilityRole="tab" accessibilityState={{ selected: on }}
              accessibilityHint={on ? 'Shows everything again' : `Shows only ${option.label.toLowerCase()}`}
              onPress={() => setFilter((current) => (current === option.value ? 'all' : option.value))}
              style={({ pressed }) => [styles.count, pressed && styles.pressed]}>
              <StaggeredEntrance index={index}>
                <Text style={[styles.countValue, on && styles.countValueOn, font]}>{counts[option.value]}</Text>
                <Text style={[styles.countLabel, on && styles.countLabelOn, font]} numberOfLines={1}>{option.label}</Text>
              </StaggeredEntrance>
              <View style={[styles.countBar, on && styles.countBarOn]} />
            </Pressable>
          );
        })}
      </View>
      {error ? <View accessibilityRole="alert" style={styles.error}><Text style={[styles.errorText, font]}>{error}</Text></View> : null}
      {loading ? <ActivityIndicator style={styles.spinner} color={palette.primary} /> : null}
      {!loading && !error && events.length === 0 ? (
        <Text style={[styles.empty, font]}>{filter === 'all' ? (isToday ? 'Nothing in the last 24 hours.' : 'No activity on this day.') : `No ${filter === 'requests' ? 'requests' : filter === 'punches' ? 'staff punches' : 'check-ins or check-outs'} ${isToday ? 'in the last 24 hours' : 'on this day'}.`}</Text>
      ) : null}
    </View>
  );

  return (
    <FlatList
      data={loading ? [] : events}
      keyExtractor={(item) => `${item.kind}:${item.id}`}
      renderItem={({ item, index }) => <ActivityRow event={item} index={index} styles={styles} palette={palette} font={font} />}
      ListHeaderComponent={header}
      contentContainerStyle={styles.list}
      showsVerticalScrollIndicator={false}
      initialNumToRender={14}
      windowSize={7}
      removeClippedSubviews
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load('pull')} tintColor={palette.primary} />}
    />
  );
}

type Styles = ReturnType<typeof makeStyles>;

const ActivityRow = memo(function ActivityRow({ event, index, styles, palette, font }: { event: ActivityEvent; index: number; styles: Styles; palette: StitchPalette; font: object | null }) {
  const { title, icon, tone } = describe(event);
  const toneStyle = tone === 'good' ? styles.toneGood : tone === 'bad' ? styles.toneBad : tone === 'warn' ? styles.toneWarn : tone === 'info' ? styles.toneInfo : styles.tonePlain;
  const toneColor = tone === 'good' ? palette.emerald : tone === 'bad' ? palette.crimson : palette.text;
  const row = (
    <View style={styles.row}>
      <View style={[styles.rowIcon, toneStyle]}><Icon name={icon} size={16} color={toneColor} /></View>
      <View style={styles.rowBody}>
        <Text style={[styles.rowTitle, font]} numberOfLines={2}>{title}</Text>
        {event.detail ? <Text style={[styles.rowDetail, font]} numberOfLines={1}>{event.detail}</Text> : null}
        <View style={styles.actorRow}>
          <Icon name={event.actor_type === 'customer' ? 'qr' : event.actor_type === 'system' ? 'settings' : 'profile'} size={12} color={palette.textMuted} />
          <Text style={[styles.actorText, font]} numberOfLines={1}>{actorLabel(event)}</Text>
        </View>
      </View>
      <Text style={[styles.time, font]}>{timeLabel(event.at)}</Text>
    </View>
  );
  // Only animate the first screenful; long lists stay cheap to scroll.
  return index < 8 ? <StaggeredEntrance index={index}>{row}</StaggeredEntrance> : row;
});

const makeStyles = (palette: StitchPalette) => StyleSheet.create({
  instrument: { fontFamily: 'InstrumentMedium', fontWeight: 'normal' },
  list: { paddingBottom: 24 },
  disabled: { opacity: 0.3 },
  dayRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 },
  dayArrow: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.surfaceLow },
  dayText: { color: palette.text, fontSize: 14, fontWeight: '700' },
  pressed: { opacity: 0.7 },
  counts: { flexDirection: 'row', marginTop: 14, marginBottom: 4 },
  count: { flex: 1, alignItems: 'center', paddingTop: 4 },
  countValue: { color: palette.text, fontSize: 30, fontWeight: '800', textAlign: 'center', letterSpacing: -0.5 },
  countValueOn: { color: palette.mode === 'dark' ? palette.accentYellow : palette.primary },
  countLabel: { color: palette.textMuted, fontSize: 12, fontWeight: '600', textAlign: 'center', marginTop: 1 },
  countLabelOn: { color: palette.text },
  countBar: { height: 3, width: 28, borderRadius: 2, marginTop: 8, backgroundColor: 'transparent' },
  countBarOn: { backgroundColor: palette.mode === 'dark' ? palette.accentYellow : palette.primary },
  error: { backgroundColor: palette.crimsonBg, borderRadius: 12, padding: 12, marginTop: 8 },
  errorText: { color: palette.crimson, fontSize: 12, lineHeight: 18 },
  spinner: { marginTop: 24 },
  empty: { color: palette.textMuted, fontSize: 13, textAlign: 'center', marginTop: 28 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.outline },
  rowIcon: { width: 34, height: 34, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  toneGood: { backgroundColor: palette.emeraldBg },
  toneBad: { backgroundColor: palette.crimsonBg },
  toneWarn: { backgroundColor: palette.amberBg },
  toneInfo: { backgroundColor: palette.indigoBg },
  tonePlain: { backgroundColor: palette.slateBg },
  rowBody: { flex: 1, minWidth: 0 },
  rowTitle: { color: palette.text, fontSize: 13, fontWeight: '700', lineHeight: 18 },
  rowDetail: { color: palette.textMuted, fontSize: 12, marginTop: 2 },
  actorRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 5 },
  actorText: { color: palette.textMuted, fontSize: 11, fontWeight: '600', flexShrink: 1 },
  time: { color: palette.textMuted, fontSize: 11, marginTop: 2 },
});
