import AdminBrandLogo from '../components/AdminBrandLogo';
import { useFonts } from 'expo-font';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, Animated, Easing, Modal, Pressable, ScrollView, StatusBar, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { supabase } from '../lib/supabase';
import { useAppTheme } from '../theme/ThemeContext';
import { usePlanFormTheme } from '../theme/planFormTheme';
import Icon from '../components/Icon';
import AdminNavBar, { type AdminDestination } from '../components/AdminNavBar';
import AdminCheckinCalendar from '../components/AdminCheckinCalendar';

type Filter = 'kids' | 'staff';
type Checkin = { session_id: string; child_id?: string; customer_id?: string; child_name: string; child_age?: number; parent_name: string; parent_phone: string | null; checked_in_at: string; checked_out_at: string | null; status: string };
type VisitPlan = {
  session_id: string;
  child_id: string;
  visit_type: string;
  plan_name: string | null;
  membership_started_on: string | null;
  membership_expires_on: string | null;
};
type Punch = { employee_id?: string; attendance_log_id?: string; employee_name: string; punch_in: string; punch_out: string | null };
type Shift = { employee_id: string; start_time: string; end_time: string; created_at: string };
type Log = { checkins: Checkin[]; staff: Punch[] };
type VisitEdit = { visit: Checkin; checkIn: string; checkOut: string };
type VisitRestoreChoice = { sessionId: string; childName: string; planName: string | null; maxVisits: number; visitsUsed: number };
type VisitTime = 'checkIn' | 'checkOut';
type StaffMember = { employee_id: string; employee_name: string };
type PunchEdit = { punch: Punch | null; checkIn: string; checkOut: string };
type PunchAction = { kind: 'edit'; draft: PunchEdit } | { kind: 'delete'; punch: Punch };
const validTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const visitTypes: Record<string, string> = { membership: 'Member', walk_in: 'Day Pass', special: 'Special Pass' };
const filters = [{ key: 'kids', label: 'Kids' }, { key: 'staff', label: 'Staff' }] as const;
const filterWidth = 60;
const confirmed = new Set(['active', 'completed', 'expired']);
function istDay(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return values.year + '-' + values.month + '-' + values.day;
}

function prettyDate(day: string, options: Intl.DateTimeFormatOptions) {
  return new Date(day + 'T12:00:00Z').toLocaleDateString('en-IN', { ...options, timeZone: 'UTC' });
}

function clockMinutes(value: string) {
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

function clock(value: string | null) {
  return value ? new Date(value).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' }) : '—';
}

function editClock(value: string) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(value));
}

function editedTimestamp(value: string, day: string, previous: string | null) {
  if (previous && value === editClock(previous)) return previous;
  return new Date(day + 'T' + value + ':00+05:30').toISOString();
}

function dialNumber(value: number) {
  return String(value).padStart(2, '0');
}

const dialRowHeight = 40;

function to12Hour(value: string) {
  const [hours, minutes] = value.split(':').map(Number);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return value;
  return `${hours % 12 === 0 ? 12 : hours % 12}:${dialNumber(minutes)} ${hours >= 12 ? 'PM' : 'AM'}`;
}

