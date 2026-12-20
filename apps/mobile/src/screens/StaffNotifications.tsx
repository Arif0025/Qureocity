import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { supabase } from '../lib/supabase';
import { useAppTheme, type StitchPalette } from '../theme/ThemeContext';
import Icon, { type IconName } from '../components/Icon';
import StaggeredEntrance from '../components/StaggeredEntrance';
import SlidingTabIndicator from '../components/SlidingTabIndicator';
import { FadeSwap } from '../components/Motion';
import StaffAlerts, { type useStaffAlerts } from '../components/StaffAlerts';
import { EmployeeRegistrationCard } from '../components/StaffRegistration';
import UpcomingPartiesList from '../components/UpcomingPartiesList';
import type { ReminderParty } from '../lib/usePartyReminders';

type SessionRow = {
  id: string;
  start_time: string;
  end_time: string | null;
  ended_at: string | null;
  status: 'active' | 'completed' | 'expired' | 'pending_payment' | 'discarded';
  duration_mins: number | null;
  children: { name: string | null } | null;
};
type Kind = 'requested' | 'checkin' | 'checkout' | 'auto_checkout' | 'overtime' | 'ending';
type FloorEvent = { key: string; at: string; kind: Kind; child: string; detail: string | null };
type Filter = 'all' | 'checkins' | 'checkouts' | 'overtime';
type Tab = 'today' | 'parties' | 'admin';

const REFRESH_MS = 45_000;
const FILTERS: { value: Exclude<Filter, 'all'>; label: string }[] = [
  { value: 'checkins', label: 'Check-ins' },
  { value: 'checkouts', label: 'Check-outs' },
  { value: 'overtime', label: 'Over time' },
];

