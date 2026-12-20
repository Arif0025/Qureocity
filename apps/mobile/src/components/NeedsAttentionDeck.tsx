import { CHECKED_FINDINGS_KEY, checkKey } from '../lib/widgetData';
import { refreshWidgets } from '../lib/widgets';
import { useConfirmation } from './ThemedConfirmation';
import { useFonts } from 'expo-font';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  AppState,
  Easing,
  Alert,
  Linking,
  Modal,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { RegistrationReview, type Registration } from './StaffRegistration';
import { supabase } from '../lib/supabase';
import { formatRevenue, shiftRevenueDay } from '../lib/revenue';
import { venueDays } from '../lib/leaveDates';
import { currentMonth, type AttendanceSummary } from '../lib/staffAttendance';
import { useAppTheme } from '../theme/ThemeContext';
import Icon, { type IconName } from './Icon';
import { Collapsible, FadeSwap, PopIn } from './Motion';
import type { MessageTemplateEvent, MessageTemplateValues } from '../lib/messageTemplates';

export type LeaveAttentionItem = {
  id: string;
  employee_id: string;
  employee_name: string;
  start_date: string;
  end_date: string;
  reason: string;
  created_at: string;
  scheduled_shift_hours: number | null;
  salary_type: 'monthly' | 'hourly' | null;
  paid_days_this_month?: number;
  unpaid_days_this_month?: number;
  paid_days_previous_month?: number;
  unpaid_days_previous_month?: number;
  worked_hours_this_month?: number;
  attendance_this_month?: AttendanceSummary;
  attendance_previous_month?: AttendanceSummary;
};

type LeaveRequest = LeaveAttentionItem & {
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  paid_dates: string[] | null;
};
type LeaveWorkDetails = {
  hours: [number, number];
  days: [number, number];
};

export type MemberAttentionItem = {
  id: string;
  receipt_number: string;
  registration_type: 'new' | 'renewal' | 'special';
  membership_display_type?: 'new' | 'renewal' | 'special';
  child_name: string;
  child_age?: number | null;
  allergies?: string | null;
  medical_conditions?: string | null;
  special_instructions?: string | null;
  parent_name: string;
  phone?: string | null;
  secondary_phone?: string | null;
  plan_name: string | null;
  previous_plan_name?: string | null;
  plan_price?: number | null;
  special_event_date?: string | null;
  plan_event_date?: string | null;
  submitted_at: string;
};

export type PartyAttentionItem = {
  id: string;
  plan_name: string;
  plan_price: number | null;
  area_type: 'party_room' | 'entire_play_area';
  kids_count: number;
  adults_count: number;
  duration_minutes: number;
  parent_name: string;
  phone: string;
  child_name: string;
  custom_request: boolean;
  request_message: string | null;
  admin_quote: number | null;
  starts_at: string;
  ends_at: string;
  status: 'pending' | 'quoted';
  created_at?: string | null;
  reviewed_at?: string | null;
};

// One finding from the daily checks (migration 0151), shown as its own card.
export type CheckAttentionItem = {
  day: string;
  kind: 'staff' | 'visits' | 'revenue' | 'pending_membership' | 'missing_price';
  subject_id: string;
  subject_name: string;
  details: {
    punches?: { id?: string; in: string; out: string | null }[];
    visits?: { id?: string; in: string; out: string | null; status: string; type?: string | null }[];
    memberships?: { id: string; plan_name: string | null; type: string; amount: number | null }[];
    visit_ids?: string[];
    registration_ids?: string[];
    day_pass?: number | null;
    membership?: number | null;
    decision?: 'day_pass' | 'membership' | 'both' | null;
    price_items?: number;
  };
};

type DeckCard =
  | { kind: 'leave'; id: string; item: LeaveAttentionItem }
  | { kind: 'member'; id: string; item: MemberAttentionItem }
  | { kind: 'party'; id: string; item: PartyAttentionItem }
  | { kind: 'check'; id: string; item: CheckAttentionItem }
  | { kind: 'registration'; id: string; item: Registration };

const checkClock = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
// The key changes when the records behind a finding change, so a new problem shows again after "Looks fine".
const checkTitle = (item: CheckAttentionItem) => item.kind === 'staff' ? 'Check punches'
  : item.kind === 'visits' ? 'Check visits'
    : item.kind === 'missing_price' ? 'Missing price'
      : item.kind === 'pending_membership' ? 'Day pass + pending plan'
        : 'Day pass + membership';
const checkSummary = (item: CheckAttentionItem) => {
  if (item.kind === 'staff') {
    const punches = item.details.punches ?? [];
    if (punches.some(punch => punch.out && punch.out < punch.in)) return 'A punch-out is before its punch-in';
    if (punches.some(punch => !punch.out)) return 'No punch-out after closing';
    return `${punches.length} punches on one day`;
  }
  if (item.kind === 'visits') {
    const visits = item.details.visits ?? [];
    if (visits.some(visit => visit.out && visit.out < visit.in)) return 'A check-out is before its check-in';
    if (visits.some(visit => visit.status === 'active')) return 'Still checked in after closing';
    return `${visits.length} check-ins on one day`;
  }
  if (item.kind === 'missing_price') return `${item.details.price_items ?? 1} record(s) need a price in Estimated Revenue`;
  if (item.kind === 'pending_membership') return 'Paid a day pass while a membership waits for approval';
  return 'Paid a day pass and a membership the same day. Choose what counts as revenue.';
};
const timeLines = (rows: { in: string; out: string | null; status?: string }[] | undefined) => (rows ?? [])
  .map(row => `${checkClock.format(new Date(row.in))} → ${row.out ? checkClock.format(new Date(row.out)) : row.status === 'active' ? 'still in' : 'no punch-out'}`)
  .join('\n');

export type AttentionMessagePayload = {
  phone: string;
  event: MessageTemplateEvent;
  title: string;
  values: MessageTemplateValues;
  initialMessage: string;
};