/** One wheel of the time picker. The middle row is the selection; it always settles exactly on a row. */
function TimeDial({ unit, options, index, onChange, width = 64 }: {
  unit: string;
  options: string[];
  index: number;
  onChange: (index: number) => void;
  width?: number;
}) {
  const { palette } = useAppTheme();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const lastReading = useRef(index);
  const placed = useRef(false);
  const clamp = (next: number) => Math.min(options.length - 1, Math.max(0, next));
  const report = (next: number) => {
    if (next === lastReading.current) return;
    lastReading.current = next;
    onChange(next);
  };
  const settle = (offset: number) => {
    const next = clamp(Math.round(offset / dialRowHeight));
    if (Math.abs(offset - next * dialRowHeight) > 0.5) scroll.current?.scrollTo({ y: next * dialRowHeight, animated: true });
    report(next);
  };
  const select = (next: number) => {
    scroll.current?.scrollTo({ y: next * dialRowHeight, animated: true });
    report(next);
  };
  return <View style={[styles.dialColumn, { width }]}>
    <Text style={[styles.dialUnit, { color: palette.textMuted }]}>{unit}</Text>
    <View style={styles.dialViewport} accessible accessibilityRole="adjustable" accessibilityLabel={unit}
      accessibilityValue={{ text: options[index] }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={event => {
        const step = event.nativeEvent.actionName === 'increment' ? 1 : -1;
        select(clamp(index + step));
      }}>
      <View pointerEvents="none" style={[styles.dialCurrent, { backgroundColor: palette.surfaceHighest }]} />
      <ScrollView ref={scroll} contentContainerStyle={styles.dialContent}
        onLayout={() => {
          // contentOffset is unreliable on Android, so place the wheel once it has a size.
          if (placed.current) return;
          placed.current = true;
          scroll.current?.scrollTo({ y: index * dialRowHeight, animated: false });
        }}
        snapToInterval={dialRowHeight} decelerationRate="fast" scrollEventThrottle={16}
        showsVerticalScrollIndicator={false} bounces={false} overScrollMode="never" nestedScrollEnabled
        onScroll={event => report(clamp(Math.round(event.nativeEvent.contentOffset.y / dialRowHeight)))}
        onScrollEndDrag={event => { if (Math.abs(event.nativeEvent.velocity?.y ?? 0) < 0.05) settle(event.nativeEvent.contentOffset.y); }}
        onMomentumScrollEnd={event => settle(event.nativeEvent.contentOffset.y)}>
        {options.map((option, optionIndex) => (
          <Pressable key={option} accessible={false} onPress={() => select(optionIndex)} style={styles.dialStep}>
            <Text style={[styles.dialValue, { color: optionIndex === index ? palette.text : palette.textMuted },
              optionIndex === index && styles.dialValueOn]}>{option}</Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  </View>;
}

const hourOptions = Array.from({ length: 12 }, (_, index) => String(index + 1));
const minuteOptions = Array.from({ length: 60 }, (_, index) => dialNumber(index));
const periodOptions = ['AM', 'PM'];

export default function AdminCheckinActivity({ initialDay, initialFilter = 'kids', onClose, onNavigate, onOpenCustomer, onOpenEmployee, onVisitChanged }: {
  initialDay: string;
  onOpenCustomer: (customerId: string | undefined, childId: string, phone: string, day: string) => void;
  initialFilter?: Filter;
  onOpenEmployee: (employeeId: string, day: string) => void;
  onClose: () => void;
  onNavigate: (destination: AdminDestination) => void;
  onVisitChanged: () => void;
}) {
  const { palette } = useAppTheme();
  const form = usePlanFormTheme();
  const visitText = { color: palette.text };
  const visitMuted = { color: palette.textMuted };
  const visitDanger = { color: palette.crimson };
  const visitPanelTheme = { backgroundColor: palette.mode === 'dark' ? palette.bg : palette.surface, borderColor: palette.outline };
  const visitSaveTheme = { borderColor: palette.outline };
  const visitDeleteTheme = { backgroundColor: palette.crimsonBg };
  const visitSecondaryTheme = { borderColor: palette.outline };
  const [fontLoaded] = useFonts({
    LexendBold: require('../../assets/Lexend-Bold.ttf'),
    InstrumentMedium: require('../../assets/InstrumentSans-Medium.ttf'),
  });
  const today = istDay();
  const [day, setDay] = useState(initialDay);
  const [filter, setFilter] = useState<Filter>(initialFilter);
  const filterThumb = useRef(new Animated.Value(initialFilter === 'staff' ? filterWidth : 0)).current;
  const [now, setNow] = useState(Date.now);
  const [revenue, setRevenue] = useState<{ day: string; membership: number; walk_in: number; special: number; party: number } | null>(null);
  const [revenueLoadedDay, setRevenueLoadedDay] = useState<string | null>(null);
  const [detail, setDetail] = useState<{ day: string; log: Log } | null>(null);
  const logOpacity = useRef(new Animated.Value(0)).current;
  const daySectionMotion = useRef(new Animated.Value(1)).current;
  const previousDisplayedDay = useRef(day);
  const [plans, setPlans] = useState<Record<string, VisitPlan>>({});
  const [shifts, setShifts] = useState<Record<string, Shift>>({});
  const [birthDates, setBirthDates] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [visitEdit, setVisitEdit] = useState<VisitEdit | null>(null);
  const [absentStaff, setAbsentStaff] = useState<StaffMember[]>([]);
  const [staffListError, setStaffListError] = useState(false);
  const [staffEditor, setStaffEditor] = useState<StaffMember | null>(null);
  const [punchAction, setPunchAction] = useState<PunchAction | null>(null);
  const [selectedTime, setSelectedTime] = useState<VisitTime | null>(null);
  const [dialReading, setDialReading] = useState({ hour: 0, minute: 0 });
  const latestDialReading = useRef(dialReading);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [visitRestoreChoice, setVisitRestoreChoice] = useState<VisitRestoreChoice | null>(null);
  const [visitError, setVisitError] = useState<string | null>(null);
  const [savingVisit, setSavingVisit] = useState(false);
  const visitMutation = useRef(false);

  const log = detail?.day === day ? detail.log : null;
  const kids = useMemo(() => (log?.checkins ?? []).filter(visit => confirmed.has(visit.status)).sort((a, b) => {
    const aOnSite = day === today && a.status === 'active';
    const bOnSite = day === today && b.status === 'active';
    if (aOnSite !== bOnSite) return aOnSite ? -1 : 1;
    if (!a.checked_out_at && !b.checked_out_at) return Date.parse(b.checked_in_at) - Date.parse(a.checked_in_at);
    if (!a.checked_out_at) return 1;
    if (!b.checked_out_at) return -1;
    return Date.parse(b.checked_out_at) - Date.parse(a.checked_out_at) || Date.parse(b.checked_in_at) - Date.parse(a.checked_in_at);
  }), [log, day, today]);
  const punches = useMemo(() => (log?.staff ?? []).slice().sort((a, b) => {
    const aOnSite = day === today && !a.punch_out;
    const bOnSite = day === today && !b.punch_out;
    if (aOnSite !== bOnSite) return aOnSite ? -1 : 1;
    if (!a.punch_out && !b.punch_out) return Date.parse(b.punch_in) - Date.parse(a.punch_in);
    if (!a.punch_out) return 1;
    if (!b.punch_out) return -1;
    return Date.parse(b.punch_out) - Date.parse(a.punch_out) || Date.parse(b.punch_in) - Date.parse(a.punch_in);
  }), [log, day, today]);
  const workedByEmployee = new Map<string, { minutes: number; creditedMinutes: number; open: boolean }>();
  for (const punch of punches) {
    if (!punch.employee_id) continue;
    const end = punch.punch_out ? Date.parse(punch.punch_out) : day === today ? now : null;
    const minutes = end === null ? 0 : Math.max(0, (end - Date.parse(punch.punch_in)) / 60_000);
    const total = workedByEmployee.get(punch.employee_id);
    workedByEmployee.set(punch.employee_id, {
      minutes: (total?.minutes ?? 0) + minutes,
      // Attendance summaries round each punch before adding the durations.
      creditedMinutes: (total?.creditedMinutes ?? 0) + Math.round(minutes / 30) * 30,
      open: Boolean(total?.open || !punch.punch_out),
    });
  }
  const fg = { color: palette.text };
  const muted = { color: palette.textMuted };
  const heading = fontLoaded ? styles.lexend : null;
  const label = fontLoaded ? styles.instrument : null;
  const outline = { borderColor: palette.outline };

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setDetail(null);
    setPlans({});
    setBirthDates({});
    setShifts({});
    setAbsentStaff([]);
    setStaffListError(false);
    setLoading(true);
    setError(null);
    setRevenue(null);
    setRevenueLoadedDay(null);
    void (async () => {
      try {
        const { data, error: revenueError } = await supabase.rpc('admin_revenue_estimate_range', { p_start: day, p_end: day }).abortSignal(signal);
        if (signal.aborted) return;
        setRevenue(revenueError || !data ? null : { day, membership: Number(data.membership), walk_in: Number(data.walk_in), special: Number(data.special), party: Number(data.party) });
        setRevenueLoadedDay(day);
      } catch {
        if (!signal.aborted) { setRevenue(null); setRevenueLoadedDay(day); }
      }
    })();
    void Promise.all([
      supabase.rpc('admin_day_detail', { p_day: day }).abortSignal(signal),
      supabase.rpc('admin_today_checkin_list', { p_day: day, p_visit_type: null }).abortSignal(signal),
      supabase.rpc('dashboard_list_team_on_day', { p_day: day }).abortSignal(signal),
    ]).then(async ([log, visitPlans, team]) => {
      if (signal.aborted) return;
      if (log.error) {
        setError('Couldn’t load the daily log.');
        setLoading(false);
        return;
      }
      const dailyLog = log.data as Log;
      if (dailyLog.staff.some(punch => !punch.employee_id || !punch.attendance_log_id)) {
        const start = Date.parse(day + 'T00:00:00+05:30');
        const { data, error: attendanceError } = await supabase.from('attendance_logs')
          .select('id,employee_id,punch_in,punch_out,employees!inner(name)')
          .gte('punch_in', new Date(start).toISOString())
          .lt('punch_in', new Date(start + 86_400_000).toISOString())
          .order('punch_in').abortSignal(signal);
        if (signal.aborted) return;
        if (!attendanceError) {
          const rows = data as unknown as { id: string; employee_id: string; punch_in: string; punch_out: string | null; employees: { name: string } }[];
          dailyLog.staff = rows.map(row => ({
            attendance_log_id: row.id, employee_id: row.employee_id, employee_name: row.employees.name,
            punch_in: row.punch_in, punch_out: row.punch_out,
          }));
        }
      }
      setDetail({ day, log: dailyLog });
      const presentIds = new Set(dailyLog.staff.map(punch => punch.employee_id));
      setAbsentStaff(((team.data ?? []) as (StaffMember & { status: string })[])
        .filter(member => member.status === 'absent' && !presentIds.has(member.employee_id)));
      setStaffListError(Boolean(team.error));
      const employeeIds = [...new Set(dailyLog.staff.map(punch => punch.employee_id).filter((id): id is string => Boolean(id)))];
      if (employeeIds.length) {
        void supabase.from('shifts').select('employee_id,start_time,end_time,created_at').in('employee_id', employeeIds).abortSignal(signal)
          .then(({ data, error: shiftError }) => {
            if (!signal.aborted && !shiftError) setShifts(Object.fromEntries((data ?? []).map(shift => [shift.employee_id, shift])));
          });
      }
      const bySession = Object.fromEntries(((visitPlans.data ?? []) as VisitPlan[]).map(plan => [plan.session_id, plan]));
      setPlans(bySession);
      const childIds = [...new Set(dailyLog.checkins
        .filter(visit => confirmed.has(visit.status) && visit.child_age == null)
        .map(visit => visit.child_id ?? bySession[visit.session_id]?.child_id)
        .filter((id): id is string => Boolean(id)))];
      if (childIds.length) {
        void supabase.from('children').select('id,date_of_birth').in('id', childIds).abortSignal(signal).then(({ data, error: ageError }) => {
          if (!signal.aborted && !ageError) setBirthDates(Object.fromEntries((data ?? []).map(child => [child.id, child.date_of_birth])));
        });
      }
      setLoading(false);
    }).catch(() => {
      if (!signal.aborted) { setError('Couldn’t load the daily log.'); setLoading(false); }
    });
    return () => controller.abort();
  }, [day, retry]);

  useLayoutEffect(() => {
    if (!log || loading) return;
    logOpacity.setValue(0);
    const transition = Animated.timing(logOpacity, {
      toValue: 1, duration: 240, easing: Easing.out(Easing.cubic), useNativeDriver: true,
    });
    transition.start();
    return () => transition.stop();
  }, [filter, log, loading, logOpacity]);

  useEffect(() => {
    if (previousDisplayedDay.current !== day) {
      previousDisplayedDay.current = day;
      daySectionMotion.setValue(0);
    }
    if (loading || revenueLoadedDay !== day || (!log && !error)) return;
    const transition = Animated.timing(daySectionMotion, {
      toValue: 1,
      duration: 300,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    transition.start();
    return () => transition.stop();
  }, [day, daySectionMotion, error, loading, log, revenueLoadedDay]);

  useEffect(() => {
    const transition = Animated.timing(filterThumb, {
      toValue: filter === 'kids' ? 0 : filterWidth, duration: 220,
      easing: Easing.out(Easing.cubic), useNativeDriver: true,
    });
    transition.start();
    return () => transition.stop();
  }, [filter, filterThumb]);

  useEffect(() => {
    if (filter !== 'staff' || day !== today || !log?.staff.some(punch => !punch.punch_out)) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, [filter, day, today, log]);

  const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2, minimumFractionDigits: 0 });
  const revenueItems = revenue?.day === day ? [
    { label: 'Check-ins', value: revenue.walk_in },
    { label: 'Parties', value: revenue.party },
    { label: 'Memberships', value: revenue.membership },
    { label: 'Special passes', value: revenue.special },
  ].filter(item => item.value > 0) : null;

  const openVisitEditor = (visit: Checkin) => {
    setSelectedTime(null);
    setVisitError(null);
    setConfirmDelete(false);
    setVisitEdit({
      visit,
      checkIn: editClock(visit.checked_in_at),
      checkOut: visit.status !== 'active' && visit.checked_out_at ? editClock(visit.checked_out_at) : '',
    });
  };
  const closeVisitEditor = () => {
    if (!visitMutation.current) setVisitEdit(null);
  };
  const openStaffEditor = (member: StaffMember) => {
    setSelectedTime(null);
    setVisitError(null);
    setPunchAction(null);
    setStaffEditor(member);
  };
  const closeStaffEditor = () => {
    if (!visitMutation.current) setStaffEditor(null);
  };
  const startPunchEdit = (punch: Punch | null) => {
    setVisitError(null);
    setPunchAction({ kind: 'edit', draft: {
      punch,
      checkIn: punch ? editClock(punch.punch_in) : day === today ? editClock(new Date().toISOString()) : '09:00',
      checkOut: punch?.punch_out ? editClock(punch.punch_out) : '',
    } });
  };
  const updatePunch = async () => {
    if (!staffEditor || !punchAction || visitMutation.current) return;
    const args = { p_employee_id: staffEditor.employee_id };
    const punch = punchAction.kind === 'edit' ? punchAction.draft.punch : punchAction.punch;
    if (punch && !punch.attendance_log_id) {
      setVisitError('This punch could not be identified. Reload the Daily Log.');
      return;
    }
    let startedAt: string | null = null;
    let endedAt: string | null = null;
    if (punchAction.kind === 'edit') {
      const { checkIn, checkOut } = punchAction.draft;
      if (!validTime.test(checkIn) || (checkOut && !validTime.test(checkOut))) {
        setVisitError('Enter valid punch times in 24-hour HH:MM format.');
        return;
      }
      if (!checkOut && day !== today && (!punch || punch.punch_out)) {
        setVisitError('Choose a punch-out time for this past date.');
        return;
      }
      const outDay = punch?.punch_out ? istDay(new Date(punch.punch_out)) : day;
      startedAt = editedTimestamp(checkIn, day, punch?.punch_in ?? null);
      endedAt = checkOut ? editedTimestamp(checkOut, outDay, punch?.punch_out ?? null) : null;
      const now = Date.now();
      if (Date.parse(startedAt) > now || (endedAt && Date.parse(endedAt) > now)) {
        setVisitError('Punch times cannot be in the future.');
        return;
      }
      if (endedAt && Date.parse(endedAt) <= Date.parse(startedAt)) {
        setVisitError('Punch-out must be after punch-in.');
        return;
      }
      if (punch && startedAt === punch.punch_in && endedAt === punch.punch_out) {
        setPunchAction(null);
        return;
      }
    }
    visitMutation.current = true;
    setSavingVisit(true);
    setVisitError(null);
    try {
      const result = await (punchAction.kind === 'delete'
        ? supabase.rpc('admin_delete_attendance_log', { ...args, p_log_id: punch?.attendance_log_id })
        : supabase.rpc('admin_save_attendance_log', {
          ...args, p_log_id: punch?.attendance_log_id ?? null, p_punch_in: startedAt, p_punch_out: endedAt,
        }));
      if (result.error || !result.data?.success) {
        setVisitError(result.error?.message ?? 'This punch is no longer available. Reload the Daily Log.');
        return;
      }
      setPunchAction(null);
      setLoading(true);
      setRetry(value => value + 1);
      onVisitChanged();
    } catch {
      setVisitError('Couldn’t reach the server. Try again.');
    } finally {
      visitMutation.current = false;
      setSavingVisit(false);
    }
  };
  const openTimeDial = (field: VisitTime) => {
    const draft = punchAction?.kind === 'edit' && staffEditor ? punchAction.draft : visitEdit;
    if (!draft) return;
    const [hour, minute] = (draft[field] || draft.checkIn).split(':').map(Number);
    latestDialReading.current = { hour, minute };
    setDialReading(latestDialReading.current);
    setSelectedTime(field);
  };
  const updateDialReading = (unit: 'hour' | 'minute', value: number) => {
    latestDialReading.current = { ...latestDialReading.current, [unit]: value };
    setDialReading(latestDialReading.current);
  };
  const closeTimeDial = (clear = false) => {
    if (!selectedTime) return;
    const { hour, minute } = latestDialReading.current;
    const reading = clear ? '' : dialNumber(hour) + ':' + dialNumber(minute);
    setVisitError(null);
    if (staffEditor) {
      setPunchAction(current => current?.kind === 'edit'
        ? { ...current, draft: { ...current.draft, [selectedTime]: reading } } : current);
    } else setVisitEdit(current => current && { ...current, [selectedTime]: reading });
    setSelectedTime(null);
  };
  const updateVisit = async (remove: boolean, restoreMembershipVisit: boolean | null = null) => {
    if (!visitEdit || visitMutation.current) return;
    const { visit } = visitEdit;
    const active = visit.status === 'active';
    const previousOut = active ? null : visit.checked_out_at;
    const inDay = istDay(new Date(visit.checked_in_at));
    const outDay = previousOut ? istDay(new Date(previousOut)) : inDay;
    const checkIn = visitEdit.checkIn.trim();
    const checkOut = visitEdit.checkOut.trim();
    let startedAt = visit.checked_in_at;
    let endedAt: string | null = null;
    if (!remove) {
      if (!validTime.test(checkIn) || (checkOut && !validTime.test(checkOut))) {
        setVisitError('Enter times in 24-hour HH:MM format.');
        return;
      }
      if (!active && !checkOut) {
        setVisitError('Enter the check-out time for this closed visit.');
        return;
      }
      startedAt = editedTimestamp(checkIn, inDay, visit.checked_in_at);
      endedAt = checkOut ? editedTimestamp(checkOut, outDay, previousOut) : null;
      if (Date.parse(startedAt) > Date.now() || (endedAt && Date.parse(endedAt) > Date.now())) {
        setVisitError('Times must be in the past.');
        return;
      }
      if (endedAt && Date.parse(endedAt) <= Date.parse(startedAt)) {
        setVisitError('Check-out must be after check-in.');
        return;
      }
      if (startedAt === visit.checked_in_at && endedAt === previousOut) {
        closeVisitEditor();
        return;
      }
    }
    visitMutation.current = true;
    setSavingVisit(true);
    setVisitError(null);
    try {
      const args = { p_session_id: visit.session_id };
      const result = remove
        ? await supabase.rpc('admin_delete_daily_log_checkin', { ...args, p_restore_membership_visit: restoreMembershipVisit })
        : active && !endedAt
          ? await supabase.rpc('staff_update_session_checkin_and_duration', { ...args, p_started_at: startedAt })
          : await supabase.rpc('admin_update_walkin_session', { ...args, p_started_at: startedAt, p_ended_at: endedAt });
      if (result.error) {
        setVisitError(result.error.message);
        return;
      }
      if (remove && result.data?.needs_visit_restore_choice) {
        setVisitRestoreChoice({
          sessionId: visit.session_id,
          childName: visit.child_name,
          planName: result.data.plan_name ?? null,
          maxVisits: Number(result.data.max_visits),
          visitsUsed: Number(result.data.visits_used),
        });
        setVisitEdit(null);
        return;
      }
      if (result.data?.success === false && result.data.reason !== 'not_found') {
        setVisitError('Couldn’t delete the check-in.');
        return;
      }
      setVisitEdit(null);
      setRetry(value => value + 1);
      onVisitChanged();
    } catch {
      setVisitError('Couldn’t reach the server. Try again.');
    } finally {
      visitMutation.current = false;
      setSavingVisit(false);
    }
  };

  const resolveVisitRestoreChoice = async (restore: boolean) => {
    if (!visitRestoreChoice || visitMutation.current) return;
    visitMutation.current = true;
    setSavingVisit(true);
    setVisitError(null);
    try {
      const { data, error: deleteError } = await supabase.rpc('admin_delete_daily_log_checkin', {
        p_session_id: visitRestoreChoice.sessionId,
        p_restore_membership_visit: restore,
      });
      if (deleteError) {
        setVisitError(deleteError.message);
        return;
      }
      if (data?.success !== true) {
        setVisitError(data?.reason === 'not_found' ? 'This check-in was already removed.' : 'Couldn’t delete the check-in. Refresh and try again.');
        return;
      }
      setVisitRestoreChoice(null);
      setRetry(value => value + 1);
      onVisitChanged();
    } catch {
      setVisitError('Couldn’t reach the server. Try again.');
    } finally {
      visitMutation.current = false;
      setSavingVisit(false);
    }
  };

  const timeFields = (draft: { checkIn: string; checkOut: string }, staff = false) => (
    <View style={styles.split}>
      {(['checkIn', 'checkOut'] as const).map(field => {
        const title = (staff ? 'Punch' : 'Check') + (field === 'checkIn' ? '-in time' : '-out time');
        return <View key={field} style={styles.timeField}>
          <Text style={[visitText, label]}>{title}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={title + ', ' + (draft[field] || 'not set')}
            accessibilityState={{ selected: selectedTime === field, disabled: savingVisit }} disabled={savingVisit}
            onPress={() => openTimeDial(field)} style={[styles.timeInput, { borderColor: selectedTime === field ? palette.primary : palette.outline }]}>
            <Text style={[label, draft[field] ? visitText : visitMuted]}>{draft[field] ? to12Hour(draft[field]) : 'Set time'}</Text>
          </Pressable>
        </View>;
      })}
    </View>
  );
  const timeDialPopup = (staff: boolean, canClear: boolean) => selectedTime ? (
    <View style={[StyleSheet.absoluteFill, styles.visitOverlay]}>
      <Pressable accessibilityRole="button" accessibilityLabel="Apply selected time" style={StyleSheet.absoluteFill}
        onPress={() => closeTimeDial()} />
      <View accessibilityViewIsModal style={[styles.pickerPanel, styles.visitPanel, visitPanelTheme, styles.dialPanel]}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, visitText, heading]}>
          {(staff ? 'Punch' : 'Check') + (selectedTime === 'checkIn' ? '-in time' : '-out time')}
        </Text>
        <Text style={[styles.dialPreview, visitText, heading]}>{to12Hour(dialNumber(dialReading.hour) + ':' + dialNumber(dialReading.minute))}</Text>
        <View style={styles.dial}>
          <TimeDial unit="Hour" options={hourOptions} index={(dialReading.hour % 12 === 0 ? 12 : dialReading.hour % 12) - 1}
            onChange={index => {
              const pm = latestDialReading.current.hour >= 12;
              updateDialReading('hour', ((index + 1) % 12) + (pm ? 12 : 0));
            }} />
          <TimeDial unit="Minute" options={minuteOptions} index={dialReading.minute} onChange={value => updateDialReading('minute', value)} />
          <TimeDial unit="" options={periodOptions} index={dialReading.hour >= 12 ? 1 : 0} width={56}
            onChange={index => {
              const hour12 = latestDialReading.current.hour % 12;
              updateDialReading('hour', hour12 + (index === 1 ? 12 : 0));
            }} />
        </View>
        <Pressable accessibilityRole="button" onPress={() => closeTimeDial()} style={[styles.dialDone, { backgroundColor: palette.mode === 'dark' ? palette.accentYellow : palette.primary }]}>
          <Text style={[label, { color: palette.mode === 'dark' ? palette.onAccentYellow : palette.onPrimary }]}>Done</Text>
        </Pressable>
        {selectedTime === 'checkOut' && canClear ? (
          <Pressable accessibilityRole="button" style={styles.clearTime} onPress={() => closeTimeDial(true)}>
            <Text style={[visitMuted, label]}>{staff ? 'Clear punch-out' : 'Clear check-out'}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  ) : null;
  const staffPunches = staffEditor
    ? punches.filter(punch => punch.employee_id === staffEditor.employee_id)
      .sort((a, b) => Date.parse(a.punch_in) - Date.parse(b.punch_in))
    : [];

  return (
    <SafeAreaView edges={['top', 'bottom']} style={[styles.root, { backgroundColor: palette.bg }]}>
      <StatusBar barStyle={palette.mode === 'dark' ? 'light-content' : 'dark-content'} />
      <View style={styles.root}>
        <View style={styles.header}>
          <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={onClose} hitSlop={8}>
            <Icon name="chevronLeft" size={22} color={palette.text} />
          </Pressable>
          <AdminBrandLogo />
          <Text accessibilityRole="header" style={[styles.title, fg, heading]}>Daily Log</Text>
        </View>

        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          <AdminCheckinCalendar today={today} selectedDay={day} onSelectDay={setDay} fontsLoaded={fontLoaded} />

          <Animated.View style={{
            opacity: daySectionMotion,
            transform: [{ translateY: daySectionMotion.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) }],
          }}>
          <View style={styles.split}>
            <View style={styles.dateSummary}>
              <Text numberOfLines={1} style={[styles.sectionTitle, fg, heading]}>{prettyDate(day, { weekday: 'short', month: 'short', day: 'numeric' })}</Text>
              <View style={[styles.dateCountPill, { backgroundColor: palette.surfaceLow }]}>
                <Text numberOfLines={1} style={[styles.dateCount, label, muted]}>
                  {log ? `${kids.length.toLocaleString('en-IN')} ${kids.length === 1 ? 'check-in' : 'check-ins'}` : '— check-ins'}
                </Text>
              </View>
            </View>
            <View accessibilityRole="tablist" style={[styles.filters, { backgroundColor: palette.surfaceLow }]}>
              <Animated.View pointerEvents="none" style={[styles.filterThumb, {
                backgroundColor: palette.surfaceHighest, transform: [{ translateX: filterThumb }],
              }]} />
              {filters.map(item => <Pressable key={item.key} accessibilityRole="tab" accessibilityLabel={item.label}
                accessibilityState={{ selected: filter === item.key }} onPress={() => setFilter(item.key)}
                style={styles.filter}>
                <Text style={[styles.filterLabel, label, filter === item.key ? fg : muted]}>{item.label}</Text>
              </Pressable>)}
            </View>
          </View>
          {revenueItems ? <View style={styles.revenueSummary}>
            <Text style={[styles.revenueHeading, fg, heading]}>Estimated Revenue</Text>
            {revenueItems.length ? revenueItems.map(item => <View key={item.label} style={styles.revenueRow}>
              <Text style={[styles.revenueCategory, muted, label]}>{item.label}</Text>
              <Text style={[styles.revenueAmount, fg, label]}>{money.format(item.value)}</Text>
            </View>) : <Text style={[muted, label]}>No revenue</Text>}
          </View> : null}

          {loading ? <ActivityIndicator color={palette.primary} /> : error ? (
            <Pressable accessibilityRole="button" onPress={() => setRetry(value => value + 1)}><Text style={{ color: palette.crimson }}>{error} Tap to retry.</Text></Pressable>
          ) : log ? <Animated.View style={{
            opacity: logOpacity,
            transform: [{ translateX: logOpacity.interpolate({ inputRange: [0, 1], outputRange: [filter === 'staff' ? 12 : -12, 0] }) }],
          }}>
            {filter === 'kids' ? <View>
              <View style={styles.split}><Text style={[styles.sectionTitle, fg, heading]}>Kids Check-ins</Text><Text style={[muted, label]}>{kids.length} logged</Text></View>
              {kids.length === 0 ? <Text style={[styles.empty, muted]}>No check-ins recorded.</Text> : kids.map(item => {
                const plan = plans[item.session_id];
                const childId = item.child_id ?? plan?.child_id;
                const birthDate = childId ? birthDates[childId] : undefined;
                const age = item.child_age ?? (birthDate
                  ? Number(day.slice(0, 4)) - Number(birthDate.slice(0, 4)) - Number(day.slice(5) < birthDate.slice(5))
                  : null);
                const membership = plan?.visit_type === 'membership';
                const matchingPlan = !membership || (plan.membership_started_on && plan.membership_started_on <= day
                  && (!plan.membership_expires_on || plan.membership_expires_on >= day));
                const type = plan?.visit_type === 'walk_in' ? 'Day Pass'
                  : (matchingPlan && plan?.plan_name) || visitTypes[plan?.visit_type ?? ''];
                const onSite = day === today && item.status === 'active';
                return <Pressable key={item.session_id} accessibilityRole="button"
                  accessibilityHint="Long press to edit or delete this check-in."
                  accessibilityActions={[{ name: 'editVisit', label: 'Edit or delete check-in' }]}
                  onAccessibilityAction={event => { if (event.nativeEvent.actionName === 'editVisit') openVisitEditor(item); }}
                  onLongPress={() => openVisitEditor(item)}
                  onPress={() => childId && onOpenCustomer(item.customer_id, childId, item.parent_phone ?? '', day)}
                  style={({ pressed }) => [styles.row, outline, pressed && { opacity: 0.65 }]}>
                  <View style={styles.rowCopy}>
                    <View style={styles.nameLine}>
                      <Text style={[styles.rowName, fg, heading]}>{item.child_name}</Text>
                      {age != null && age >= 0 ? <Text style={[styles.rowMeta, muted, label]}>{age} yrs</Text> : null}
                    </View>
                    <Text style={[styles.rowMeta, muted, label]}>{item.parent_name}</Text>
                  </View>
                  <View style={styles.visitInfo}>
                    {type ? <Text style={[styles.rowStatus, styles.rightText, label, { color: membership ? palette.primary : palette.text }]}>{type}</Text> : null}
                    <Text style={[styles.rowMeta, styles.rightText, muted, label]}>In {clock(item.checked_in_at)} · {onSite
                      ? <Text style={{ color: palette.emerald }}>Active</Text>
                      : 'Out ' + clock(item.checked_out_at)}</Text>
                  </View>
                </Pressable>;
              })}
            </View> : null}
            {filter === 'staff' ? <View>
              <View style={styles.split}><Text style={[styles.sectionTitle, fg, heading]}>Staff Punches</Text><Text style={[muted, label]}>{punches.length} logged</Text></View>
              {staffListError ? <Pressable accessibilityRole="button" onPress={() => setRetry(value => value + 1)}>
                <Text style={[styles.empty, muted]}>Couldn’t load absent staff. Tap to retry.</Text>
              </Pressable> : null}
              {punches.length === 0 && absentStaff.length === 0 ? <Text style={[styles.empty, muted]}>No staff punches recorded.</Text> : null}
              {punches.map((item, index) => {
                const onSite = day === today && !item.punch_out;
                const status = onSite ? 'On site' : item.punch_out ? 'Left' : 'No punch-out';
                const statusColor = onSite ? palette.emerald : item.punch_out ? palette.primary : palette.crimson;
                const worked = item.employee_id ? workedByEmployee.get(item.employee_id) : undefined;
                const shift = item.employee_id ? shifts[item.employee_id] : undefined;
                const scheduled = shift && istDay(new Date(shift.created_at)) <= day
                  ? (clockMinutes(shift.end_time) - clockMinutes(shift.start_time) + 1440) % 1440 : 0;
                let hoursColor = palette.textMuted;
                if (scheduled > 0 && worked) {
                  if (worked.creditedMinutes >= scheduled) hoursColor = palette.emerald;
                  else if (!worked.open) hoursColor = palette.mode === 'dark' ? '#FCD34D' : '#946200';
                }
                const minutes = worked && (item.punch_out || onSite || worked.minutes > 0) ? Math.floor(worked.minutes) : null;
                return <Pressable key={item.attendance_log_id ?? item.punch_in + index} accessibilityRole="button" disabled={!item.employee_id}
                accessibilityHint="Long press to manage this staff member’s punches."
                accessibilityActions={[{ name: 'managePunches', label: 'Manage punches' }]}
                onAccessibilityAction={event => {
                  if (item.employee_id && event.nativeEvent.actionName === 'managePunches') {
                    openStaffEditor({ employee_id: item.employee_id, employee_name: item.employee_name });
                  }
                }}
                onLongPress={() => item.employee_id && openStaffEditor({ employee_id: item.employee_id, employee_name: item.employee_name })}
                onPress={() => item.employee_id && onOpenEmployee(item.employee_id, day)}
                  style={({ pressed }) => [styles.row, outline, pressed && { opacity: 0.65 }]}>
                  <View style={styles.rowCopy}>
                    <Text style={[styles.rowName, fg, heading]}>{item.employee_name}</Text>
                    <Text style={[styles.rowMeta, muted, label]}>In {clock(item.punch_in)} · {onSite ? 'Active' : 'Out ' + clock(item.punch_out)}</Text>
                  </View>
                  <View style={styles.visitInfo}>
                    <Text style={[styles.rowStatus, styles.rightText, label, { color: statusColor }]}>{status}</Text>
                    {minutes !== null ? <Text style={[styles.rowMeta, styles.rightText, label, { color: hoursColor }]}>
                      {Math.floor(minutes / 60)}h {minutes % 60}m worked
                    </Text> : null}
                  </View>
                </Pressable>;
              })}
              {absentStaff.map(member => (
                <Pressable key={member.employee_id} accessibilityRole="button"
                  accessibilityHint="Long press to manage this staff member’s punches."
                  accessibilityActions={[{ name: 'managePunches', label: 'Manage punches' }]}
                  onAccessibilityAction={event => { if (event.nativeEvent.actionName === 'managePunches') openStaffEditor(member); }}
                  onLongPress={() => openStaffEditor(member)} onPress={() => onOpenEmployee(member.employee_id, day)}
                  style={({ pressed }) => [styles.row, outline, pressed && { opacity: 0.65 }]}>
                  <Text style={[styles.rowCopy, styles.rowName, fg, heading]}>{member.employee_name}</Text>
                  <Text style={[styles.rowStatus, label, { color: palette.crimson }]}>Absent</Text>
                </Pressable>
              ))}
            </View> : null}
          </Animated.View> : null}
          </Animated.View>
        </ScrollView>
        <AdminNavBar selected="overview" onNavigate={onNavigate} />
      </View>
      <Modal visible={visitEdit !== null} transparent animationType="fade" onRequestClose={() => selectedTime ? closeTimeDial() : closeVisitEditor()}>
        {visitEdit ? <View style={styles.visitOverlay}>
          <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={closeVisitEditor} />
          <View accessibilityViewIsModal={selectedTime === null} accessibilityElementsHidden={selectedTime !== null}
            importantForAccessibility={selectedTime ? 'no-hide-descendants' : 'auto'} style={[styles.pickerPanel, styles.visitPanel, visitPanelTheme]}>
            <View style={styles.split}>
              <Text accessibilityRole="header" style={[styles.sectionTitle, visitText, heading]}>
                {confirmDelete ? 'Delete check-in?' : 'Edit check-in'}
              </Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Close check-in popup" disabled={savingVisit}
                onPress={closeVisitEditor} style={styles.visitClose}>
                <Icon name="close" size={22} color={visitText.color} />
              </Pressable>
            </View>
            <Text style={[visitMuted, label]}>{visitEdit.visit.child_name}</Text>
            {confirmDelete ? <Text style={[visitText, label]}>This permanently removes the visit from the Daily Log.</Text> : (
              <>
                <Text style={[visitMuted, label]}>Venue time (IST), 24-hour HH:MM.</Text>
                {timeFields(visitEdit)}
                {visitEdit.visit.status === 'active' ? <Text style={[visitMuted, label]}>Leave check-out blank to keep the visit active.</Text> : null}
              </>
            )}
            {visitError ? <Text accessibilityRole="alert" style={visitDanger}>{visitError}</Text> : null}
            <View style={styles.visitActions}>
              <Pressable accessibilityRole="button" disabled={savingVisit} style={[form.option, styles.visitSecondary, visitSecondaryTheme]}
                onPress={() => { setConfirmDelete(!confirmDelete); setVisitError(null); }}>
                <Text style={[form.optionText, confirmDelete ? visitText : visitDanger]}>{confirmDelete ? 'Back' : 'Delete check-in'}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" disabled={savingVisit}
                style={[form.save, confirmDelete ? visitDeleteTheme : [styles.visitSave, visitSaveTheme]]} onPress={() => void updateVisit(confirmDelete)}>
                <Text style={[form.saveText, confirmDelete ? visitDanger : styles.visitActionText]}>
                  {savingVisit ? 'Working…' : confirmDelete ? 'Delete check-in' : 'Save times'}
                </Text>
              </Pressable>
            </View>
          </View>
          {timeDialPopup(false, visitEdit.visit.status === 'active')}
        </View> : null}
      </Modal>
      <Modal visible={visitRestoreChoice !== null} transparent animationType="fade"
        onRequestClose={() => { if (!savingVisit) { setVisitRestoreChoice(null); setVisitError(null); } }}>
        {visitRestoreChoice ? <View style={styles.visitOverlay}>
          <Pressable accessible={false} style={StyleSheet.absoluteFill}
            onPress={() => { if (!savingVisit) { setVisitRestoreChoice(null); setVisitError(null); } }} />
          <View accessibilityViewIsModal style={[styles.pickerPanel, styles.visitPanel, visitPanelTheme]}>
            <View style={styles.split}>
              <Text accessibilityRole="header" style={[styles.sectionTitle, visitText, heading]}>Restore membership visit?</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Close visit restore popup" disabled={savingVisit}
                onPress={() => { setVisitRestoreChoice(null); setVisitError(null); }} style={styles.visitClose}>
                <Icon name="close" size={22} color={visitText.color} />
              </Pressable>
            </View>
            <Text style={[visitMuted, label]}>
              {visitRestoreChoice.childName} used {visitRestoreChoice.visitsUsed} of {visitRestoreChoice.maxVisits} visits
              {visitRestoreChoice.planName ? ` on ${visitRestoreChoice.planName}` : ''}. Add one visit back to this membership?
            </Text>
            {visitError ? <Text accessibilityRole="alert" style={visitDanger}>{visitError}</Text> : null}
            <View style={styles.visitRestoreActions}>
              <Pressable accessibilityRole="button" disabled={savingVisit}
                style={[form.option, styles.visitSecondary, visitSecondaryTheme]}
                onPress={() => { setVisitRestoreChoice(null); setVisitError(null); }}>
                <Text style={[form.optionText, visitText]}>Keep check-in</Text>
              </Pressable>
              <Pressable accessibilityRole="button" disabled={savingVisit}
                style={[form.option, styles.visitSecondary, visitSecondaryTheme]}
                onPress={() => void resolveVisitRestoreChoice(false)}>
                <Text style={[form.optionText, visitText]}>{savingVisit ? 'Working…' : 'Delete only'}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" disabled={savingVisit}
                style={[form.save, visitDeleteTheme]} onPress={() => void resolveVisitRestoreChoice(true)}>
                <Text style={[form.saveText, visitDanger]}>{savingVisit ? 'Working…' : 'Delete + restore'}</Text>
              </Pressable>
            </View>
          </View>
        </View> : null}
      </Modal>
      <Modal visible={staffEditor !== null} transparent animationType="fade"
        onRequestClose={() => selectedTime ? closeTimeDial() : closeStaffEditor()}>
        {staffEditor ? <View style={styles.visitOverlay}>
          <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={closeStaffEditor} />
          <View accessibilityViewIsModal={selectedTime === null} accessibilityElementsHidden={selectedTime !== null}
            importantForAccessibility={selectedTime ? 'no-hide-descendants' : 'auto'} style={[styles.pickerPanel, styles.visitPanel, visitPanelTheme]}>
            <View style={styles.split}>
              <Text accessibilityRole="header" style={[styles.sectionTitle, visitText, heading]}>
                {punchAction?.kind === 'delete' ? 'Delete punch?' : punchAction?.kind === 'edit'
                  ? punchAction.draft.punch ? 'Edit punch' : 'Add punch' : 'Staff punches'}
              </Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Close staff punches" disabled={savingVisit}
                onPress={closeStaffEditor} style={styles.visitClose}>
                <Icon name="close" size={22} color={visitText.color} />
              </Pressable>
            </View>
            <Text style={[visitMuted, label]}>{staffEditor.employee_name} · {prettyDate(day, { month: 'short', day: 'numeric', year: 'numeric' })}</Text>
            {punchAction?.kind === 'edit' ? <>
              <Text style={[visitMuted, label]}>Venue time (IST), 24-hour HH:MM.</Text>
              {timeFields(punchAction.draft, true)}
            </> : punchAction?.kind === 'delete' ? (
              <Text style={[visitText, label]}>Permanently remove the {clock(punchAction.punch.punch_in)} punch?</Text>
            ) : loading ? <ActivityIndicator color={visitText.color} /> : error ? (
              <Pressable accessibilityRole="button" onPress={() => setRetry(value => value + 1)}>
                <Text style={[visitDanger, label]}>Couldn’t reload punches. Tap to retry.</Text>
              </Pressable>
            ) : staffPunches.length ? (
              <ScrollView style={styles.punchList}>
                {staffPunches.map(punch => (
                  <View key={punch.attendance_log_id ?? punch.punch_in} style={[styles.punchItem, { borderColor: palette.outline }]}>
                    <Pressable accessibilityRole="button" accessibilityHint="Edit punch times" disabled={!punch.attendance_log_id}
                      onPress={() => startPunchEdit(punch)} style={styles.punchTimes}>
                      <Text style={[visitText, label]}>In {clock(punch.punch_in)}</Text>
                      <Text style={[visitMuted, label]}>Out {clock(punch.punch_out)}</Text>
                    </Pressable>
                    <Pressable accessibilityRole="button" accessibilityLabel={'Delete punch at ' + clock(punch.punch_in)}
                      disabled={!punch.attendance_log_id} style={[form.option, styles.visitSecondary, visitSecondaryTheme]}
                      onPress={() => { setVisitError(null); setPunchAction({ kind: 'delete', punch }); }}>
                      <Text style={[form.optionText, visitDanger]}>Delete punch</Text>
                    </Pressable>
                  </View>
                ))}
              </ScrollView>
            ) : <Text style={[visitMuted, label]}>No punches recorded.</Text>}
            {visitError ? <Text accessibilityRole="alert" style={visitDanger}>{visitError}</Text> : null}
            {punchAction ? <View style={styles.visitActions}>
              <Pressable accessibilityRole="button" disabled={savingVisit} style={[form.option, styles.visitSecondary, visitSecondaryTheme]}
                onPress={() => { setVisitError(null); setPunchAction(null); }}>
                <Text style={[form.optionText, visitText]}>Back</Text>
              </Pressable>
              <Pressable accessibilityRole="button" disabled={savingVisit}
                style={[form.save, punchAction.kind === 'delete' ? visitDeleteTheme : [styles.visitSave, visitSaveTheme]]}
                onPress={() => void updatePunch()}>
                <Text style={[form.saveText, punchAction.kind === 'delete' ? visitDanger : styles.visitActionText]}>
                  {savingVisit ? 'Working…' : punchAction.kind === 'delete' ? 'Delete punch' : 'Save punch'}
                </Text>
              </Pressable>
            </View> : (
              <Pressable accessibilityRole="button" disabled={loading || Boolean(error)}
                style={[form.save, styles.visitSave, visitSaveTheme, styles.addPunch]} onPress={() => startPunchEdit(null)}>
                <Text style={[form.saveText, styles.visitActionText]}>Add punch</Text>
              </Pressable>
            )}
          </View>
          {timeDialPopup(true, day === today)}
        </View> : null}
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { paddingHorizontal: 16, paddingBottom: 94, gap: 16 },
  header: { minHeight: 66, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 9 },
  title: { flex: 1, fontSize: 20, fontWeight: '800' },
  lexend: { fontFamily: 'LexendBold', fontWeight: 'normal' },
  instrument: { fontFamily: 'InstrumentMedium' },
  pickerPanel: { borderRadius: 22, padding: 16, gap: 12 },
  timeField: { flex: 1, gap: 6 },
  timeInput: { borderWidth: 1, borderRadius: 10, minHeight: 44, paddingHorizontal: 10, justifyContent: 'center' },
  dial: { flexDirection: 'row', justifyContent: 'center', gap: 8 },
  dialColumn: { width: 64, alignItems: 'center', gap: 4 },
  dialPanel: { maxWidth: 300 },
  dialUnit: { fontSize: 11, height: 15, includeFontPadding: false },
  dialPreview: { fontSize: 22, textAlign: 'center', marginVertical: 2 },
  dialDone: { minHeight: 44, borderRadius: 999, alignItems: 'center', justifyContent: 'center', marginTop: 6 },
  dialViewport: { width: '100%', height: dialRowHeight * 3 },
  dialContent: { paddingVertical: dialRowHeight },
  dialStep: { height: dialRowHeight, alignItems: 'center', justifyContent: 'center' },
  dialCurrent: { position: 'absolute', top: dialRowHeight, left: 0, right: 0, height: dialRowHeight, borderRadius: 8 },
  dialValue: { width: '100%', fontSize: 17, lineHeight: 22, textAlign: 'center', textAlignVertical: 'center', includeFontPadding: false, fontVariant: ['tabular-nums'] },
  dialValueOn: { fontWeight: '700' },
  clearTime: { alignSelf: 'flex-end', minHeight: 44, justifyContent: 'center' },
  visitOverlay: { flex: 1, justifyContent: 'center', padding: 22, backgroundColor: '#0007' },
  visitPanel: { borderWidth: 1, width: '100%', maxWidth: 420, alignSelf: 'center' },
  visitClose: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  visitActions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 4 },
  visitRestoreActions: { gap: 8, marginTop: 4 },
  visitSecondary: { minHeight: 44, backgroundColor: 'transparent' },
  visitSave: { backgroundColor: '#FFFFFF', borderWidth: 1 },
  visitActionText: { color: '#161616' },
  punchList: { maxHeight: 230 },
  punchItem: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  punchTimes: { flex: 1, minHeight: 44, justifyContent: 'center', gap: 3 },
  addPunch: { alignSelf: 'flex-end' },
  split: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 9 },
  dateSummary: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 7 },
  dateCountPill: { flexShrink: 0, minHeight: 27, borderRadius: 999, paddingHorizontal: 8, justifyContent: 'center' },
  dateCount: { fontSize: 11, lineHeight: 14, fontVariant: ['tabular-nums'] },
  revenueSummary: { gap: 1, marginBottom: 8 },
  revenueHeading: { fontSize: 13, fontWeight: '700', marginBottom: 2 },
  revenueRow: { minHeight: 28, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  revenueCategory: { flex: 1, fontSize: 12 },
  revenueAmount: { fontSize: 12, fontWeight: '700', fontVariant: ['tabular-nums'] },
  sectionTitle: { fontSize: 17, fontWeight: '700' },
  filters: { flexDirection: 'row', padding: 4, borderRadius: 99 },
  filterThumb: { position: 'absolute', left: 4, top: 4, bottom: 4, width: filterWidth, borderRadius: 99 },
  filterLabel: { fontSize: 13 },
  filter: { width: filterWidth, alignItems: 'center', justifyContent: 'center', minHeight: 34, borderRadius: 99 },
  row: { flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, gap: 8 },
  rowCopy: { flex: 1, gap: 4 },
  visitInfo: { maxWidth: '52%', alignItems: 'flex-end', gap: 4 },
  rightText: { textAlign: 'right' },
  nameLine: { flexDirection: 'row', alignItems: 'baseline', gap: 6 },
  rowName: { flexShrink: 1, fontSize: 15, fontWeight: '700' },
  rowMeta: { fontSize: 13 },
  rowStatus: { fontSize: 12, marginTop: 2 },
  empty: { fontSize: 13, paddingVertical: 14 },
});