const indiaToday = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
const istMidnight = () => new Date(`${indiaToday()}T00:00:00+05:30`).toISOString();
const timeLabel = (at: string) => new Date(at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const span = (minutes: number) => minutes >= 60 ? `${Math.floor(minutes / 60)}h${minutes % 60 ? ` ${minutes % 60}m` : ''}` : `${minutes}m`;

function matches(filter: Filter, kind: Kind) {
  if (filter === 'all') return true;
  if (filter === 'checkins') return kind === 'checkin' || kind === 'requested';
  if (filter === 'checkouts') return kind === 'checkout' || kind === 'auto_checkout';
  return kind === 'overtime';
}

function describe(event: FloorEvent): { title: string; icon: IconName; tone: 'good' | 'warn' | 'bad' | 'plain' } {
  switch (event.kind) {
    case 'requested': return { title: `${event.child} asked to check in`, icon: 'clock', tone: 'warn' };
    case 'checkin': return { title: `${event.child} checked in`, icon: 'personAdd', tone: 'good' };
    case 'checkout': return { title: `${event.child} checked out`, icon: 'logout', tone: 'plain' };
    case 'auto_checkout': return { title: `${event.child} was checked out automatically`, icon: 'hourglass', tone: 'plain' };
    case 'overtime': return { title: `${event.child} is over time`, icon: 'hourglass', tone: 'bad' };
    case 'ending': return { title: `${event.child} is almost out of time`, icon: 'clock', tone: 'warn' };
  }
}

/** Builds today's floor timeline from the visits staff can already read. */
function buildEvents(rows: SessionRow[], now: number, since: string): FloorEvent[] {
  const events: FloorEvent[] = [];
  for (const row of rows) {
    if (row.status === 'discarded') continue;
    const child = row.children?.name?.trim() || 'A child';
    if (row.status === 'pending_payment') {
      if (row.start_time < since) continue;
      events.push({ key: `${row.id}:req`, at: row.start_time, kind: 'requested', child, detail: 'Waiting at the desk' });
      continue;
    }
    if (row.start_time >= since) {
      events.push({ key: `${row.id}:in`, at: row.start_time, kind: 'checkin', child,
        detail: row.duration_mins == null ? 'No time limit' : `${span(row.duration_mins)} visit` });
    }
    if (row.ended_at) {
      events.push({ key: `${row.id}:out`, at: row.ended_at, kind: row.status === 'expired' ? 'auto_checkout' : 'checkout', child,
        detail: `In since ${timeLabel(row.start_time)}` });
    } else if (row.status === 'active' && row.end_time) {
      const left = Date.parse(row.end_time) - now;
      if (left <= 0) {
        events.push({ key: `${row.id}:over`, at: row.end_time, kind: 'overtime', child,
          detail: `${span(Math.max(1, Math.ceil(-left / 60_000)))} over · still on site` });
      } else if (left <= 10 * 60_000) {
        events.push({ key: `${row.id}:end`, at: new Date(Date.parse(row.end_time) - 10 * 60_000).toISOString(), kind: 'ending', child,
          detail: `${span(Math.ceil(left / 60_000))} left · ends ${timeLabel(row.end_time)}` });
      }
    }
  }
  return events.sort((a, b) => b.at.localeCompare(a.at));
}

/** Staff Notifications: today's floor activity and the parties coming up. */
export default function StaffNotifications({ parties, onBack, employeeId, employeeName, alerts, fontsLoaded = false, initialTab = 'today' }: {
  parties: ReminderParty[];
  employeeId?: string;
  employeeName: string;
  alerts: ReturnType<typeof useStaffAlerts>;
  initialTab?: Tab;
  onBack: () => void;
  fontsLoaded?: boolean;
}) {
  const { palette } = useAppTheme();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const font = fontsLoaded ? styles.instrument : null;
  const [tab, setTab] = useState<Tab>(initialTab);
  const [rows, setRows] = useState<SessionRow[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const [filter, setFilter] = useState<Filter>('all');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(0);

  const load = useCallback(async (mode: 'initial' | 'pull' | 'silent') => {
    const id = ++request.current;
    if (mode === 'pull') setRefreshing(true);
    const start = istMidnight();
    const { data, error: loadError } = await supabase.from('play_sessions')
      .select('id,start_time,end_time,ended_at,status,duration_mins,children(name)')
      .or(`start_time.gte."${start}",ended_at.gte."${start}",status.eq.active`)
      .order('start_time', { ascending: false })
      .limit(300);
    if (id !== request.current) return;
    setLoading(false);
    setRefreshing(false);
    setNow(Date.now());
    if (loadError) { setError('Couldn’t load today’s activity. Pull down to try again.'); return; }
    setError('');
    setRows((data ?? []) as unknown as SessionRow[]);
  }, []);

  useEffect(() => {
    void load('initial');
    let timer = setInterval(() => void load('silent'), REFRESH_MS);
    const subscription = AppState.addEventListener('change', (state) => {
      clearInterval(timer);
      if (state === 'active') {
        void load('silent');
        timer = setInterval(() => void load('silent'), REFRESH_MS);
      }
    });
    let debounce: ReturnType<typeof setTimeout> | null = null;
    const channel = supabase.channel('staff-notifications-floor')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'play_sessions' }, () => {
        if (debounce) clearTimeout(debounce);
        debounce = setTimeout(() => void load('silent'), 400);
      })
      .subscribe();
    return () => {
      clearInterval(timer);
      if (debounce) clearTimeout(debounce);
      subscription.remove();
      void supabase.removeChannel(channel);
    };
  }, [load]);

  const allEvents = useMemo(() => buildEvents(rows, now, istMidnight()), [rows, now]);
  const events = useMemo(() => allEvents.filter(event => matches(filter, event.kind)), [allEvents, filter]);
  const counts = useMemo(() => ({
    checkins: allEvents.filter(event => matches('checkins', event.kind)).length,
    checkouts: allEvents.filter(event => matches('checkouts', event.kind)).length,
    overtime: allEvents.filter(event => event.kind === 'overtime').length,
  }), [allEvents]);
  const upcoming = useMemo(() => {
    const current = Date.now();
    return parties.filter(party => Date.parse(party.ends_at) > current && Date.parse(party.starts_at) < current + 7 * 86_400_000);
  }, [parties]);

  const tabButton = (value: Tab, label: string, icon: IconName, attention = false) => {
    const on = tab === value;
    return (
      <Pressable key={value} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={attention ? label + ', needs attention' : label} onPress={() => setTab(value)} style={styles.option}>
        <Icon name={icon} size={13} color={on ? palette.text : palette.textMuted} />
        <Text style={[styles.tabLabel, on && styles.tabLabelOn, font]} numberOfLines={1}>{label}</Text>
        {attention ? <View style={styles.tabDot} /> : null}
      </Pressable>
    );
  };

  const header = (
    <View>
      <Text style={[styles.dayText, font]}>Today · {new Date().toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })}</Text>
      <View accessibilityRole="tablist" style={styles.counts}>
        {FILTERS.map((option, index) => {
          const on = filter === option.value;
          return (
            <Pressable key={option.value} accessibilityRole="tab" accessibilityState={{ selected: on }}
              onPress={() => setFilter(current => (current === option.value ? 'all' : option.value))}
              style={({ pressed }) => [styles.count, pressed && styles.pressed]}>
              <StaggeredEntrance index={index}>
                <Text style={[styles.countValue, on && styles.countValueOn, option.value === 'overtime' && counts.overtime > 0 && !on && { color: palette.crimson }, font]}>{counts[option.value]}</Text>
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
        <Text style={[styles.empty, font]}>{filter === 'all' ? 'Nothing on the floor yet today.' : filter === 'overtime' ? 'No one is over time.' : `No ${filter === 'checkins' ? 'check-ins' : 'check-outs'} yet today.`}</Text>
      ) : null}
    </View>
  );

  return (
    <View style={styles.root}>
      <View style={styles.headerWrap}>
        <View style={styles.titleRow}>
          <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={onBack} hitSlop={8}>
            <Icon name="chevronLeft" size={24} color={palette.text} />
          </Pressable>
          <Text accessibilityRole="header" style={[styles.title, fontsLoaded && styles.lexend]}>Notifications</Text>
        </View>
        <View accessibilityRole="tablist" style={styles.control}>
          <SlidingTabIndicator index={tab === 'today' ? 0 : tab === 'parties' ? 1 : 2} count={3} inset={3} gap={0} color={palette.surfaceHighest} />
          {tabButton('today', 'Today', 'clock')}
          {tabButton('parties', upcoming.length ? `Parties · ${upcoming.length}` : 'Parties', 'party')}
          {tabButton('admin', 'Admin alerts', 'bell', alerts.unread > 0 || alerts.registrationNeedsAttention)}
        </View>
      </View>
      <FadeSwap swapKey={tab} direction={tab === 'today' ? -1 : 1} style={styles.body}>
        {tab === 'today' ? (
          <FlatList
            data={loading ? [] : events}
            keyExtractor={(item) => item.key}
            renderItem={({ item, index }) => <EventRow event={item} index={index} styles={styles} palette={palette} font={font} />}
            ListHeaderComponent={header}
            contentContainerStyle={styles.list}
            showsVerticalScrollIndicator={false}
            initialNumToRender={14}
            windowSize={7}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load('pull')} tintColor={palette.primary} />}
          />
        ) : tab === 'admin' ? (
          <ScrollView contentContainerStyle={[styles.list, { gap: 12 }]} showsVerticalScrollIndicator={false}
            refreshControl={<RefreshControl refreshing={!alerts.loaded} onRefresh={() => void alerts.load()} tintColor={palette.primary} />}>
            {employeeId ? <EmployeeRegistrationCard employeeId={employeeId} employeeName={employeeName} fontsLoaded={fontsLoaded} onStatusChange={alerts.load} hideWhenDone /> : null}
            <StaffAlerts alerts={alerts} fontsLoaded={fontsLoaded} />
          </ScrollView>
        ) : (
          <ScrollView contentContainerStyle={styles.list} showsVerticalScrollIndicator={false}>
            {upcoming.length ? (
              <UpcomingPartiesList parties={parties} palette={palette} mode="week" title="Next 7 days" fontsLoaded={fontsLoaded} />
            ) : (
              <View style={styles.partyEmpty}>
                <View style={styles.partyEmptyIcon}><Icon name="party" size={20} color={palette.primary} /></View>
                <Text style={[styles.partyEmptyTitle, fontsLoaded && styles.lexend]}>No parties this week</Text>
                <Text style={[styles.empty, styles.partyEmptyText, font]}>Confirmed parties show here with their notes. You also get a reminder 2 days before and on the day.</Text>
              </View>
            )}
          </ScrollView>
        )}
      </FadeSwap>
    </View>
  );
}