function timeAgoLabel(iso?: string | null) {
  if (!iso) return 'Just now';
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return 'Recently';
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60_000));
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays}d ago`;
}

function shortDateRange(start: string, end: string) {
  const fmt = (v: string) =>
    new Date(`${v.slice(0, 10)}T12:00:00`).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
    });
  return start.slice(0, 10) === end.slice(0, 10) ? fmt(start) : `${fmt(start)}–${fmt(end)}`;
}

function partyDateTime(value: string) {
  return new Date(value).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function formatInr(amount: number | null | undefined) {
  if (amount == null || !Number.isFinite(Number(amount))) return '—';
  return `₹${Number(amount).toLocaleString('en-IN')}`;
}

export default function NeedsAttentionDeck({
  refreshSignal,
  onCountsChanged,
  onOpenMessage,
  onOpenCustomer,
}: {
  refreshSignal: number;
  onCountsChanged?: () => void;
  onOpenMessage: (draft: AttentionMessagePayload) => void;
  onOpenCustomer?: (child: { id: string; name: string }) => void;
}) {
  const { confirm } = useConfirmation();
  const { palette } = useAppTheme();
  const { width: screenWidth } = useWindowDimensions();
  const isDark = palette.mode === 'dark';
  const [fontsLoaded] = useFonts({
    LexendBold: require('../../assets/Lexend-Bold.ttf'),
    InstrumentMedium: require('../../assets/InstrumentSans-Medium.ttf'),
  });
  const headline = fontsLoaded ? styles.lexend : null;
  const body = fontsLoaded ? styles.instrument : null;

  const [index, setIndex] = useState(0);
  const [attendanceMetricMode, setAttendanceMetricMode] = useState<'hours' | 'days'>('hours');
  const [queueUnavailable, setQueueUnavailable] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [detailCard, setDetailCard] = useState<DeckCard | null>(null);
  const [declineLeave, setDeclineLeave] = useState<LeaveAttentionItem | null>(null);
  const leaveDecisionPending = useRef(false);
  const [paidDates, setPaidDates] = useState<string[]>([]);
  const [workDetails, setWorkDetails] = useState<(LeaveWorkDetails & { employeeId: string }) | null>(null);
  const [workDetailsError, setWorkDetailsError] = useState(false);
  const attendanceMetricOpacity = useRef(new Animated.Value(1)).current;

  const [leaveItems, setLeaveItems] = useState<LeaveAttentionItem[]>([]);
  const [memberItems, setMemberItems] = useState<MemberAttentionItem[]>([]);
  const [partyItems, setPartyItems] = useState<PartyAttentionItem[]>([]);
  const [memberDetails, setMemberDetails] = useState<Record<string, MemberAttentionItem>>({});
  const [planPrices, setPlanPrices] = useState<Record<string, number>>({});
  const [heldMemberIds, setHeldMemberIds] = useState<string[]>([]);
  const [checkItems, setCheckItems] = useState<CheckAttentionItem[]>([]);
  const [checkedKeys, setCheckedKeys] = useState<string[]>([]);
  const [registrationItems, setRegistrationItems] = useState<Registration[]>([]);
  const [reviewRegistration, setReviewRegistration] = useState<Registration | null>(null);

  const [quoteModal, setQuoteModal] = useState<PartyAttentionItem | null>(null);
  const [quoteInput, setQuoteInput] = useState('');

  const loadAll = useCallback(async () => {
    try {
      const today = new Date().toLocaleDateString('en-CA', {
        timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
      });
      const monthStart = today.slice(0, 7) + '-01';
      const previousMonth = new Date(Date.parse(monthStart) - 86_400_000).toISOString().slice(0, 7) + '-01';
      const yesterday = shiftRevenueDay(today, -1);
      const [leaveRes, attendanceRes, previousAttendanceRes, regRes, partyRes, plansRes, checksToday, checksYesterday, staffRegRes] = await Promise.all([
        supabase.rpc('admin_leave_overview'),
        supabase.rpc('admin_staff_attendance_summary', { p_month_start: monthStart, p_employee_id: null }),
        supabase.rpc('admin_staff_attendance_summary', { p_month_start: previousMonth, p_employee_id: null }),
        supabase.rpc('admin_mobile_pending_registration_list', { p_limit: 30, p_offset: 0 }),
        supabase
          .from('party_bookings')
          .select(
            'id,plan_name,plan_price,area_type,kids_count,adults_count,duration_minutes,parent_name,phone,child_name,custom_request,request_message,admin_quote,starts_at,ends_at,status,created_at,reviewed_at',
          )
          .in('status', ['pending', 'quoted'])
          .order('starts_at', { ascending: true })
          .limit(50),
        supabase.from('membership_plans').select('name,price'),
        supabase.rpc('admin_daily_checks', { p_day: today }),
        supabase.rpc('admin_daily_checks', { p_day: yesterday }),
        supabase.from('staff_registrations').select('*').eq('status', 'submitted').order('submitted_at', { ascending: true }),
      ]);
      // Staff registrations (0153) waiting for review. Missing table = no cards.
      setRegistrationItems(staffRegRes.error ? [] : (staffRegRes.data ?? []) as Registration[]);

      // Daily checks are optional: if 0151 isn't applied yet the deck simply shows no check cards.
      const findings: CheckAttentionItem[] = [];
      for (const [day, result] of [[yesterday, checksYesterday], [today, checksToday]] as const) {
        if (result.error || !Array.isArray(result.data)) continue;
        for (const row of result.data as Omit<CheckAttentionItem, 'day'>[]) {
          if (row.kind === 'revenue' && row.details?.decision) continue;
          findings.push({ ...row, day, details: row.details ?? {} });
        }
      }
      setCheckItems(findings);
      setDetailCard(current => {
        if (current?.kind !== 'check') return current;
        const fresh = findings.find(row => row.day === current.item.day && row.kind === current.item.kind && row.subject_id === current.item.subject_id);
        return fresh ? { ...current, item: fresh } : null;
      });

      setQueueUnavailable(Boolean(leaveRes.error || regRes.error || partyRes.error));
      if (!plansRes.error && plansRes.data) {
        const prices: Record<string, number> = {};
        for (const p of plansRes.data as { name: string; price: number | null }[]) {
          if (p.name && p.price != null) prices[p.name.toLowerCase()] = Number(p.price);
        }
        setPlanPrices(prices);
      }

      if (!leaveRes.error) {
        const requests = (leaveRes.data as { requests?: LeaveRequest[] } | null)?.requests ?? [];
        const attendance = new Map(
          ((attendanceRes.data ?? []) as AttendanceSummary[]).map(row => [row.employee_id, row]),
        );
        const previousAttendance = new Map(
          ((previousAttendanceRes.data ?? []) as AttendanceSummary[]).map(row => [row.employee_id, row]),
        );
        setLeaveItems(requests.filter(request => request.status === 'pending').map(request => {
          const summary = attendance.get(request.employee_id);
          const lastMonthSummary = previousAttendance.get(request.employee_id);
          const thisMonthPaid = Number(summary?.paid_leave_days_this_month ?? 0);
          const lastMonthPaid = Number(lastMonthSummary?.paid_leave_days_this_month ?? 0);
          const thisMonthUnpaid = summary == null || summary.working_days_this_month == null || summary.scheduled_hours_this_month == null
            ? 0
            : Math.max(0, Number(summary.working_days_this_month) - Number(summary.actual_working_days) - thisMonthPaid);
          const lastMonthUnpaid = lastMonthSummary == null || lastMonthSummary.working_days_this_month == null || lastMonthSummary.scheduled_hours_this_month == null
            ? 0
            : Math.max(0, Number(lastMonthSummary.working_days_this_month) - Number(lastMonthSummary.actual_working_days) - lastMonthPaid);
          return {
            ...request,
            paid_days_this_month: thisMonthPaid,
            unpaid_days_this_month: thisMonthUnpaid,
            paid_days_previous_month: lastMonthPaid,
            unpaid_days_previous_month: lastMonthUnpaid,
            worked_hours_this_month: summary?.total_hours_this_month,
            attendance_this_month: summary,
            attendance_previous_month: previousAttendance.get(request.employee_id),
          };
        }));
      }

      if (!regRes.error) {
        setMemberItems((regRes.data as MemberAttentionItem[] | null) ?? []);
      }

      if (!partyRes.error) {
        setPartyItems((partyRes.data as PartyAttentionItem[] | null) ?? []);
      }
    } catch {
      setQueueUnavailable(true);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll, refreshSignal]);

  // Daily checks change with the clock (e.g. no punch-out after closing), so refresh quietly every few minutes.
  useEffect(() => {
    const timer = setInterval(() => { if (AppState.currentState === 'active') void loadAll(); }, 180_000);
    return () => clearInterval(timer);
  }, [loadAll]);

  useEffect(() => {
    void SecureStore.getItemAsync(CHECKED_FINDINGS_KEY).then(saved => {
      if (!saved) return;
      try { setCheckedKeys((JSON.parse(saved) as string[]).filter(key => typeof key === 'string')); } catch { /* ignore a bad value */ }
    }).catch(() => undefined);
  }, []);

  // Live updates: new registrations, renewals, special-day passes, parties and leave requests appear without a reload.
  // Bursts of changes are batched into one quiet reload; coming back to the app also refreshes, in case events were missed.
  const liveReloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const scheduleReload = () => {
      if (liveReloadTimer.current) clearTimeout(liveReloadTimer.current);
      liveReloadTimer.current = setTimeout(() => {
        void loadAll();
        onCountsChanged?.();
      }, 400);
    };
    const channel = supabase.channel('mobile-admin-needs-attention')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'membership_registrations' }, scheduleReload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'employee_leave_requests' }, scheduleReload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'party_bookings' }, scheduleReload)
      .subscribe();
    const appState = AppState.addEventListener('change', state => { if (state === 'active') scheduleReload(); });
    return () => {
      if (liveReloadTimer.current) clearTimeout(liveReloadTimer.current);
      appState.remove();
      void supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadAll]);

  const orderedMembers = useMemo(() => {
    const heldSet = new Set(heldMemberIds);
    const front = memberItems.filter((m) => !heldSet.has(m.id));
    const back = heldMemberIds
      .map((id) => memberItems.find((m) => m.id === id))
      .filter((m): m is MemberAttentionItem => Boolean(m));
    return [...front, ...back];
  }, [memberItems, heldMemberIds]);

  const allCards = useMemo<DeckCard[]>(() => {
    const leaves: DeckCard[] = leaveItems.map((item) => ({ kind: 'leave', id: `leave:${item.id}`, item }));
    const members: DeckCard[] = orderedMembers.map((item) => ({ kind: 'member', id: `member:${item.id}`, item }));
    const parties: DeckCard[] = partyItems.map((item) => ({ kind: 'party', id: `party:${item.id}`, item }));
    const checked = new Set(checkedKeys);
    const checks: DeckCard[] = checkItems.filter(item => !checked.has(checkKey(item)))
      .map((item) => ({ kind: 'check', id: `check:${item.day}:${item.kind}:${item.subject_id}`, item }));
    const registrations: DeckCard[] = registrationItems.map((item) => ({ kind: 'registration', id: `registration:${item.employee_id}`, item }));
    return [...leaves, ...registrations, ...members, ...parties, ...checks];
  }, [leaveItems, registrationItems, orderedMembers, partyItems, checkItems, checkedKeys]);

  const safeIndex = allCards.length === 0 ? 0 : Math.min(index, allCards.length - 1);
  const activeCard = allCards[safeIndex] ?? null;
  // Match the pager viewport inside the modal card (20px padding + 1px border per side).
  const monthPagerWidth = Math.max(180, Math.min(screenWidth - 44, 358) - 42);
  const monthPageGap = 20;
  const monthSnapInterval = monthPagerWidth + monthPageGap;
  const deckPageKey = `${safeIndex}:${activeCard?.id ?? ''}`;
  const deckSlide = useMemo(() => new Animated.Value(0), [deckPageKey]);
  const deckChanging = useRef(false);
  const [deckWidth, setDeckWidth] = useState(0);
  const [deckTarget, setDeckTarget] = useState<number | null>(null);
  const previousDeckIndex = deckTarget != null && deckTarget < safeIndex ? deckTarget : safeIndex - 1;
  const nextDeckIndex = deckTarget != null && deckTarget > safeIndex ? deckTarget : safeIndex + 1;
  const deckCardGap = 8;
  const deckPageWidth = deckWidth + deckCardGap;
  const settleDeckSlide = (toValue: number, velocity = 0) => Animated.spring(deckSlide, {
    toValue,
    velocity,
    damping: 28,
    stiffness: 260,
    mass: 0.8,
    overshootClamping: true,
    restDisplacementThreshold: 0.5,
    restSpeedThreshold: 5,
    useNativeDriver: false,
  });
  const resetDeckSlide = () => {
    deckChanging.current = true;
    settleDeckSlide(0).start(() => {
      deckChanging.current = false;
    });
  };

  useLayoutEffect(() => {
    deckSlide.setValue(0);
    deckChanging.current = false;
  }, [deckPageWidth, deckSlide]);

  const navigateDeck = (targetIndex: number, direction: -1 | 1, velocity = 0) => {
    if (deckChanging.current) return;
    if (!deckWidth || targetIndex < 0 || targetIndex >= allCards.length || targetIndex === safeIndex) {
      resetDeckSlide();
      return;
    }

    deckChanging.current = true;
    setDeckTarget(targetIndex);
    settleDeckSlide(direction * deckPageWidth, velocity).start(({ finished }) => {
      if (finished) {
        setIndex(targetIndex);
      } else {
        deckChanging.current = false;
      }
      setDeckTarget(null);
    });
  };
  const deckPanResponder = PanResponder.create({
    onMoveShouldSetPanResponder: (_, { dx, dy }) => deckWidth > 0 && allCards.length > 1 && !deckChanging.current && Math.abs(dx) > 13 && Math.abs(dx) > Math.abs(dy) * 1.5,
    onPanResponderMove: (_, { dx }) => {
      const hasNext = safeIndex + (dx < 0 ? 1 : -1) >= 0 && safeIndex + (dx < 0 ? 1 : -1) < allCards.length;
      deckSlide.setValue(Math.max(-deckPageWidth, Math.min(deckPageWidth, dx * (hasNext ? 1 : 0.2))));
    },
    onPanResponderTerminate: resetDeckSlide,
    onPanResponderRelease: (_, { dx, dy, vx }) => {
      const committed = Math.abs(dx) > deckPageWidth * 0.17 || (Math.abs(dx) > 16 && Math.abs(vx) > 0.45);
      if (!committed || Math.abs(dx) < Math.abs(dy) * 1.5) {
        resetDeckSlide();
        return;
      }
      const direction = dx < 0 ? -1 : 1;
      const velocity = direction * Math.min(1500, Math.max(0, direction * vx * 1000));
      navigateDeck(safeIndex - direction, direction, velocity);
    },
  });

  const detailLeave = detailCard?.kind === 'leave' ? detailCard.item : null;
  const workDetailsEmployeeId = detailLeave?.employee_id;
  const detailWork = workDetails?.employeeId === detailLeave?.employee_id ? workDetails : null;
  useEffect(() => {
    setWorkDetails(null);
    setWorkDetailsError(false);
    if (!workDetailsEmployeeId) return;
    let live = true;
    const monthStart = currentMonth();
    const previousStart = new Date(Date.parse(monthStart) - 86_400_000).toISOString().slice(0, 7) + '-01';
    const next = new Date(monthStart + 'T00:00:00Z');
    next.setUTCMonth(next.getUTCMonth() + 1);
    const nextStart = next.toISOString().slice(0, 10);
    const timeZone = 'Asia/Kolkata';
    const dateFormat = new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    });

    async function loadWorkDetails() {
      if (!workDetailsEmployeeId) return;
      const employeeId = workDetailsEmployeeId;
      const hours: [number, number] = [0, 0];
      const workedDates = [new Set<string>(), new Set<string>()];
      const now = Date.now();
      for (let offset = 0; live; offset += 500) {
        const { data, error } = await supabase.from('attendance_logs').select('id,punch_in,punch_out')
          .eq('employee_id', employeeId).gte('punch_in', previousStart + 'T00:00:00+05:30')
          .lt('punch_in', nextStart + 'T00:00:00+05:30').order('punch_in').order('id').range(offset, offset + 499);
        if (error) throw error;
        for (const punch of data ?? []) {
          const start = Date.parse(punch.punch_in);
          const day = dateFormat.format(start);
          const elapsed = Math.max(0, (punch.punch_out ? Date.parse(punch.punch_out) : now) - start) / 3_600_000;
          const monthIndex = day >= monthStart ? 0 : 1;
          hours[monthIndex] += elapsed;
          workedDates[monthIndex].add(day);
        }
        if ((data?.length ?? 0) < 500) break;
      }
      if (live) setWorkDetails({ employeeId, hours, days: [workedDates[0].size, workedDates[1].size] });
    }
    void loadWorkDetails().catch(() => { if (live) setWorkDetailsError(true); });
    return () => { live = false; };
  }, [workDetailsEmployeeId, refreshSignal]);

  // Lazy-fetch full detail for the currently visible Membership card
  useEffect(() => {
    if (!activeCard || activeCard.kind !== 'member') return;
    const regId = activeCard.item.id;
    if (memberDetails[regId]) return;
    let active = true;
    void supabase
      .rpc('admin_mobile_pending_registration_detail', { p_registration_id: regId })
      .then(({ data, error }) => {
        if (!active || error || !data) return;
        setMemberDetails((prev) => ({ ...prev, [regId]: data as MemberAttentionItem }));
      });
    return () => {
      active = false;
    };
  }, [activeCard, memberDetails]);

  const callPhone = async (phone: string | null | undefined) => {
    const digits = (phone ?? '').replace(/[^\d+]/g, '');
    if (!digits) {
      Alert.alert('Phone unavailable', 'No phone number is recorded for this request.');
      return;
    }
    try {
      await Linking.openURL(`tel:${digits}`);
    } catch {
      Alert.alert('Could not open dialer', 'Unable to launch the phone app on this device.');
    }
  };

  // Actions
  const submitLeaveDecision = async (item: LeaveAttentionItem, decision: 'approved' | 'rejected', dates: string[] = []) => {
    if (leaveDecisionPending.current) return;
    leaveDecisionPending.current = true;
    setBusyKey(`leave:${item.id}`);
    try {
      const { error } = await supabase.rpc('admin_review_leave_request', {
        p_request_id: item.id,
        p_decision: decision,
        p_paid_dates: dates,
        p_review_note: '',
      });
      if (error) {
        Alert.alert('Action failed', error.message);
        return;
      }
      setDetailCard(null);
      setDeclineLeave(null);
      setLeaveItems(prev => prev.filter(row => row.id !== item.id));
      onCountsChanged?.();
      void loadAll();
    } catch {
      Alert.alert('Action failed', 'Couldn’t review this leave request. Try again.');
    } finally {
      leaveDecisionPending.current = false;
      setBusyKey(null);
    }
  };

  const handleHoldMember = (item: MemberAttentionItem) => {
    setHeldMemberIds((prev) => [...prev.filter((id) => id !== item.id), item.id]);
    const remaining = allCards.filter(card => card.id !== 'member:' + item.id);
    const next = allCards[(safeIndex + 1) % allCards.length];
    if (!next || remaining.length === 0) return;
    const members = remaining.filter(card => card.kind === 'member');
    const reordered = [
      ...remaining.filter(card => card.kind === 'leave'),
      ...remaining.filter(card => card.kind === 'registration'),
      ...members,
      ...remaining.filter(card => card.kind === 'party'),
      ...remaining.filter(card => card.kind === 'check'),
    ];
    const nextIndex = reordered.findIndex(card => card.id === next.id);
    const movedBeforeNext = next.kind === 'party' || next.kind === 'check';
    setIndex(Math.max(0, nextIndex + (movedBeforeNext ? 1 : 0)));
  };

  // "Looks fine" hides a finding on this phone until its records change. Keys older than a few days are dropped.
  const markFindingChecked = (item: CheckAttentionItem) => {
    const oldest = shiftRevenueDay(item.day, -3);
    setCheckedKeys(current => {
      const next = [...current.filter(key => key.slice(0, 10) >= oldest), checkKey(item)].slice(-60);
      void SecureStore.setItemAsync(CHECKED_FINDINGS_KEY, JSON.stringify(next)).then(() => refreshWidgets()).catch(() => undefined);
      return next;
    });
    setDetailCard(null);
  };

  const reviewRevenueFinding = async (item: CheckAttentionItem, decision: 'day_pass' | 'membership' | 'both') => {
    const key = `check:${item.day}:${item.kind}:${item.subject_id}`;
    setBusyKey(key);
    const { error } = await supabase.rpc('admin_review_daily_revenue', {
      p_day: item.day, p_child_id: item.subject_id, p_decision: decision,
      p_visit_ids: item.details.visit_ids, p_registration_ids: item.details.registration_ids,
    });
    setBusyKey(null);
    if (error) {
      confirm('Could not save', error.message, [{ text: 'OK' }]);
      void loadAll();
      return;
    }
    setCheckItems(current => current.filter(row => !(row.day === item.day && row.kind === item.kind && row.subject_id === item.subject_id)));
    setDetailCard(null);
    onCountsChanged?.();
  };

  // Sliding the card's control is the confirmation, so this runs straight away.
  const handleActivateMember = (item: MemberAttentionItem) => {
    const detail = memberDetails[item.id] ?? item;
    const steps: { text: string; style?: string; onPress?: () => void | Promise<void> }[] = [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Activate',
          onPress: async () => {
            setBusyKey(`member:${item.id}`);
            const { data, error } = await supabase.rpc('confirm_membership_registration', {
              p_registration_id: item.id,
            });
            setBusyKey(null);
            if (error) {
              Alert.alert('Could not activate', error.message);
              return;
            }
            if (data && typeof data === 'object' && 'success' in data && !(data as { success: boolean }).success) {
              Alert.alert('Already handled', 'Another admin already reviewed this registration.');
              void loadAll();
              return;
            }
            setMemberItems((prev) => prev.filter((r) => r.id !== item.id));
            onCountsChanged?.();
            const phone = detail.phone || detail.secondary_phone || '';
            if (phone) {
              const isSpecial = item.registration_type === 'special';
              onOpenMessage({
                phone,
                event: isSpecial ? 'special_day_approved' : 'membership_approved',
                title: `Message ${detail.parent_name}`,
                values: {
                  parent_name: detail.parent_name,
                  child_name: detail.child_name,
                  plan_name: detail.plan_name ?? 'Pass',
                  business_name: 'QureoCity',
                },
                initialMessage: isSpecial
                  ? 'Hi {{parent_name}}, {{child_name}}’s spot for {{plan_name}} at {{business_name}} is confirmed! See you soon.'
                  : 'Hi {{parent_name}}, {{child_name}}’s {{plan_name}} at {{business_name}} is now active! Welcome aboard.',
              });
            }
          },
        },
      ];
    void steps[1].onPress?.();
  };

  // Declining removes the request from the review queue (same as Discard on
  // the Requests screen) and then offers the "declined" WhatsApp message.
  const handleDeclineMember = (item: MemberAttentionItem) => {
    const detail = memberDetails[item.id] ?? item;
    const isSpecial = item.registration_type === 'special';
    confirm(
      isSpecial ? 'Decline special day pass?' : 'Decline this request?',
      `${detail.child_name} · ${detail.plan_name ?? 'Pass'}. It will be removed from the review queue.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Decline',
          style: 'destructive',
          onPress: async () => {
            setBusyKey(`member:${item.id}`);
            const { data, error } = await supabase.rpc('discard_membership_registration', {
              p_registration_id: item.id,
            });
            setBusyKey(null);
            if (error) {
              Alert.alert('Could not decline', error.message);
              return;
            }
            if (data && typeof data === 'object' && 'success' in data && !(data as { success: boolean }).success) {
              Alert.alert('Already handled', 'Another admin already reviewed this registration.');
              void loadAll();
              return;
            }
            setMemberItems((prev) => prev.filter((r) => r.id !== item.id));
            onCountsChanged?.();
            const phone = detail.phone || detail.secondary_phone || '';
            if (phone) {
              onOpenMessage({
                phone,
                event: isSpecial ? 'special_day_declined' : 'membership_declined',
                title: `Message ${detail.parent_name}`,
                values: {
                  parent_name: detail.parent_name,
                  child_name: detail.child_name,
                  plan_name: detail.plan_name ?? 'Pass',
                  business_name: 'QureoCity',
                },
                initialMessage: isSpecial
                  ? 'Hi {{parent_name}}, unfortunately we’re unable to confirm {{child_name}}’s spot for {{plan_name}}. Please contact us if you have questions.'
                  : 'Hi {{parent_name}}, unfortunately we’re unable to approve {{child_name}}’s {{plan_name}} request at this time. Please contact us if you have any questions.',
              });
            }
          },
        },
      ],
    );
  };

  const handlePartyStatus = async (
    item: PartyAttentionItem,
    nextStatus: 'confirmed' | 'cancelled' | 'quoted',
    quoteAmount?: number,
  ) => {
    setBusyKey(`party:${item.id}`);
    const { error } = await supabase
      .from('party_bookings')
      .update({ status: nextStatus, ...(quoteAmount === undefined ? {} : { admin_quote: quoteAmount }) })
      .eq('id', item.id);
    setBusyKey(null);
    if (error) {
      Alert.alert('Party update failed', error.message);
      return;
    }

    if (nextStatus === 'quoted') {
      setPartyItems((prev) =>
        prev.map((p) => (p.id === item.id ? { ...p, status: 'quoted', admin_quote: quoteAmount ?? null } : p)),
      );
    } else {
      setPartyItems((prev) => prev.filter((p) => p.id !== item.id));
    }
    onCountsChanged?.();

    const event: MessageTemplateEvent =
      nextStatus === 'confirmed' ? 'party_approved' : nextStatus === 'cancelled' ? 'party_declined' : 'party_quote';
    const amount = quoteAmount ?? item.admin_quote ?? 0;
    if (item.phone) {
      onOpenMessage({
        phone: item.phone,
        event,
        title:
          nextStatus === 'confirmed'
            ? 'Party confirmed'
            : nextStatus === 'cancelled'
              ? 'Party declined'
              : 'Send party quote',
        values: {
          parent_name: item.parent_name,
          child_name: item.child_name,
          plan_name: item.custom_request ? 'Custom Party' : item.plan_name,
          party_datetime: partyDateTime(item.starts_at),
          quote_amount: formatInr(amount),
          business_name: 'QureoCity',
        },
        initialMessage:
          nextStatus === 'confirmed'
            ? 'Hi {{parent_name}}, {{child_name}}’s party booking for {{plan_name}} is confirmed for {{party_datetime}}!'
            : nextStatus === 'cancelled'
              ? 'Hi {{parent_name}}, unfortunately we’re unable to host {{child_name}}’s party on {{party_datetime}}. Reply if you’d like to pick another date.'
              : 'Hi {{parent_name}}, we’ve prepared a quote of {{quote_amount}} for {{child_name}}’s custom party on {{party_datetime}}. Reply here to confirm!',
      });
    }
  };

  const confirmPartyDecline = (item: PartyAttentionItem) => {
    confirm('Decline party request?', `${item.child_name} · ${partyDateTime(item.starts_at)}`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Decline', style: 'destructive', onPress: () => void handlePartyStatus(item, 'cancelled') },
    ]);
  };

  const confirmPartyAccept = (item: PartyAttentionItem) => {
    confirm('Accept party booking?', `${item.child_name} · ${partyDateTime(item.starts_at)}`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Accept Party', onPress: () => void handlePartyStatus(item, 'confirmed') },
    ]);
  };

  const submitQuote = () => {
    if (!quoteModal) return;
    const amount = Number(quoteInput.replace(/[^\d.]/g, ''));
    if (!Number.isFinite(amount) || amount <= 0) {
      Alert.alert('Invalid amount', 'Enter a valid quote amount in INR.');
      return;
    }
    const target = quoteModal;
    setQuoteModal(null);
    setQuoteInput('');
    void handlePartyStatus(target, 'quoted', amount);
  };

  const visible = allCards.length > 0;
  const reveal = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!visible) { reveal.setValue(0); return; }
    const animation = Animated.timing(reveal, { toValue: 1, duration: 360, easing: Easing.out(Easing.cubic), useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [visible, reveal]);
  if (!visible) return null;

  const cardTextPrimary = isDark ? '#FFFFFF' : '#141413';
  const cardTextMuted = isDark ? '#E5E5E5' : palette.textMuted;
  const declineTextColor = isDark ? '#FEE2E2' : palette.crimson;
  const cardColors = {
    leave: { backgroundColor: isDark ? 'rgba(99,102,241,0.28)' : 'rgba(67,56,202,0.10)', tag: isDark ? 'rgba(129,140,248,0.25)' : 'rgba(67,56,202,0.15)', label: isDark ? '#E0E7FF' : '#312E81' },
    member: { backgroundColor: isDark ? 'rgba(168,85,247,0.28)' : 'rgba(98,50,136,0.10)', tag: isDark ? 'rgba(192,132,252,0.25)' : 'rgba(98,50,136,0.15)', label: isDark ? '#F3E8FF' : palette.primary },
    newMembership: { backgroundColor: isDark ? 'rgba(16,185,129,0.24)' : 'rgba(0,112,47,0.10)', tag: palette.emeraldBg, label: isDark ? '#DCFCE7' : palette.emerald },
    party: { backgroundColor: isDark ? 'rgba(245,158,11,0.20)' : 'rgba(117,91,0,0.10)', tag: isDark ? 'rgba(251,191,36,0.22)' : 'rgba(117,91,0,0.15)', label: isDark ? '#FEF3C7' : '#755B00' },
    registration: { backgroundColor: isDark ? 'rgba(20,184,166,0.22)' : 'rgba(13,148,136,0.10)', tag: isDark ? 'rgba(45,212,191,0.24)' : 'rgba(13,148,136,0.16)', label: isDark ? '#CCFBF1' : '#0F766E' },
    check: { backgroundColor: isDark ? 'rgba(239,68,68,0.20)' : 'rgba(186,26,26,0.08)', tag: isDark ? 'rgba(248,113,113,0.24)' : 'rgba(186,26,26,0.14)', label: isDark ? '#FEE2E2' : palette.crimson },
    special: { backgroundColor: isDark ? 'rgba(249,115,22,0.26)' : 'rgba(234,88,12,0.11)', tag: isDark ? 'rgba(251,146,60,0.28)' : 'rgba(234,88,12,0.16)', label: isDark ? '#FFEDD5' : '#C2410C' },
  };
  const ctaBackground = isDark ? '#FFFFFF' : '#141413';
  const ctaForeground = isDark ? '#141413' : '#FFFFFF';
  const pillBg = isDark ? 'rgba(255,255,255,0.16)' : 'rgba(20,20,19,0.08)';
  const dividerColor = isDark ? 'rgba(255,255,255,0.12)' : 'rgba(20,20,19,0.10)';

  const openCardDetails = (card: DeckCard) => {
    if (card.kind === 'registration') { if (!busyKey) setReviewRegistration(card.item); return; }
    if (!busyKey) {
      setPaidDates([]);
      setAttendanceMetricMode('hours');
      attendanceMetricOpacity.setValue(1);
      setDetailCard(card);
    }
  };
  const closeLeaveModal = () => {
    if (busyKey) return;
    if (declineLeave) setDeclineLeave(null);
    else setDetailCard(null);
  };
  let detailTitle = '';
  let detailName = '';
  let detailRows: [string, string | number | null | undefined][] = [];
  const leave = detailCard?.kind === 'leave' ? detailCard.item : null;
  const workingDates = leave ? venueDays(leave.start_date, leave.end_date) : [];
  const pickPaidDates = workingDates.length > 0;
  const allPaidDatesSelected = pickPaidDates && workingDates.every(day => paidDates.includes(day));
  if (leave) {
    detailTitle = 'Leave request';
    detailName = leave.employee_name;
  } else if (detailCard?.kind === 'member') {
    const member = memberDetails[detailCard.item.id] ?? detailCard.item;
    const displayType = detailCard.item.membership_display_type ?? detailCard.item.registration_type;
    detailTitle = displayType === 'renewal' ? 'Membership renewal' : displayType === 'special' ? 'Special pass' : 'New membership';
    detailName = member.child_name;
    detailRows = [
      ['Receipt', member.receipt_number], ['Age', detailCard.item.child_age], ['Parent', member.parent_name],
      ['Phone', member.phone || member.secondary_phone], ['Plan', member.plan_name], ['Previous plan', member.previous_plan_name],
      ['Price', formatInr(member.plan_price ?? (member.plan_name ? planPrices[member.plan_name.toLowerCase()] : undefined))],
      ['Event date', member.special_event_date || member.plan_event_date],
      ['Allergies', member.allergies], ['Medical conditions', member.medical_conditions], ['Special instructions', member.special_instructions],
    ];
  } else if (detailCard?.kind === 'party') {
    const party = detailCard.item;
    detailTitle = party.custom_request ? 'Custom party request' : 'Party request';
    detailName = party.child_name;
    detailRows = [
      ['Parent', party.parent_name], ['Phone', party.phone], ['Plan', party.plan_name],
      ['Starts', partyDateTime(party.starts_at)], ['Ends', partyDateTime(party.ends_at)],
      ['Children', party.kids_count], ['Adults', party.adults_count],
      ['Price', formatInr(party.admin_quote ?? party.plan_price)], ['Family note', party.request_message],
    ];
  } else if (detailCard?.kind === 'check') {
    const finding = detailCard.item;
    detailTitle = 'Daily check · ' + checkTitle(finding);
    detailName = finding.subject_name;
    detailRows = [
      ['Day', shortDateRange(finding.day, finding.day)], ['Finding', checkSummary(finding)],
      ['Day pass', finding.details.day_pass === undefined ? null : finding.details.day_pass == null ? 'Price missing' : formatRevenue(finding.details.day_pass)],
      ['Membership', finding.details.membership === undefined ? null : finding.details.membership == null ? 'Price missing' : formatRevenue(finding.details.membership)],
    ];
  }

  const renderStat = (icon: IconName, value: string | number, label: string) => (
    <View style={styles.statCol}>
      <View style={[styles.statValueRow, icon === 'rupee' && styles.priceValueRow]}>
        <Icon name={icon} size={icon === 'rupee' ? 13 : 16} color={cardTextPrimary} />
        <Text numberOfLines={1} style={[styles.statVal, headline, { color: cardTextPrimary }]}>{value}</Text>
      </View>
      <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.statLabel, body, { color: cardTextMuted }]}>{label}</Text>
    </View>
  );

  const performanceFor = (workedHours: number | undefined, summary: AttendanceSummary | undefined) => {
    const total = summary?.scheduled_hours_this_month;
    const actual = workedHours == null ? undefined : workedHours + Number(summary?.paid_leave_hours_this_month ?? 0);
    if (actual == null || total == null || total <= 0) {
      return { label: 'No data', percent: null as number | null, color: palette.textMuted };
    }
    const ratio = Math.max(0, actual / total);
    return ratio >= 0.8
      ? { label: 'Good', percent: Math.min(100, Math.round(ratio * 100)), color: palette.emerald }
      : ratio >= 0.6
        ? { label: 'Fair', percent: Math.min(100, Math.round(ratio * 100)), color: palette.accentYellow }
        : { label: 'Poor', percent: Math.min(100, Math.round(ratio * 100)), color: palette.crimson };
  };
  const toggleAttendanceMetric = () => {
    Animated.timing(attendanceMetricOpacity, { toValue: 0, duration: 100, useNativeDriver: true }).start(({ finished }) => {
      if (!finished) return;
      setAttendanceMetricMode(mode => mode === 'hours' ? 'days' : 'hours');
      attendanceMetricOpacity.setValue(0);
      Animated.timing(attendanceMetricOpacity, { toValue: 1, duration: 150, useNativeDriver: true }).start();
    });
  };

  const renderDeckCard = (card: DeckCard) => {
    const displayType = card.kind === 'member' ? card.item.membership_display_type ?? card.item.registration_type : null;
    const cardColor = displayType === 'new' ? cardColors.newMembership : displayType === 'special' ? cardColors.special : cardColors[card.kind];
    const surface = {
      backgroundColor: cardColor.backgroundColor,
      borderColor: isDark ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.75)',
      shadowOpacity: isDark ? 0.35 : 0.06,
    };
    const openDetails = () => openCardDetails(card);
    const detailsTarget = (
      <Pressable accessibilityRole="button" accessibilityLabel={card.kind === 'check' ? 'View daily check details' : card.kind === 'registration' ? 'Review staff registration' : `View ${card.kind === 'member' ? 'membership' : card.kind} request details`}
        onPress={openDetails} style={StyleSheet.absoluteFill} />
    );
    if (card.kind === 'leave') {
      const item = card.item;
      const busy = busyKey === card.id;
      const days = venueDays(item.start_date, item.end_date).length;
      return (
        <View style={[styles.deckCard, surface]}>
          {detailsTarget}
          <View pointerEvents="none" style={styles.cardTopRow}>
            <View style={[styles.tagPill, { backgroundColor: cardColor.tag }]}>
              <Text style={[styles.tagText, body, { color: cardColor.label }]}>Leave Request</Text>
            </View>
            <Text style={[styles.timeText, body, { color: cardTextMuted }]}>
              Submitted {timeAgoLabel(item.created_at)}
            </Text>
          </View>

          <View pointerEvents="box-none" style={styles.identityRow}>
            <View pointerEvents="none" style={styles.identityCopy}>
              <View style={styles.identityDetails}>
                <View style={styles.childNameRow}>
                  <Text numberOfLines={1} style={[styles.heroName, styles.childName, headline, { color: cardTextPrimary }]}>{item.employee_name}</Text>
                </View>
                <Text numberOfLines={1} style={[styles.detailLine, body, { color: cardTextPrimary }]}>
                  {shortDateRange(item.start_date, item.end_date)} ({days} {days === 1 ? 'day' : 'days'})
                </Text>
              </View>
              <View style={styles.identityMetaRow}>
                <Text numberOfLines={1} style={[styles.identityMetaText, body, { color: cardTextMuted }]}>{item.reason?.trim() || 'No reason'}</Text>
              </View>
            </View>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              hitSlop={6}
              onPress={() => setDeclineLeave(item)}
              style={[styles.declinePill, { backgroundColor: palette.crimsonBg }]}
            >
              <Text style={[styles.declineText, body, { color: declineTextColor }]}>Decline</Text>
            </Pressable>
          </View>

          <View pointerEvents="none" style={[styles.statsRow, styles.requestStatsRow, { borderTopColor: dividerColor }]}>
            {renderStat('check', item.paid_days_this_month ?? '—', 'Paid leaves')}
            {renderStat('leaveCalendar', item.unpaid_days_this_month ?? '—', 'Unpaid leaves')}
            {renderStat('workClock', item.worked_hours_this_month == null ? '—' : `${item.worked_hours_this_month}h`, 'Work hours')}
          </View>

          <LeaveApprovalSlider key={item.id} busy={busy} background={ctaBackground}
            foreground={ctaForeground} fontsLoaded={fontsLoaded}
            onApprove={() => void submitLeaveDecision(item, 'approved', venueDays(item.start_date, item.end_date))} />
        </View>
      );
    }

    if (card.kind === 'member') {
      const raw = card.item;
      const detail = memberDetails[raw.id] ?? raw;
      const busy = busyKey === card.id;
      const typeLabel =
        displayType === 'renewal'
          ? 'Renewal'
          : displayType === 'special'
            ? 'Special Pass'
            : 'New Membership';
      const shortType =
        displayType === 'renewal' ? 'Renewal' : displayType === 'special' ? 'Special' : 'New';
      const phone = detail.phone || detail.secondary_phone || '';
      const price = raw.plan_price ?? (raw.plan_name ? planPrices[raw.plan_name.toLowerCase()] : undefined);
      return (
        <View style={[styles.deckCard, surface]}>
          <Pressable accessible={false} onPress={openDetails} style={StyleSheet.absoluteFill} />
          <Pressable accessible={false} onPress={openDetails} style={styles.cardTopRow}>
            <View style={[styles.tagPill, { backgroundColor: cardColor.tag }]}>
              <Text style={[styles.tagText, body, { color: cardColor.label }]}>{typeLabel}</Text>
            </View>
            <Text style={[styles.timeText, body, { color: cardTextMuted }]}>
              Submitted {timeAgoLabel(raw.submitted_at)}
            </Text>
          </Pressable>

          <View pointerEvents="box-none" style={styles.identityRow}>
            <View pointerEvents="box-none" style={styles.identityCopy}>
              <Pressable accessibilityRole="button" accessibilityHint="Opens membership request details"
                onPress={openDetails} style={styles.identityDetails}>
                <View style={styles.childNameRow}>
                  <Text numberOfLines={1} style={[styles.heroName, styles.childName, headline, { color: cardTextPrimary }]}>{raw.child_name}</Text>
                  {raw.child_age != null ? (
                    <Text style={[styles.childAge, body, { color: cardTextMuted }]}>{`Age ${raw.child_age}`}</Text>
                  ) : null}
                </View>
                <Text numberOfLines={1} style={[styles.detailLine, body, { color: cardTextPrimary }]}>
                  Parent: {detail.parent_name}
                </Text>
              </Pressable>
              <View pointerEvents="box-none" style={styles.identityMetaRow}>
                {phone ? (
                  <Pressable
                    accessibilityRole="link"
                    accessibilityLabel={`Call ${detail.parent_name}`}
                    onPress={() => void callPhone(phone)}
                    style={styles.identityPhoneLink}
                  >
                    <Icon name="phone" size={12} color={cardTextMuted} />
                    <Text numberOfLines={1} style={[styles.identityMetaText, styles.phoneText, body, { color: cardTextMuted }]}>
                      {phone}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              accessibilityLabel={displayType === 'special' ? 'Decline special day pass' : 'Decline request'}
              onPress={() => handleDeclineMember(raw)}
              style={[styles.declinePill, { backgroundColor: palette.crimsonBg }]}
            >
              <Text style={[styles.declineText, body, { color: isDark ? '#FEE2E2' : palette.crimson }]}>Decline</Text>
            </Pressable>
          </View>

          <Pressable accessible={false} onPress={openDetails} style={[styles.statsRow, styles.requestStatsRow, { borderTopColor: dividerColor }]}>
            {renderStat('planCard', raw.plan_name ?? 'Pass', 'Plan')}
            {renderStat('rupee', formatInr(price).replace('₹', ''), 'Price')}
            {renderStat(displayType === 'renewal' ? 'renewal' : 'check', shortType, 'Type')}
          </Pressable>

          <LeaveApprovalSlider key={raw.id} busy={busy} background={ctaBackground} foreground={ctaForeground} fontsLoaded={fontsLoaded}
            label={displayType === 'special' ? 'Slide to confirm pass' : 'Slide to activate pass'} busyLabel="Activating…"
            actionLabel={displayType === 'special' ? 'Confirm special pass' : 'Activate pass'} hint="Slide right to activate this pass"
            onApprove={() => handleActivateMember(raw)} />
        </View>
      );
    }

    if (card.kind === 'party') {
      const item = card.item;
      const busy = busyKey === card.id;
      const isCustom = item.custom_request;
      const needsQuote = isCustom && item.status === 'pending';
      const waitingForCustomer = item.status === 'quoted';
      return (
        <View style={[styles.deckCard, surface]}>
          {detailsTarget}
          <View pointerEvents="none" style={styles.cardTopRow}>
            <View style={[styles.tagPill, { backgroundColor: cardColor.tag }]}>
              <Text style={[styles.tagText, body, { color: cardColor.label }]}>
                {waitingForCustomer ? 'Quoted · Awaiting reply' : isCustom ? 'Custom Party' : 'Party Request'}
              </Text>
            </View>
            <Text style={[styles.timeText, body, { color: cardTextMuted }]}>
              {waitingForCustomer && item.reviewed_at ? `Quoted ${timeAgoLabel(item.reviewed_at)}`
                : item.created_at ? `Submitted ${timeAgoLabel(item.created_at)}` : partyDateTime(item.starts_at)}
            </Text>
          </View>

          <View pointerEvents="box-none" style={styles.identityRow}>
            <View pointerEvents="box-none" style={styles.identityCopy}>
              <View pointerEvents="none" style={styles.identityDetails}>
                <View style={styles.childNameRow}>
                  <Text numberOfLines={1} style={[styles.heroName, styles.childName, headline, { color: cardTextPrimary }]}>{item.child_name}</Text>
                </View>
                <Text numberOfLines={1} style={[styles.detailLine, body, { color: cardTextPrimary }]}>
                  {partyDateTime(item.starts_at)}
                </Text>
              </View>
              <View pointerEvents="box-none" style={styles.identityMetaRow}>
                {item.phone ? (
                  <Pressable
                    accessibilityRole="link"
                    accessibilityLabel={`Call ${item.parent_name}`}
                    onPress={() => void callPhone(item.phone)}
                    style={styles.identityPhoneLink}
                  >
                    <Icon name="phone" size={12} color={cardTextMuted} />
                    <Text numberOfLines={1} style={[styles.identityMetaText, styles.phoneText, body, { color: cardTextMuted }]}>
                      {item.parent_name} · {item.phone}
                    </Text>
                  </Pressable>
                ) : <Text numberOfLines={1} style={[styles.identityMetaText, body, { color: cardTextMuted }]}>{item.parent_name}</Text>}
              </View>
            </View>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              hitSlop={6}
              onPress={() => confirmPartyDecline(item)}
              style={[styles.declinePill, { backgroundColor: palette.crimsonBg }]}
            >
              <Text style={[styles.declineText, body, { color: isDark ? '#FEE2E2' : palette.crimson }]}>Decline</Text>
            </Pressable>
          </View>

          <Pressable accessible={false} onPress={openDetails} style={[styles.statsRow, styles.requestStatsRow, { borderTopColor: dividerColor }]}>
            {renderStat('party', isCustom ? 'Custom' : item.plan_name, 'Plan')}
            {renderStat('rupee', isCustom
              ? (item.admin_quote != null ? formatInr(item.admin_quote).replace('₹', '') : 'Quote')
              : formatInr(item.plan_price).replace('₹', ''), isCustom ? 'Quote' : 'Price')}
            {renderStat('customers', String(item.kids_count + item.adults_count), 'Guests')}
          </Pressable>

          <LeaveApprovalSlider key={item.id} busy={busy} background={ctaBackground} foreground={ctaForeground} fontsLoaded={fontsLoaded}
            label={needsQuote ? 'Slide to raise a quote' : waitingForCustomer ? 'Slide when customer accepts' : 'Slide to accept party'} busyLabel="Saving…"
            actionLabel={needsQuote ? 'Raise quote' : waitingForCustomer ? 'Customer accepted' : 'Accept party'}
            hint={needsQuote ? 'Slide right to enter a quote' : waitingForCustomer ? 'Slide right once the family accepts the quote. This confirms the party.' : 'Slide right to confirm this party booking'}
            onApprove={() => {
              if (needsQuote) {
                setQuoteInput(item.admin_quote != null ? String(item.admin_quote) : '');
                setQuoteModal(item);
              } else {
                void handlePartyStatus(item, 'confirmed');
              }
            }} />
        </View>
      );
    }

    if (card.kind === 'registration') {
      const item = card.item;
      const documents = Object.values(item.documents ?? {}).filter(Boolean).length;
      return (
        <View style={[styles.deckCard, surface]}>
          {detailsTarget}
          <View pointerEvents="none" style={styles.cardTopRow}>
            <View style={[styles.tagPill, { backgroundColor: cardColor.tag }]}>
              <Text style={[styles.tagText, body, { color: cardColor.label }]}>Staff Registration</Text>
            </View>
            <Text style={[styles.timeText, body, { color: cardTextMuted }]}>Submitted {timeAgoLabel(item.submitted_at)}</Text>
          </View>
          <View pointerEvents="none" style={styles.identityRow}>
            <View style={styles.identityCopy}>
              <View style={styles.identityDetails}>
                <View style={styles.childNameRow}>
                  <Text numberOfLines={1} style={[styles.heroName, styles.childName, headline, { color: cardTextPrimary }]}>{item.profile?.name || 'Staff member'}</Text>
                </View>
                <Text numberOfLines={1} style={[styles.detailLine, body, { color: cardTextPrimary }]}>
                  {documents} document{documents === 1 ? '' : 's'} · Agreement {item.agreement_version}
                </Text>
              </View>
              <View style={styles.identityMetaRow}>
                <Text numberOfLines={1} style={[styles.identityMetaText, body, { color: cardTextMuted }]}>Check the documents, sign, then approve or ask for changes</Text>
              </View>
            </View>
          </View>
          <LeaveApprovalSlider key={item.employee_id + ':' + item.revision} busy={false} background={ctaBackground} foreground={ctaForeground} fontsLoaded={fontsLoaded}
            label="Slide to review" busyLabel="Opening…" actionLabel="Review registration" hint="Slide right to open the registration"
            onApprove={() => setReviewRegistration(item)} />
        </View>
      );
    }

    if (card.kind === 'check') {
      const item = card.item;
      const busy = busyKey === card.id;
      const isRevenue = item.kind === 'revenue';
      const rows = item.details.punches ?? item.details.visits;
      const choices: { value: 'day_pass' | 'membership' | 'both'; label: string }[] = [
        { value: 'day_pass', label: 'Day pass' }, { value: 'membership', label: 'Membership' }, { value: 'both', label: 'Both' },
      ];
      return (
        <View style={[styles.deckCard, surface]}>
          {detailsTarget}
          <View pointerEvents="none" style={styles.cardTopRow}>
            <View style={[styles.tagPill, { backgroundColor: cardColor.tag }]}>
              <Text style={[styles.tagText, body, { color: cardColor.label }]}>Daily Check · {checkTitle(item)}</Text>
            </View>
            <Text style={[styles.timeText, body, { color: cardTextMuted }]}>
              {item.day === shiftRevenueDay(new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }), -1) ? 'Yesterday' : 'Today'}
            </Text>
          </View>

          <View pointerEvents="box-none" style={styles.identityRow}>
            <View pointerEvents="none" style={styles.identityCopy}>
              <View style={styles.identityDetails}>
                <View style={styles.childNameRow}>
                  <Text numberOfLines={1} style={[styles.heroName, styles.childName, headline, { color: cardTextPrimary }]}>{item.subject_name}</Text>
                </View>
                <Text numberOfLines={2} style={[styles.detailLine, body, { color: cardTextPrimary }]}>{checkSummary(item)}</Text>
              </View>
              {rows?.length ? <View style={styles.identityMetaRow}>
                <Text numberOfLines={1} style={[styles.identityMetaText, body, { color: cardTextMuted }]}>{timeLines(rows).split('\n').join(' · ')}</Text>
              </View> : null}
            </View>
            {!isRevenue ? <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Mark ${item.subject_name}'s finding as checked`}
              disabled={busy}
              hitSlop={6}
              onPress={() => markFindingChecked(item)}
              style={[styles.declinePill, { backgroundColor: pillBg }]}
            >
              <Text style={[styles.declineText, body, { color: cardTextPrimary }]}>Looks fine</Text>
            </Pressable> : null}
          </View>

          {isRevenue ? <View style={[styles.statsRow, { borderTopColor: dividerColor, flexWrap: 'wrap' }]}>
            {choices.map(choice => (
              <Pressable key={choice.value} accessibilityRole="button" accessibilityLabel={`Count ${choice.label.toLowerCase()} as revenue`}
                disabled={busy} onPress={() => void reviewRevenueFinding(item, choice.value)}
                style={[styles.declinePill, { flex: 1, backgroundColor: choice.value === 'both' ? ctaBackground : pillBg, opacity: busy ? 0.5 : 1 }]}>
                <Text numberOfLines={1} style={[styles.declineText, body, { color: choice.value === 'both' ? ctaForeground : cardTextPrimary }]}>{choice.label}</Text>
              </Pressable>
            ))}
          </View> : null}
        </View>
      );
    }
    return null;
  };

  return (
    <Animated.View style={[styles.section, { opacity: reveal, transform: [{ translateY: reveal.interpolate({ inputRange: [0, 1], outputRange: [9, 0] }) }] }]}>
      {reviewRegistration ? <RegistrationReview row={reviewRegistration} onClose={() => {
        setReviewRegistration(null);
        void loadAll();
        onCountsChanged?.();
      }} /> : null}
      {/* Deck Body */}
      {!activeCard ? (
        <View style={styles.emptyCard}>
          <View style={[styles.emptyIcon, { backgroundColor: palette.emeraldBg }]}>
            <Icon name="check" size={22} color={palette.emerald} strokeWidth={2.3} />
          </View>
          <Text style={[styles.emptyTitle, headline, { color: palette.text }]}>{queueUnavailable ? 'Couldn’t load all requests' : 'All caught up'}</Text>
          <Text style={[styles.emptySubtitle, body, { color: palette.textMuted }]}>
            {queueUnavailable ? 'Try refreshing the overview.' : 'Every pending item in this queue has been reviewed.'}
          </Text>
        </View>
      ) : (
        <>
          <View style={styles.deckSwipeArea}>
            <View
              {...deckPanResponder.panHandlers}
              onLayout={event => setDeckWidth(event.nativeEvent.layout.width)}
              style={styles.deckViewport}
            >
              <Animated.View key={deckPageKey} style={{ left: deckSlide }}>
                {[previousDeckIndex, safeIndex, nextDeckIndex].map((cardIndex, slot) => {
                  const card = allCards[cardIndex];
                  const current = slot === 1;
                  if (!card || (!current && !deckWidth)) return null;
                  return (
                    <View
                      key={card.id}
                      pointerEvents={current ? 'auto' : 'none'}
                      accessibilityElementsHidden={!current}
                      importantForAccessibility={current ? 'auto' : 'no-hide-descendants'}
                      style={current ? undefined : [
                        styles.deckNeighbor,
                        slot === 0 ? { right: deckPageWidth } : { left: deckPageWidth },
                      ]}
                    >
                      {renderDeckCard(card)}
                    </View>
                  );
                })}
              </Animated.View>
            </View>
          {/* Deck Controls */}
          {allCards.length > 1 ? (
            <View style={styles.deckControls}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Previous card"
                disabled={safeIndex === 0}
                onPress={() => navigateDeck(safeIndex - 1, 1)}
                style={[styles.navArrow, safeIndex === 0 && styles.disabled]}
              >
                <Icon name="chevronLeft" size={14} color={palette.text} />
              </Pressable>

              <FadeSwap swapKey={safeIndex}>
                <Text accessibilityLiveRegion="polite" style={[styles.deckCount, { color: palette.textMuted }]}>
                  {safeIndex + 1} of {allCards.length}
                </Text>
              </FadeSwap>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Next card"
                disabled={safeIndex >= allCards.length - 1}
                onPress={() => navigateDeck(safeIndex + 1, -1)}
                style={[
                  styles.navArrow,
                  safeIndex >= allCards.length - 1 && styles.disabled,
                ]}
              >
                <Icon name="chevronRight" size={14} color={palette.text} />
              </Pressable>
            </View>
          ) : null}
          </View>
        </>
      )}

      {detailCard || declineLeave ? (
        <Modal visible transparent animationType="fade" onRequestClose={closeLeaveModal}>
          <View style={styles.glassOverlay}>
            <Pressable accessible={false} onPress={closeLeaveModal} style={StyleSheet.absoluteFill} />
            {declineLeave ? (
              <View style={[styles.modalCard, styles.detailModalCard, { backgroundColor: palette.surface, borderColor: palette.outline }]}>
                <Text accessibilityRole="header" style={[styles.modalTitle, headline, { color: palette.text }]}>Decline leave?</Text>
                <Text style={[styles.modalSub, body, { color: palette.textMuted }]}>
                  {declineLeave.employee_name} · {shortDateRange(declineLeave.start_date, declineLeave.end_date)}
                </Text>
                <View style={styles.modalActions}>
                  <Pressable accessibilityRole="button" disabled={Boolean(busyKey)} onPress={closeLeaveModal}
                    style={[styles.modalCancel, { borderColor: palette.outline }]}>
                    <Text style={[styles.modalCancelText, body, { color: palette.text }]}>Cancel</Text>
                  </Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel="Decline leave request" disabled={Boolean(busyKey)}
                    onPress={() => void submitLeaveDecision(declineLeave, 'rejected')}
                    style={[styles.modalBtn, { flex: 1, backgroundColor: palette.crimsonBg }]}>
                    {busyKey ? <ActivityIndicator color={declineTextColor} /> :
                      <Text style={[styles.modalBtnText, body, { color: declineTextColor }]}>Decline</Text>}
                  </Pressable>
                </View>
              </View>
            ) : detailCard ? (
              <View style={[styles.modalCard, styles.detailModalCard, styles.paidDateModal, {
                backgroundColor: isDark ? '#222230' : '#FAF8F1',
                borderColor: isDark ? 'rgba(255,255,255,0.24)' : 'rgba(255,255,255,0.9)',
              }]}>
                <View style={styles.modalHeaderRow}>
                  <View style={styles.modalHeaderCopy}>
                    <Text style={[styles.modalEyebrow, body, { color: palette.primary }]}>{detailTitle}</Text>
                    <Text accessibilityRole="header" style={[styles.modalTitle, headline, { color: palette.text }]}>{detailName}</Text>
                  </View>
                  <Pressable accessibilityRole="button" accessibilityLabel="Close details" onPress={closeLeaveModal}
                    style={styles.modalClose}>
                    <Icon name="close" size={18} color={palette.text} />
                  </Pressable>
                </View>
                <ScrollView style={styles.paidDateList}>
                  {leave ? (
                    <View style={styles.requestSummary}>
                      <View style={styles.requestDateRow}>
                        <Text style={[styles.requestSummaryLabel, body, { color: palette.textMuted }]}>REQUESTED DATES</Text>
                        <Text style={[styles.requestSummaryValue, headline, { color: palette.text }]}>{shortDateRange(leave.start_date, leave.end_date)} <Text style={[body, { color: palette.textMuted }]}>({workingDates.length} {workingDates.length === 1 ? 'day' : 'days'})</Text></Text>
                      </View>
                      <Text style={[styles.detailLine, body, { color: palette.textMuted }]}>{leave.reason?.trim() || 'No reason'}</Text>
                    </View>
                  ) : (
                    <View style={styles.detailGrid}>
                      {detailRows.map(([label, value]) => value == null || value === '' ? null : (
                        <View key={label} style={[styles.detailCell, { borderColor: palette.outline }]}>
                          <Text style={[styles.detailCellLabel, body, { color: palette.textMuted }]}>{label}</Text>
                          <Text style={[styles.detailCellValue, body, { color: palette.text }]}>{value}</Text>
                        </View>
                      ))}
                    </View>
                  )}
                  {detailCard?.kind === 'check' ? <CheckRecordsEditor item={detailCard.item} palette={palette} font={body}
                    onChanged={() => { void loadAll(); onCountsChanged?.(); }}
                    onDecide={decision => void reviewRevenueFinding(detailCard.item, decision)}
                    onLooksFine={() => markFindingChecked(detailCard.item)}
                    onOpenCustomer={onOpenCustomer ? child => { setDetailCard(null); onOpenCustomer(child); } : undefined} /> : null}
                  {pickPaidDates ? (
                    <View style={styles.leaveDayPicker}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={allPaidDatesSelected ? 'Clear all selected dates' : 'Select all requested dates'}
                        accessibilityState={{ disabled: Boolean(busyKey) }}
                        disabled={Boolean(busyKey)}
                        onPress={() => setPaidDates(allPaidDatesSelected ? [] : workingDates)}
                        style={styles.leaveDaySelectAll}
                      >
                        <Text style={[styles.leaveDaySelectAllLabel, body, { color: palette.primary }]}>
                          {allPaidDatesSelected ? 'Clear all' : 'Select all'}
                        </Text>
                      </Pressable>
                      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.leaveDayList}>
                        {workingDates.map(day => {
                          const checked = paidDates.includes(day);
                          const date = new Date(`${day}T12:00:00Z`);
                          const dayNumber = new Intl.DateTimeFormat('en-IN', { day: 'numeric', timeZone: 'UTC' }).format(date);
                          const monthLabel = new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'UTC' }).format(date).slice(0, 3).toLowerCase();
                          const dayLabel = new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(date);
                          return (
                            <Pressable key={day} accessibilityRole="checkbox" accessibilityLabel={dayLabel} accessibilityState={{ checked, disabled: Boolean(busyKey) }}
                              disabled={Boolean(busyKey)}
                              onPress={() => setPaidDates(dates => dates.includes(day) ? dates.filter(dateKey => dateKey !== day) : [...dates, day])}
                              style={styles.leaveDayItem}>
                              <View style={[styles.leaveDayChip, { backgroundColor: checked ? palette.primary : isDark ? 'rgba(255,255,255,0.08)' : palette.surfaceLow, borderColor: checked ? palette.primary : palette.outline }]}>
                                <Text style={[styles.leaveDayNumber, headline, { color: checked ? palette.onPrimary : palette.textMuted }]}>{dayNumber}</Text>
                              </View>
                              <Text style={[styles.leaveDayMonth, body, { color: palette.textMuted }]}>{monthLabel}</Text>
                            </Pressable>
                          );
                        })}
                      </ScrollView>
                    </View>
                  ) : null}
                  {leave ? <>
                    {workDetailsError ? <Text style={[styles.modalSub, body, { color: palette.crimson }]}>Couldn’t load punch totals.</Text> : null}
                    {(() => {
                      const currentStart = currentMonth();
                      const previousStart = new Date(Date.parse(currentStart + 'T00:00:00Z') - 86_400_000).toISOString().slice(0, 7) + '-01';
                      return <>
                        <ScrollView
                          key={`${leave.id}-month-stats`}
                          style={styles.monthPager}
                          contentContainerStyle={{ gap: monthPageGap }}
                          horizontal
                          snapToInterval={monthSnapInterval}
                          decelerationRate="fast"
                          nestedScrollEnabled
                          directionalLockEnabled
                          showsHorizontalScrollIndicator={false}
                          contentOffset={{ x: monthSnapInterval, y: 0 }}
                        >
                          {([
                            { label: 'Previous Month', monthStart: previousStart, summary: leave.attendance_previous_month, index: 1, paid: leave.paid_days_previous_month },
                            { label: 'This Month', monthStart: currentStart, summary: leave.attendance_this_month, index: 0, paid: leave.paid_days_this_month },
                          ] as const).map(({ label, monthStart, summary, index, paid }) => {
                            const actualHours = detailWork?.hours[index];
                            const scheduledHours = summary?.scheduled_hours_this_month;
                            const workedDays = detailWork?.days[index] ?? summary?.actual_working_days;
                            const workingDays = summary?.working_days_this_month;
                            const monthDate = new Date(`${monthStart}T12:00:00Z`);
                            const monthName = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(monthDate);
                            const hoursValue = `${actualHours == null ? '—' : Number(actualHours.toFixed(1))} / ${scheduledHours == null ? '—' : Number(scheduledHours.toFixed(1))}h`;
                            const daysValue = `${workedDays ?? '—'} / ${workingDays ?? '—'}`;
                            const performance = performanceFor(actualHours, summary);
                            return (
                              <View key={label} style={[styles.monthSection, { width: monthPagerWidth }]}>
                                <View style={styles.monthHeader}>
                                  <View style={styles.monthHeadingCopy}>
                                    <Text style={[styles.monthTitle, headline, { color: palette.text }]}>{label}</Text>
                                    <Text style={[styles.monthSubtitle, body, { color: palette.textMuted }]}>{monthName}</Text>
                                  </View>
                                  <View style={styles.performanceBlock}>
                                    <Text style={[styles.monthMetricLabel, body, { color: palette.textMuted }]}>Performance</Text>
                                    <View style={styles.performanceStatusRow}>
                                      <Text style={[styles.performanceStatus, headline, { color: performance.color }]}>{performance.label}</Text>
                                      <Text style={[styles.performanceScore, headline, { color: performance.color }]}>{performance.percent == null ? '—' : `${performance.percent}%`}</Text>
                                    </View>
                                  </View>
                                </View>
                                <View style={[styles.monthStatsSection, { borderColor: palette.outline }]}>
                                  <View style={styles.attendanceCounts}>
                                    <View style={styles.attendanceCount}>
                                      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82} style={[styles.attendanceColumnLabel, body, styles.attendanceLeft, { color: palette.textMuted }]}>Paid leaves</Text>
                                      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82} style={[styles.attendanceColumnValue, headline, styles.attendanceLeft, { color: '#38BDF8' }]}>{paid ?? '—'}</Text>
                                    </View>
                                    <View style={styles.attendanceCount}>
                                      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82} style={[styles.attendanceColumnLabel, body, { color: palette.textMuted }]}>Unpaid leaves</Text>
                                      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82} style={[styles.attendanceColumnValue, headline, { color: palette.crimson }]}>{index === 0 ? leave.unpaid_days_this_month ?? '—' : leave.unpaid_days_previous_month ?? '—'}</Text>
                                    </View>
                                    <Pressable accessibilityRole="button"
                                      accessibilityLabel={`Show work ${attendanceMetricMode === 'hours' ? 'days' : 'hours'}`}
                                      accessibilityHint="Switch between work hours and work days"
                                      onPress={toggleAttendanceMetric}
                                      style={styles.attendanceCount}>
                                      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82} style={[styles.attendanceColumnLabel, body, styles.attendanceRight, { color: palette.textMuted }]}>{attendanceMetricMode === 'hours' ? 'Work hours' : 'Work days'}</Text>
                                      <Animated.Text style={[styles.attendanceColumnValue, headline, styles.attendanceRight, { color: palette.text, opacity: attendanceMetricOpacity }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82}>
                                        {attendanceMetricMode === 'hours' ? hoursValue : daysValue}
                                      </Animated.Text>
                                    </Pressable>
                                  </View>
                                </View>
                              </View>
                            );
                          })}
                        </ScrollView>
                      </>;
                    })()}
                  </> : null}
                </ScrollView>
                {pickPaidDates && detailCard.kind === 'leave' ? <View style={styles.modalActions}>
                  <Pressable accessibilityRole="button" disabled={Boolean(busyKey)}
                    accessibilityLabel={paidDates.length === 0 ? 'Decline request' : paidDates.length < workingDates.length ? `Approve ${paidDates.length} of ${workingDates.length} days` : `Approve ${paidDates.length} days`}
                    onPress={() => {
                      if (paidDates.length) void submitLeaveDecision(detailCard.item, 'approved', paidDates);
                      else setDeclineLeave(detailCard.item);
                    }}
                    style={[styles.modalBtn, { flex: 1, backgroundColor: paidDates.length > 0 ? palette.accentYellow : palette.crimsonBg }]}>
                    {busyKey ? <ActivityIndicator color={paidDates.length > 0 ? palette.onAccentYellow : isDark ? '#FEE2E2' : palette.crimson} /> :
                      <Text style={[styles.modalBtnText, { color: paidDates.length > 0 ? palette.onAccentYellow : isDark ? '#FEE2E2' : palette.crimson }]}>
                        {paidDates.length === 0 ? 'Decline request' : paidDates.length < workingDates.length ? `Approve ${paidDates.length} of ${workingDates.length} days` : `Approve ${paidDates.length} days`}
                      </Text>}
                  </Pressable>
                </View> : null}
              </View>
            ) : null}
          </View>
        </Modal>
      ) : null}

      {/* Raise Quote Modal */}
      <Modal visible={Boolean(quoteModal)} transparent animationType="fade" onRequestClose={() => setQuoteModal(null)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalCard, { backgroundColor: palette.surface, borderColor: palette.outline }]}>
            <Text style={[styles.modalEyebrow, { color: palette.primary }]}>RAISE QUOTE</Text>
            <Text style={[styles.modalTitle, { color: palette.text }]}>{quoteModal?.child_name}</Text>
            <Text style={[styles.modalSub, { color: palette.textMuted }]}>
              Enter the quoted amount (INR). Saving will prepare the WhatsApp quote draft.
            </Text>
            <TextInput
              value={quoteInput}
              onChangeText={setQuoteInput}
              keyboardType="number-pad"
              placeholder="e.g. 8500"
              placeholderTextColor={palette.textMuted}
              style={[styles.quoteInput, { color: palette.text, borderColor: palette.outline, backgroundColor: palette.surfaceLow }]}
            />
            <View style={styles.modalActions}>
              <Pressable
                accessibilityRole="button"
                onPress={() => setQuoteModal(null)}
                style={[styles.modalCancel, { borderColor: palette.outline }]}
              >
                <Text style={[styles.modalCancelText, { color: palette.text }]}>Cancel</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={submitQuote}
                style={[styles.modalBtn, { flex: 1, backgroundColor: palette.accentYellow }]}
              >
                <Text style={[styles.modalBtnText, { color: palette.onAccentYellow }]}>Save Quote</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </Animated.View>
  );
}

const slideThumbSize = 40;
const slideInset = 6;

function LeaveApprovalSlider({ busy, background, foreground, fontsLoaded, onApprove,
  label = 'Slide to approve leave', busyLabel = 'Approving…', actionLabel = 'Approve Leave',
  hint = 'Slide right to approve all requested working days as paid leave' }: {
  busy: boolean;
  background: string;
  foreground: string;
  fontsLoaded: boolean;
  onApprove: () => void;
  label?: string;
  busyLabel?: string;
  actionLabel?: string;
  hint?: string;
}) {
  const [width, setWidth] = useState(0);
  const position = useRef(new Animated.Value(0)).current;
  const finishing = useRef(false);
  const travel = Math.max(0, width - slideThumbSize - slideInset * 2);

  useEffect(() => () => position.stopAnimation(), [position]);

  const reset = () => Animated.spring(position, {
    toValue: 0, damping: 24, stiffness: 280, useNativeDriver: true,
  }).start();

  const gesture = PanResponder.create({
    onMoveShouldSetPanResponder: (_, { dx, dy }) =>
      !busy && !finishing.current && travel > 0 && dx > 5 && dx > Math.abs(dy),
    onMoveShouldSetPanResponderCapture: (_, { dx, dy }) =>
      !busy && !finishing.current && travel > 0 && dx > 5 && dx > Math.abs(dy),
    onPanResponderGrant: () => position.stopAnimation(),
    onPanResponderMove: (_, { dx }) => position.setValue(Math.max(0, Math.min(dx, travel))),
    onPanResponderTerminationRequest: () => false,
    onPanResponderTerminate: reset,
    onPanResponderRelease: (_, { dx }) => {
      if (busy || dx < travel * 0.85) {
        reset();
        return;
      }
      finishing.current = true;
      Animated.timing(position, {
        toValue: travel, duration: 150, easing: Easing.out(Easing.cubic), useNativeDriver: true,
      }).start(({ finished }) => {
        finishing.current = false;
        if (finished) {
          onApprove();
          reset();
        }
      });
    },
  });

  return (
    <View {...gesture.panHandlers} accessible accessibilityRole="button" accessibilityLabel={actionLabel}
      accessibilityHint={hint}
      accessibilityState={{ disabled: busy, busy }}
      accessibilityActions={busy ? [] : [{ name: 'activate', label: actionLabel }]}
      onAccessibilityAction={({ nativeEvent }) => {
        if (nativeEvent.actionName === 'activate' && !busy && !finishing.current) onApprove();
      }}
      onLayout={event => setWidth(event.nativeEvent.layout.width)}
      style={[styles.slideTrack, { backgroundColor: background }, busy && styles.disabled]}>
      <Animated.Text pointerEvents="none" style={[
        styles.slideLabel, fontsLoaded && styles.instrument, { color: foreground },
        { opacity: position.interpolate({ inputRange: [0, Math.max(1, travel)], outputRange: [1, 0] }) },
      ]}>{busy ? busyLabel : label}</Animated.Text>
      <Animated.View pointerEvents="none" style={[styles.ctaCircle, styles.slideThumb, {
        backgroundColor: foreground, transform: [{ translateX: position }],
      }]}>
        {busy ? <ActivityIndicator size="small" color={background} /> : <Text style={[styles.ctaArrow, { color: background }]}>→</Text>}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 16 },
  deckSwipeArea: { gap: 12 },
  deckViewport: { overflow: 'hidden' },
  deckNeighbor: { position: 'absolute', top: 0, width: '100%' },
  lexend: { fontFamily: 'LexendBold', fontWeight: 'normal' },
  instrument: { fontFamily: 'InstrumentMedium' },
  emptyCard: { paddingVertical: 16, alignItems: 'center', gap: 8 },
  emptyIcon: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', marginBottom: 2 },
  emptyTitle: { fontSize: 17, fontWeight: '800' },
  emptySubtitle: { fontSize: 13, textAlign: 'center', lineHeight: 18 },
  deckCard: {
    borderRadius: 24, borderWidth: StyleSheet.hairlineWidth, padding: 20, gap: 20,
    shadowColor: '#000000', shadowOffset: { width: 0, height: 10 }, shadowRadius: 18,
  },
  cardTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  tagPill: { paddingHorizontal: 11, paddingVertical: 5, borderRadius: 999 },
  tagText: { fontSize: 12, fontWeight: '700' },
  timeText: { fontSize: 12, fontWeight: '600' },
  identityRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 },
  identityCopy: { flex: 1, gap: 3 },
  identityDetails: { gap: 3 },
  identityMetaRow: { marginTop: 4, minHeight: 18, justifyContent: 'center' },
  identityMetaText: { fontSize: 13, lineHeight: 18, fontWeight: '700' },
  identityPhoneLink: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start' },
  heroName: { fontSize: 22, fontWeight: '800', lineHeight: 26 },
  childNameRow: { flexDirection: 'row', alignItems: 'baseline', gap: 6 },
  childName: { flexShrink: 1 },
  childAge: { fontSize: 12, fontWeight: 'normal' },
  detailLine: { fontSize: 14, lineHeight: 18 },
  phoneLink: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4, alignSelf: 'flex-start' },
  phoneText: { fontSize: 13, fontWeight: '700', textDecorationLine: 'underline' },
  declinePill: { minHeight: 32, paddingHorizontal: 16, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  declineText: { fontSize: 13, fontWeight: '700' },
  statsRow: { flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12, gap: 8 },
  requestStatsRow: { marginTop: -10, paddingTop: 8 },
  statCol: { flex: 1, gap: 2 },
  statValueRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  priceValueRow: { gap: 2 },
  statVal: { flexShrink: 1, fontSize: 16, fontWeight: '800', fontVariant: ['tabular-nums'] },
  statLabel: { fontSize: 12 },
  notePill: { alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  notePillText: { fontSize: 12, fontWeight: '700' },
  slideTrack: { minHeight: 52, borderRadius: 999, justifyContent: 'center', paddingVertical: 6, paddingLeft: 52, paddingRight: 20 },
  slideThumb: { position: 'absolute', left: slideInset, top: slideInset },
  slideLabel: { fontSize: 15, fontWeight: '600', textAlign: 'center' },
  primaryCta: { minHeight: 52, borderRadius: 999, flexDirection: 'row', alignItems: 'center', padding: 6, paddingRight: 20 },
  ctaCircle: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  ctaLabel: { flex: 1, textAlign: 'center', fontSize: 15, fontWeight: '600' },
  ctaArrow: { fontSize: 23, lineHeight: 27 },
  deckControls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 2, marginTop: -4 },
  deckCount: { fontFamily: 'InstrumentMedium', fontSize: 12, minWidth: 44, textAlign: 'center' },
  navArrow: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  dots: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  dotButton: { width: 16, minHeight: 28, justifyContent: 'center' },
  dot: { height: 6, borderRadius: 3 },
  moreCount: { fontSize: 11, fontWeight: '700', marginLeft: 4 },
  pressed: { opacity: 0.85 },
  disabled: { opacity: 0.45 },
  glassOverlay: { flex: 1, backgroundColor: 'rgba(15,16,24,0.74)', justifyContent: 'center', padding: 22 },
  detailModalCard: { width: '100%', maxWidth: 358, alignSelf: 'center', borderRadius: 28, gap: 12 },
  modalHeaderRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  modalHeaderCopy: { flex: 1, minWidth: 0, gap: 3 },
  modalClose: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  requestDateRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  requestSummary: { marginBottom: 0, gap: 7 },
  requestSummaryLabel: { fontSize: 10, fontWeight: '800', letterSpacing: 0.8, flexShrink: 0 },
  requestSummaryValue: { flex: 1, fontSize: 14, lineHeight: 20, textAlign: 'right' },
  leaveDayPicker: { marginTop: 6, gap: 4 },
  leaveDaySelectAll: { alignSelf: 'flex-end', minHeight: 32, justifyContent: 'center' },
  leaveDaySelectAllLabel: { fontSize: 12, fontWeight: '700' },
  leaveDayList: { flexDirection: 'row', gap: 10, paddingVertical: 2, flexGrow: 1, justifyContent: 'center' },
  leaveDayItem: { minWidth: 40, alignItems: 'center', gap: 4 },
  leaveDayChip: { width: 40, height: 40, borderRadius: 20, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  leaveDayNumber: { fontSize: 14, lineHeight: 18 },
  leaveDayMonth: { width: 40, textAlign: 'center', fontSize: 9, fontWeight: '700', letterSpacing: 0.3 },
  detailGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8, marginBottom: 12 },
  detailCell: { width: '48%', minHeight: 58, justifyContent: 'center', gap: 4, paddingVertical: 7, borderBottomWidth: StyleSheet.hairlineWidth },
  detailCellLabel: { fontSize: 10, lineHeight: 14, fontWeight: '600' },
  detailCellValue: { fontSize: 13, lineHeight: 18 },
  monthSection: { paddingTop: 6 },
  monthPager: { marginTop: 8 },
  monthHeader: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
  monthHeadingCopy: { flex: 1, minWidth: 0 },
  performanceBlock: { width: 132, alignItems: 'flex-end', gap: 3 },
  performanceStatusRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 7 },
  performanceStatus: { fontSize: 12, fontWeight: '800' },
  performanceScore: { fontSize: 12, fontWeight: '800', fontVariant: ['tabular-nums'] },
  monthTitle: { fontSize: 15, fontWeight: '800' },
  monthSubtitle: { fontSize: 11, marginTop: 2 },
  monthStatsSection: { marginTop: 8, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  attendanceCounts: { flexDirection: 'row', justifyContent: 'space-between', gap: 0 },
  attendanceCount: { flex: 1, flexBasis: 0, minWidth: 0, alignItems: 'flex-start', gap: 4 },
  attendanceColumnLabel: { width: '100%', fontSize: 11, lineHeight: 14, textAlign: 'center' },
  attendanceColumnValue: { width: '100%', fontSize: 13, lineHeight: 18, textAlign: 'center', fontVariant: ['tabular-nums'] },
  monthMetricLabel: { fontSize: 10, lineHeight: 14 },
  monthMetricValue: { fontSize: 14, lineHeight: 19, fontVariant: ['tabular-nums'] },
  attendanceLeft: { textAlign: 'left' },
  attendanceRight: { textAlign: 'right' },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.65)', justifyContent: 'center', padding: 22 },
  modalCard: { borderRadius: 22, borderWidth: 1, padding: 20, gap: 10 },
  paidDateModal: { maxHeight: '80%' },
  paidDateList: { flexShrink: 1 },
  modalEyebrow: { fontSize: 10, fontWeight: '900', letterSpacing: 1.2 },
  modalTitle: { fontSize: 20, fontWeight: '800' },
  modalSub: { fontSize: 12, lineHeight: 17 },
  quoteInput: { minHeight: 48, borderRadius: 14, borderWidth: 1, paddingHorizontal: 14, fontSize: 16, fontWeight: '700', marginTop: 4 },
  modalActions: { flexDirection: 'row', gap: 10, marginTop: 6 },
  modalCancel: { minHeight: 44, paddingHorizontal: 16, borderRadius: 999, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  modalCancelText: { fontSize: 13, fontWeight: '700' },
  modalBtn: { minHeight: 44, borderRadius: 999, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18 },
  modalBtnText: { fontSize: 13, fontWeight: '800' },
});