type Styles = ReturnType<typeof makeStyles>;

const EventRow = memo(function EventRow({ event, index, styles, palette, font }: { event: FloorEvent; index: number; styles: Styles; palette: StitchPalette; font: object | null }) {
  const { title, icon, tone } = describe(event);
  const toneStyle = tone === 'good' ? styles.toneGood : tone === 'bad' ? styles.toneBad : tone === 'warn' ? styles.toneWarn : styles.tonePlain;
  const toneColor = tone === 'good' ? palette.emerald : tone === 'bad' ? palette.crimson : palette.text;
  const row = (
    <View style={styles.row}>
      <View style={[styles.rowIcon, toneStyle]}><Icon name={icon} size={16} color={toneColor} /></View>
      <View style={styles.rowBody}>
        <Text style={[styles.rowTitle, font]} numberOfLines={2}>{title}</Text>
        {event.detail ? <Text style={[styles.rowDetail, font]} numberOfLines={1}>{event.detail}</Text> : null}
      </View>
      <Text style={[styles.time, font]}>{timeLabel(event.at)}</Text>
    </View>
  );
  return index < 8 ? <StaggeredEntrance index={index}>{row}</StaggeredEntrance> : row;
});

const makeStyles = (palette: StitchPalette) => StyleSheet.create({
  instrument: { fontFamily: 'InstrumentMedium', fontWeight: 'normal' },
  lexend: { fontFamily: 'LexendBold', fontWeight: 'normal' },
  root: { flex: 1 },
  headerWrap: { gap: 12, marginTop: 8, marginBottom: 4, zIndex: 2 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { color: palette.text, fontSize: 20, lineHeight: 26, letterSpacing: -0.3, fontWeight: '700' },
  control: { flexDirection: 'row', borderRadius: 999, padding: 3, backgroundColor: palette.surfaceLow },
  option: { flex: 1, minHeight: 40, borderRadius: 999, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, paddingHorizontal: 4 },
  tabLabel: { color: palette.textMuted, fontSize: 12, flexShrink: 1 },
  tabLabelOn: { color: palette.text },
  tabDot: { position: 'absolute', right: 5, top: 5, width: 5, height: 5, borderRadius: 3, backgroundColor: palette.primary },
  body: { flex: 1 },
  list: { paddingBottom: 24, paddingTop: 8 },
  dayText: { color: palette.text, fontSize: 14, fontWeight: '700', textAlign: 'center', marginTop: 6 },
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
  tonePlain: { backgroundColor: palette.slateBg },
  rowBody: { flex: 1, minWidth: 0 },
  rowTitle: { color: palette.text, fontSize: 13, fontWeight: '700', lineHeight: 18 },
  rowDetail: { color: palette.textMuted, fontSize: 12, marginTop: 2 },
  time: { color: palette.textMuted, fontSize: 11, marginTop: 2 },
  partyEmpty: { alignItems: 'center', paddingTop: 36, paddingHorizontal: 16 },
  partyEmptyIcon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.purpleBg },
  partyEmptyTitle: { color: palette.text, fontSize: 16, marginTop: 12 },
  partyEmptyText: { marginTop: 6, lineHeight: 19 },
});