const editClock = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
const clockPattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

// Edit or remove the punches, check-ins and memberships behind a daily check, right from its detail pop-up.
// Removing uses a second tap to confirm, because a confirmation pop-up would open behind this one.
function CheckRecordsEditor({ item, palette, font, onChanged, onDecide, onLooksFine, onOpenCustomer }: {
  item: CheckAttentionItem;
  palette: ReturnType<typeof useAppTheme>['palette'];
  font: object | null;
  onChanged: () => void;
  onDecide: (decision: 'day_pass' | 'membership' | 'both') => void;
  onLooksFine: () => void;
  onOpenCustomer?: (child: { id: string; name: string }) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [armed, setArmed] = useState<string | null>(null);
  const [draftIn, setDraftIn] = useState('');
  const [draftOut, setDraftOut] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [restoreFor, setRestoreFor] = useState<string | null>(null);
  const isStaff = item.kind === 'staff';
  const records: { id?: string; in: string; out: string | null; status?: string; type?: string | null }[] = (isStaff ? item.details.punches : item.details.visits) ?? [];
  const text = { color: palette.text };
  const muted = { color: palette.textMuted };
  const stamp = (clock: string) => new Date(item.day + 'T' + clock + ':00+05:30').toISOString();

  const run = async (action: () => PromiseLike<{ data: unknown; error: { message: string } | null }>, check?: (data: unknown) => string | null) => {
    setBusy(true);
    setError('');
    try {
      const result = await action();
      if (result.error) { setError(result.error.message); return null; }
      const problem = check?.(result.data);
      if (problem) { setError(problem); return null; }
      return result.data ?? true;
    } catch { setError('Couldn’t reach the server. Try again.'); return null; }
    finally { setBusy(false); }
  };

  const startEdit = (key: string, record: { in: string; out: string | null }) => {
    setArmed(null);
    setError('');
    if (editing === key) { setEditing(null); return; }
    setEditing(key);
    setDraftIn(editClock(record.in));
    setDraftOut(record.out ? editClock(record.out) : '');
  };

  const save = async (record: { id?: string; in: string; out: string | null; status?: string }) => {
    if (!record.id) { setError('Reload to edit this record.'); return; }
    const inClock = draftIn.trim();
    const outClock = draftOut.trim();
    if (!clockPattern.test(inClock) || (outClock && !clockPattern.test(outClock))) { setError('Enter times as HH:MM in 24-hour format, e.g. 09:30.'); return; }
    const startedAt = inClock === editClock(record.in) ? record.in : stamp(inClock);
    const endedAt = !outClock ? null : record.out && outClock === editClock(record.out) ? record.out : stamp(outClock);
    if (Date.parse(startedAt) > Date.now() || (endedAt && Date.parse(endedAt) > Date.now())) { setError('Times must be in the past.'); return; }
    if (endedAt && Date.parse(endedAt) <= Date.parse(startedAt)) { setError(isStaff ? 'Punch-out must be after punch-in.' : 'Check-out must be after check-in.'); return; }
    if (!isStaff && !endedAt && record.status !== 'active') { setError('Enter the check-out time for this closed visit.'); return; }
    const ok = isStaff
      ? await run(() => supabase.rpc('admin_save_attendance_log', { p_employee_id: item.subject_id, p_log_id: record.id, p_punch_in: startedAt, p_punch_out: endedAt }),
        data => (data as { success?: boolean } | null)?.success === false ? 'This punch is no longer available.' : null)
      : record.status === 'active' && !endedAt
        ? await run(() => supabase.rpc('staff_update_session_checkin_and_duration', { p_session_id: record.id, p_started_at: startedAt }))
        : await run(() => supabase.rpc('admin_update_walkin_session', { p_session_id: record.id, p_started_at: startedAt, p_ended_at: endedAt }));
    if (ok) { setEditing(null); onChanged(); }
  };

  const remove = async (record: { id?: string }, restore: boolean | null = null) => {
    if (!record.id) { setError('Reload to remove this record.'); return; }
    const key = 'remove:' + record.id;
    if (restore === null && armed !== key) { setArmed(key); return; }
    setArmed(null);
    if (isStaff) {
      const ok = await run(() => supabase.rpc('admin_delete_attendance_log', { p_employee_id: item.subject_id, p_log_id: record.id }),
        data => (data as { success?: boolean } | null)?.success === false ? 'This punch was already removed.' : null);
      if (ok) onChanged();
      return;
    }
    const data = await run(() => supabase.rpc('admin_delete_daily_log_checkin', { p_session_id: record.id, p_restore_membership_visit: restore }));
    if (!data) return;
    const result = data as { success?: boolean; reason?: string; needs_visit_restore_choice?: boolean };
    if (result.needs_visit_restore_choice) { setRestoreFor(record.id); return; }
    if (result.success === false && result.reason !== 'not_found') { setError('Couldn’t remove the check-in.'); return; }
    setRestoreFor(null);
    onChanged();
  };

  const removeMembership = async () => {
    if (armed !== 'membership') { setArmed('membership'); return; }
    setArmed(null);
    const ok = await run(() => supabase.rpc('admin_remove_child_membership_assignment', { p_child_id: item.subject_id }));
    if (ok) onChanged();
  };

  const smallButton = (label: string, onPress: () => void, tone: 'plain' | 'danger' | 'primary' = 'plain', key = label) =>
    <Pressable key={key} accessibilityRole="button" disabled={busy} onPress={onPress} hitSlop={6}
      style={{ borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7, opacity: busy ? 0.5 : 1,
        backgroundColor: tone === 'danger' ? palette.crimsonBg : tone === 'primary' ? palette.primary : palette.surfaceHigh }}>
      <Text style={[{ fontSize: 13, color: tone === 'danger' ? palette.crimson : tone === 'primary' ? palette.onPrimary : palette.text }, font]}>{label}</Text>
    </Pressable>;
  const input = (value: string, onChange: (next: string) => void, label: string) =>
    <TextInput accessibilityLabel={label} value={value} onChangeText={onChange} placeholder={label} placeholderTextColor={palette.textMuted}
      keyboardType="numbers-and-punctuation" maxLength={5}
      style={[{ flex: 1, color: palette.text, fontSize: 15, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.outline }, font]} />;

  return <View style={{ gap: 10, marginBottom: 12 }}>
    {records.length ? <Text style={[{ fontSize: 12, letterSpacing: 0.6 }, muted, font]}>{isStaff ? 'PUNCHES' : 'CHECK-INS'}</Text> : null}
    {records.map((record, index) => {
      const key = record.id ?? String(index);
      const open = editing === key;
      const label = isStaff ? (record.out ? 'Punch-out' : 'No punch-out') : record.status === 'active' ? 'Still in' : 'Check-out';
      return <View key={key} style={{ gap: 8, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.outline }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <View style={{ flexShrink: 1 }}>
            <Text style={[{ fontSize: 15 }, text, font]}>{checkClock.format(new Date(record.in))} → {record.out ? checkClock.format(new Date(record.out)) : label}</Text>
            {record.type ? <Text style={[{ fontSize: 12 }, muted, font]}>{record.type === 'walk_in' ? 'Day pass' : record.type === 'membership' ? 'Membership visit' : record.type === 'special' ? 'Special pass' : record.type}</Text> : null}
          </View>
          <View style={{ flexDirection: 'row', gap: 6 }}>
            {smallButton(open ? 'Close' : 'Edit', () => startEdit(key, record), 'plain', 'edit')}
            {smallButton(armed === 'remove:' + record.id ? 'Tap to remove' : 'Remove', () => void remove(record), 'danger', 'remove')}
          </View>
        </View>
        <Collapsible open={open}><View style={{ gap: 8, paddingBottom: 2 }}>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {input(draftIn, setDraftIn, isStaff ? 'Punch-in HH:MM' : 'Check-in HH:MM')}
            {input(draftOut, setDraftOut, isStaff ? 'Punch-out HH:MM' : 'Check-out HH:MM')}
          </View>
          <View style={{ flexDirection: 'row' }}>{smallButton(busy ? 'Saving…' : 'Save times', () => void save(record), 'primary', 'save')}</View>
        </View></Collapsible>
        {restoreFor === record.id ? <PopIn style={{ gap: 6 }}>
          <Text style={[{ fontSize: 13 }, text, font]}>This visit used a membership visit. Give it back?</Text>
          <View style={{ flexDirection: 'row', gap: 6 }}>
            {smallButton('Give visit back', () => void remove(record, true), 'primary', 'restore')}
            {smallButton('Keep it used', () => void remove(record, false), 'plain', 'keep')}
          </View>
        </PopIn> : null}
      </View>;
    })}

    {item.kind === 'revenue' ? <>
      {(item.details.memberships ?? []).length ? <Text style={[{ fontSize: 12, letterSpacing: 0.6 }, muted, font]}>MEMBERSHIP</Text> : null}
      {(item.details.memberships ?? []).map(row => (
        <View key={row.id} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.outline }}>
          <Text style={[{ fontSize: 15, flexShrink: 1 }, text, font]}>{row.plan_name ?? 'Membership'} · {row.amount == null ? 'price missing' : formatRevenue(Number(row.amount))}</Text>
          <View style={{ flexDirection: 'row', gap: 6 }}>
            {onOpenCustomer ? smallButton('Edit', () => onOpenCustomer({ id: item.subject_id, name: item.subject_name }), 'plain', 'open') : null}
            {smallButton(armed === 'membership' ? 'Tap to remove' : 'Remove', () => void removeMembership(), 'danger', 'remove')}
          </View>
        </View>
      ))}
      <Text style={[{ fontSize: 13, marginTop: 4 }, text, font]}>Which one should count as revenue?</Text>
      <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
        {smallButton('Day pass', () => onDecide('day_pass'), 'plain', 'dp')}
        {smallButton('Membership', () => onDecide('membership'), 'plain', 'm')}
        {smallButton('Both', () => onDecide('both'), 'primary', 'b')}
      </View>
    </> : <View style={{ flexDirection: 'row' }}>{smallButton('Looks fine', onLooksFine, 'plain', 'fine')}</View>}
    {error ? <PopIn><Text accessibilityRole="alert" style={[{ fontSize: 13 }, { color: palette.crimson }, font]}>{error}</Text></PopIn> : null}
  </View>;
}
