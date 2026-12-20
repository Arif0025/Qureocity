import { refreshWidgets, useWidgetLink } from '../lib/widgets';
import { ConfirmationLayer, useConfirmation } from '../components/ThemedConfirmation';
import AdminBrandLogo from '../components/AdminBrandLogo';
import type { ComponentProps } from 'react';
import AdminNavBar from '../components/AdminNavBar';
import { useFonts } from 'expo-font';
import Svg, { Path } from 'react-native-svg';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type ComponentRef } from 'react';
import StaggeredEntrance from '../components/StaggeredEntrance';
import { AutoHeight, FadeSwap, useTweenedNumbers } from '../components/Motion';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Alert,
  AppState,
  BackHandler,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  StatusBar,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { supabase } from '../lib/supabase';
import AdminRequests from './AdminRequests';
import AdminCustomers from './AdminCustomers';
import AdminPlans from './AdminPlans';
import AdminStaff from './AdminStaff';
import AdminSettings from './AdminSettings';
import { useDropdownAnimation } from '../components/useDropdownAnimation';
import { summarizeVenueVisits, type VenueMetrics, type VenueVisit } from '../lib/venue';
import { colors } from '../theme/tokens';
import * as Notifications from 'expo-notifications';
import AdminGlobalSearch from '../components/AdminGlobalSearch';
import NativeMessageComposer from '../components/NativeMessageComposer';
import AdminEstimatedRevenue from './AdminEstimatedRevenue';
import { estimatedRevenue, formatRevenue, missingRevenuePrices, revenueMonthRange, type RevenueEstimate } from '../lib/revenue';
import { type MessageTemplateEvent, type MessageTemplateValues } from '../lib/messageTemplates';
import { extendSessionTime, NOTIFICATION_ACTIONS } from '../lib/notificationActions';
import AdminLeaveRequests from './AdminLeaveRequests';
import AdminParties from './AdminParties';
import { usePartyReminders } from '../lib/usePartyReminders';
import UpcomingPartiesList from '../components/UpcomingPartiesList';
import AdminExpiryAlerts from './AdminExpiryAlerts';
import AdminRequestHistory from './AdminRequestHistory';
import AdminTodayActivity from './AdminTodayActivity';
import NotificationTabs from '../components/NotificationTabs';
import AdminHelp from './AdminHelp';
import AdminCheckinActivity from './AdminCheckinActivity';
import AdminBirthdays from './AdminBirthdays';
import Icon, { type IconName } from '../components/Icon';

import { useAppTheme, type StitchPalette } from '../theme/ThemeContext';
import NeedsAttentionDeck from '../components/NeedsAttentionDeck';
import AdminCheckinChart, { useCheckinHistory } from '../components/AdminCheckinChart';
import VisitTimer from '../components/VisitTimer';
import { useActiveSessionNotifications } from '../lib/useActiveSessionNotifications';

const C = { ...colors };

type Metrics = {
  today: number | null;
  sessions: number | null;
};
type VisitBreakdown = { membership: number; walk_in: number; special: number };
type VisitType = keyof VisitBreakdown;
type DetailKind = 'requests' | 'kids' | 'staff' | 'checkins' | null;
type CheckinDetail = {
  sessionId: string;
  childId: string;
  childName: string;
  parentName: string;
  parentPhone: string;
  visitType: string;
  planName: string | null;
  membershipExpiresOn: string | null;
  checkedInAt: string;
  checkedOutAt: string | null;
  active: boolean;
};
type StaffDetail = {
  employeeId: string;
  employeeName: string;
  status: 'present' | 'left' | 'absent' | 'off' | 'on_leave' | 'shift_not_started';
  punchIn: string | null;
  punchOut: string | null;
  shiftStart: string | null;
  shiftEnd: string | null;
};
type DetailItem = { title: string; subtitle: string; checkin?: CheckinDetail; staff?: StaffDetail };
type OnSiteKid = {
  session_id: string;
  child_id: string;
  child_name: string;
  parent_name: string;
  start_time: string;
  end_time: string | null;
  visit_type: 'membership' | 'walk_in' | 'special' | null;
  plan_name: string | null;
};
type DashboardMessageDraft = { phone: string; title: string; event: MessageTemplateEvent; values: MessageTemplateValues; initialMessage: string };
type AdminView = 'overview' | 'requests' | 'customers' | 'plans' | 'staff' | 'settings' | 'help' | 'leave' | 'parties' | 'expiry' | 'birthdays' | 'history' | 'activity';

const emptyMetrics: Metrics = {
  today: null,
  sessions: null,
};

/** 'YYYY-MM' moved by whole months. */
function shiftMonthKey(month: string, delta: number) {
  const date = new Date(month.slice(0, 7) + '-01T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth() + delta);
  return date.toISOString().slice(0, 7);
}

const monthTitleFormat = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
function monthTitle(month: string) {
  return monthTitleFormat.format(new Date(month + '-01T00:00:00Z'));
}

function istDateKey(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function localClock(value: string | null) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
}

function StaffDetailRow({ item, expanded, notifying, onToggle, onNotify, onViewDetails }: {
  item: StaffDetail;
  expanded: boolean;
  notifying: boolean;
  onToggle: () => void;
  onNotify: () => void;
  onViewDetails: () => void;
}) {
  const labels: Record<StaffDetail['status'], string> = {
    present: 'ON SITE', left: 'SHIFT ENDED', absent: 'ABSENT', off: 'NO SHIFT',
    on_leave: 'ON LEAVE', shift_not_started: 'SHIFT NOT STARTED',
  };
  const statusStyle = {
    present: styles.staffStatus_present,
    left: styles.staffStatus_left,
    absent: styles.staffStatus_absent,
    off: styles.staffStatus_off,
    on_leave: styles.staffStatus_on_leave,
    shift_not_started: styles.staffStatus_shift_not_started,
  }[item.status];
  return (
    <View style={styles.staffDetailCard}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={onToggle} style={styles.staffDetailSummary}>
        <View style={styles.staffInitial}><Text style={styles.staffInitialText}>{item.employeeName.trim().slice(0, 1).toUpperCase()}</Text></View>
        <View style={styles.staffDetailCopy}>
          <Text style={styles.staffDetailName}>{item.employeeName}</Text>
          <Text style={[styles.staffStatus, statusStyle]}>{labels[item.status]}</Text>
        </View>
        <Text style={styles.staffDisclosureArrow}>{expanded ? '⌃' : '⌄'}</Text>
      </Pressable>
      {expanded ? (
        <View style={styles.staffExpanded}>
          <Text style={styles.staffTimes}>Shift · {item.shiftStart ? item.shiftStart.slice(0, 5) : 'Not scheduled'}{item.shiftEnd ? `–${item.shiftEnd.slice(0, 5)}` : ''}</Text>
          <Text style={styles.staffTimes}>In · {localClock(item.punchIn)}   Out · {localClock(item.punchOut)}</Text>
          <View style={styles.staffActions}>
            <Pressable accessibilityRole="button" disabled={notifying} onPress={onNotify} style={styles.staffAction}><Text style={styles.staffActionText}>{notifying ? 'Sending…' : 'Notify'}</Text></Pressable>
            <Pressable accessibilityRole="button" onPress={onViewDetails} style={styles.staffAction}><Text style={styles.staffActionText}>View details</Text></Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
}

function CheckinDetailRow({ item, expanded, onToggleParent, onCall, onMessage, onEdit }: {
  item: CheckinDetail;
  expanded: boolean;
  onToggleParent: () => void;
  onCall: () => void;
  onMessage: () => void;
  onEdit: () => void;
}) {
  const kind = item.visitType === 'membership' ? 'MEMBER' : item.visitType === 'special' ? 'SPECIAL PASS' : 'WALK-IN';
  const timing = `In ${localClock(item.checkedInAt)} · ${item.active ? 'Expected out' : 'Out'} ${localClock(item.checkedOutAt)}`;
  return (
    <View style={styles.checkinCard}>
      <View style={styles.checkinHeading}>
        <View style={styles.checkinTitleBlock}>
          <Text style={styles.checkinChildName}>{item.childName}</Text>
          <Text style={styles.checkinParentPreview}>{item.parentName}</Text>
        </View>
        <Text style={[styles.checkinStatus, item.visitType === 'membership' ? styles.memberStatus : styles.guestStatus]}>{kind}</Text>
      </View>
      <Text style={styles.checkinPlan}>{item.planName ?? (item.visitType === 'special' ? 'Special-day pass' : 'No active plan')}{item.membershipExpiresOn ? ` · valid through ${item.membershipExpiresOn}` : ''}</Text>
      <Text style={styles.checkinTiming}>{timing}</Text>
      <View style={styles.checkinActions}>
        <Pressable accessibilityRole="button" onPress={onCall} style={styles.checkinAction}><Text style={styles.checkinActionText}>Call</Text></Pressable>
        <Pressable accessibilityRole="button" onPress={onMessage} style={styles.checkinAction}><Text style={styles.checkinActionText}>Message</Text></Pressable>
        <Pressable accessibilityRole="button" onPress={onEdit} style={styles.checkinAction}><Text style={styles.checkinActionText}>Edit</Text></Pressable>
      </View>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={onToggleParent} style={styles.parentDisclosure}>
        <Text style={styles.parentDisclosureText}>{expanded ? 'Hide parent details' : 'Parent details'}</Text>
        <Text style={styles.parentDisclosureArrow}>{expanded ? '⌃' : '⌄'}</Text>
      </Pressable>
      {expanded ? (
        <View style={styles.parentDetails}>
          <Text style={styles.parentName}>{item.parentName}</Text>
          <Text style={styles.parentPhone}>{item.parentPhone || 'No phone number recorded'}</Text>
        </View>
      ) : null}
    </View>
  );
}

function ReviewRow({ icon, label, detail, value, onPress }: { icon: IconName; label: string; detail: string; value: number | null; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.reviewRow, pressed && styles.pressed]}>
      <View style={styles.reviewIconBox}><Icon name={icon} size={16} color={C.plum} /></View>
      <View style={styles.reviewCopy}>
        <Text style={styles.reviewTitle}>{label}</Text>
        <Text style={styles.reviewDetail}>{detail}</Text>
      </View>
      <Text style={styles.reviewCount}>{value === null ? '—' : value}</Text>
      <View style={styles.reviewArrowBox}><Icon name="chevronRight" size={14} color={C.plum} /></View>
    </Pressable>
  );
}



export default function AdminDashboard({
  employeeName,
  onSignOut,
}: {
  employeeName: string;
  onSignOut: () => Promise<void>;
}) {
  useActiveSessionNotifications();
  const partyFeed = usePartyReminders({ live: true });
  const { confirm, dismissConfirmation } = useConfirmation();
  const { palette } = useAppTheme();
  const overviewPalette = useMemo(() => makeOverviewStyles(palette), [palette]);
  const { width } = useWindowDimensions();
  const compact = width < 370;
  const [metrics, setMetrics] = useState<Metrics>(emptyMetrics);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [detailKind, setDetailKind] = useState<DetailKind>(null);
  const [dailyLogDay, setDailyLogDay] = useState<string | null>(null);
  const [dailyLogFilter, setDailyLogFilter] = useState<'kids' | 'staff'>('kids');
  const openDailyLog = useCallback((day: string, filter: 'kids' | 'staff' = 'kids') => {
    setDailyLogFilter(filter);
    setDailyLogDay(day);
  }, []);
  const [staffDailyLogReturn, setStaffDailyLogReturn] = useState<{ day: string; view: AdminView; pushedHistoryEntry: boolean } | null>(null);
  const [customerReturnDay, setCustomerReturnDay] = useState<string | null>(null);
  const [detailItems, setDetailItems] = useState<DetailItem[]>([]);
  const [expandedCheckinId, setExpandedCheckinId] = useState<string | null>(null);
  const [expandedStaffId, setExpandedStaffId] = useState<string | null>(null);
  const [notifyingEmployeeId, setNotifyingEmployeeId] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailWarning, setDetailWarning] = useState<string | null>(null);
  const [activeView, setActiveView] = useState<AdminView>('overview');
  const [moreOpen, setMoreOpen] = useState(false);
  const moreMenuAnimation = useDropdownAnimation(moreOpen);
  const [morePosition, setMorePosition] = useState({ top: 56, right: 16, maxHeight: 420 });
  const moreAnchor = useRef<ComponentRef<typeof View>>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [openPartyAvailability, setOpenPartyAvailability] = useState(false);
  const searchAnchor = useRef<ComponentRef<typeof View>>(null);
  const searchLogo = useRef<ComponentRef<typeof View>>(null);
  const searchContainer = useRef<ComponentRef<typeof View>>(null);
  const [messageDraft, setMessageDraft] = useState<DashboardMessageDraft | null>(null);
  const [customerSearchSeed, setCustomerSearchSeed] = useState('');
  const [customerIdSeed, setCustomerIdSeed] = useState<string | undefined>();
  const [searchOpenSequence, setSearchOpenSequence] = useState(0);
  const [customerChildSeed, setCustomerChildSeed] = useState<string | undefined>();
  const [customerCheckInSeed, setCustomerCheckInSeed] = useState(false);
  const [staffSearchSeed, setStaffSearchSeed] = useState<string | undefined>();
  const navigationHistory = useRef<AdminView[]>([]);
  const entrance = useRef(new Animated.Value(0)).current;

  const [staffOnSite, setStaffOnSite] = useState<StaffDetail[]>([]);
  const [kidsOnSite, setKidsOnSite] = useState<OnSiteKid[]>([]);
  // Ticks so the time-left tags on kids on site stay current.
  const [clockNow, setClockNow] = useState(() => Date.now());
  useEffect(() => {
    if (!kidsOnSite.some(kid => kid.end_time)) return;
    setClockNow(Date.now());
    const timer = setInterval(() => setClockNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, [kidsOnSite]);
  const [busyKidSessionId, setBusyKidSessionId] = useState<string | null>(null);
  const kidsRefreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [detailVisitType, setDetailVisitType] = useState<VisitType | null>(null);
  const [periodBreakdown, setPeriodBreakdown] = useState<{ month: string; day: string; counts: VisitBreakdown | null; revenue: RevenueEstimate | null; venue: VenueMetrics | null; members: number | null } | null>(null);
  const [staffActionMenu, setStaffActionMenu] = useState<StaffDetail | null>(null);
  const [kidActionMenu, setKidActionMenu] = useState<OnSiteKid | null>(null);
  const [kidExtendMenu, setKidExtendMenu] = useState<OnSiteKid | null>(null);
  const [overviewPunch, setOverviewPunch] = useState<string | null>(null);
  const [estimatedRevenueOpen, setEstimatedRevenueOpen] = useState(false);
  // Stay mounted for the slide-out, then unmount so the revenue screen doesn't keep loading in the background.
  const [estimatedRevenueMounted, setEstimatedRevenueMounted] = useState(false);
  useEffect(() => {
    if (estimatedRevenueOpen) { setEstimatedRevenueMounted(true); return; }
    const timer = setTimeout(() => setEstimatedRevenueMounted(false), 400);
    return () => clearTimeout(timer);
  }, [estimatedRevenueOpen]);
  // Analytics shows one calendar month at a time ('YYYY-MM'), the current month by default.
  const [analyticsMonth, setAnalyticsMonth] = useState(() => istDateKey().slice(0, 7));
  const [analyticsMonthDirection, setAnalyticsMonthDirection] = useState(0);
  const [analyticsFontsLoaded] = useFonts({
    LexendBold: require('../../assets/Lexend-Bold.ttf'),
    InstrumentMedium: require('../../assets/InstrumentSans-Medium.ttf'),
  });
  const todayKey = useMemo(() => istDateKey(), []);
  const [overviewRefresh, setOverviewRefresh] = useState(0);
  const [analyticsVisible, setAnalyticsVisible] = useState(false);
  const [analyticsOpened, setAnalyticsOpened] = useState(false);
  const currentMonth = todayKey.slice(0, 7);
  const analyticsPeriod = useMemo(() => revenueMonthRange(analyticsMonth + '-01', todayKey), [analyticsMonth, todayKey]);
  const analyticsMonthLabel = useMemo(() => monthTitle(analyticsMonth), [analyticsMonth]);
  const shiftAnalyticsMonth = useCallback((delta: -1 | 1) => {
    setAnalyticsMonthDirection(delta);
    setAnalyticsMonth(month => {
      const next = shiftMonthKey(month, delta);
      return next > currentMonth ? month : next;
    });
  }, [currentMonth]);
  const historyMonths = useMemo(() => analyticsOpened ? [analyticsMonth, shiftMonthKey(analyticsMonth, -1)] : [], [analyticsOpened, analyticsMonth]);
  const openAnalytics = useCallback(() => {
    setAnalyticsMonth(currentMonth);
    setAnalyticsMonthDirection(0);
    setAnalyticsOpened(true);
    setAnalyticsVisible(true);
  }, []);
  const history = useCheckinHistory(todayKey, overviewRefresh, historyMonths);
  const overviewScroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const returnToOverview = useCallback(() => {
    overviewScroll.current?.scrollTo({ y: 0, animated: false });
    if (!analyticsVisible) {
      overviewModeFade.stopAnimation();
      overviewModeFade.setValue(1);
      return;
    }
    Animated.timing(overviewModeFade, { toValue: 0, duration: 220, easing: Easing.in(Easing.quad), useNativeDriver: true })
      .start(({ finished }) => { if (finished) setAnalyticsVisible(false); });
  }, [analyticsVisible]);
  const overviewModeFade = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    overviewModeFade.setValue(0);
    const transition = Animated.timing(overviewModeFade, {
      toValue: 1,
      duration: 480,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    transition.start();
    return () => transition.stop();
  }, [analyticsVisible, overviewModeFade, activeView]);
  const handledNotificationIds = useRef(new Set<string>());
  const openDailyLogRef = useRef<(day: string) => void>(() => {});
  const loadMetricsRef = useRef<(force?: boolean) => unknown>(() => undefined);
  const openDetailsRef = useRef<(kind: Exclude<DetailKind, null>, visitType?: VisitType | null, focusSessionId?: string) => Promise<void>>(async () => {});

  const openNotification = useCallback(async (response: Notifications.NotificationResponse) => {
    const request = response.notification.request;
    const responseId = request.identifier;
    if (handledNotificationIds.current.has(responseId)) return;
    handledNotificationIds.current.add(responseId);
    const data = request.content.data as { url?: unknown; session_id?: unknown; event?: unknown };
    const sessionId = typeof data.session_id === 'string' ? data.session_id : '';
    const eventType = typeof data.event === 'string' ? data.event : '';
    if (response.actionIdentifier === NOTIFICATION_ACTIONS.extend30 || response.actionIdentifier === NOTIFICATION_ACTIONS.extend60) {
      if (!sessionId) { Alert.alert('Could not extend time', 'This notification is missing its visit reference.'); return; }
      const minutes = response.actionIdentifier === NOTIFICATION_ACTIONS.extend30 ? 30 : 60;
      try {
        await extendSessionTime(sessionId, minutes);
        Alert.alert('Time extended', `${minutes === 60 ? '1 hour' : '30 minutes'} added to the visit.`);
      } catch (cause) { Alert.alert('Could not extend time', cause instanceof Error ? cause.message : 'Refresh the on-site list and try again.'); }
      return;
    }
    // Every tap opens a screen from the current design. Nothing opens a message composer.
    let staffId = '';
    if (typeof data.url === 'string') {
      try {
        staffId = new URL(data.url, 'https://qureocity.app').searchParams.get('staff') ?? '';
      } catch {
        // Event routing still works when a legacy URL is invalid.
      }
    }
    navigationHistory.current = [];
    setMoreOpen(false);
    setSearchOpen(false);
    setDetailKind(null);
    if (eventType === 'staff_punch_in' || eventType === 'staff_punch_out') {
      // Open that staff member's page (attendance calendar and payroll).
      navigationHistory.current.push('overview');
      setStaffSearchSeed(staffId || undefined);
      setSearchOpenSequence(value => value + 1);
      setActiveView('staff');
    } else if (eventType === 'party_registration') {
      navigationHistory.current.push('overview');
      setActiveView('parties');
    } else if (eventType === 'child_checkin' || eventType === 'child_checkout'
      || response.actionIdentifier === NOTIFICATION_ACTIONS.viewDailyLog || response.actionIdentifier === NOTIFICATION_ACTIONS.message) {
      setActiveView('overview');
      openDailyLogRef.current(todayKey);
    } else if (eventType === 'manual_nudge' || eventType === 'leave_reminder') {
      navigationHistory.current.push('overview');
      setActiveView('activity');
    } else {
      // Registrations, leave, staff registrations and session alerts all live on the Overview
      // (Needs attention cards and Kids on site).
      setActiveView('overview');
      void loadMetricsRef.current(true);
    }
  }, [todayKey]);

  useEffect(() => {
    const subscription = Notifications.addNotificationResponseReceivedListener(response => { void openNotification(response).finally(() => { void Notifications.clearLastNotificationResponseAsync(); }); });
    void Notifications.getLastNotificationResponseAsync().then(response => { if (response) void openNotification(response).finally(() => { void Notifications.clearLastNotificationResponseAsync(); }); });
    return () => subscription.remove();
  }, [openNotification]);

  useEffect(() => {
    if (!analyticsVisible || activeView !== 'overview') return;
    const controller = new AbortController();
    const { signal } = controller;
    const { start: firstDay, end: lastDay } = analyticsPeriod;
    const since = new Date(firstDay + 'T00:00:00+05:30').toISOString();
    const through = new Date(Date.parse(lastDay + 'T00:00:00+05:30') + 86_400_000).toISOString();

    const loadVenueMetrics = async () => {
      const rows: VenueVisit[] = [];
      const pageSize = 500;
      for (let offset = 0; !signal.aborted; offset += pageSize) {
        const { data, error } = await supabase.from('play_sessions').select('start_time,ended_at,status')
          .in('status', ['active', 'completed', 'expired'])
          .gte('start_time', since).lt('start_time', through)
          .order('start_time').order('id').range(offset, offset + pageSize - 1).abortSignal(signal);
        if (error || !data) return null;
        rows.push(...data);
        if (data.length < pageSize) return summarizeVenueVisits(rows);
      }
      return null;
    };

    const period = { day: todayKey, month: analyticsMonth };
    void Promise.all([
      supabase.rpc('checkin_type_summary', { p_since: since, p_until: through }).abortSignal(signal),
      supabase.rpc('admin_revenue_estimate_range', { p_start: firstDay, p_end: lastDay }).abortSignal(signal),
      loadVenueMetrics(),
    ]).then(([visits, estimate, venue]) => {
      if (signal.aborted) return;
      const counts: VisitBreakdown = { membership: 0, walk_in: 0, special: 0 };
      let members = 0;
      for (const row of (visits.data ?? []) as { visit_type: keyof VisitBreakdown; cnt: number; unique_children: number }[]) {
        if (row.visit_type in counts) counts[row.visit_type] = Number(row.cnt);
        if (row.visit_type === 'membership') members = Number(row.unique_children);
      }
      setPeriodBreakdown({
        ...period,
        counts: visits.error ? null : counts,
        revenue: estimate.error ? null : estimate.data as RevenueEstimate,
        venue,
        members: visits.error ? null : members,
      });
    }).catch(() => {
      if (!signal.aborted) setPeriodBreakdown({ ...period, counts: null, revenue: null, venue: null, members: null });
    });
    return () => controller.abort();
  }, [activeView, analyticsVisible, analyticsMonth, analyticsPeriod, todayKey, overviewRefresh]);

  const analytics = periodBreakdown?.month === analyticsMonth && periodBreakdown.day === todayKey ? periodBreakdown : null;
  const rangeRevenue = analytics?.revenue;
  const rangeRevenueTotal = estimatedRevenue(rangeRevenue);

  const openDetails = useCallback(async (kind: Exclude<DetailKind, null>, visitType: VisitType | null = null, focusSessionId?: string, onSiteOnly = false) => {
    setDetailKind(kind);
    setDetailVisitType(visitType);
    setExpandedCheckinId(null);
    setExpandedStaffId(null);
    setDetailItems([]);
    setDetailError(null);
    setDetailWarning(null);
    setDetailLoading(true);
    try {
      const toItems = (rows: Record<string, unknown>[], titleKey: string, subtitle: (row: Record<string, unknown>) => string): DetailItem[] =>
        rows.map((row) => ({ title: String(row[titleKey] ?? 'Unnamed'), subtitle: subtitle(row) }));
      let items: DetailItem[];
      if (kind === 'kids') {
        const { data, error } = await supabase.rpc('dashboard_list_checked_in_kids');
        if (error) throw error;
        items = toItems((data ?? []) as Record<string, unknown>[], 'child_name', (row) =>
          `${String(row.parent_name ?? 'Parent unavailable')} · Checked in ${new Date(String(row.start_time)).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`);
      } else if (kind === 'staff') {
        const team = await supabase.rpc('dashboard_list_team_on_day', { p_day: todayKey });
        if (team.error) throw team.error;
        const leave = await supabase.from('employee_leave_requests').select('employee_id').eq('status', 'approved').lte('start_date', todayKey).gte('end_date', todayKey);
        if (leave.error) setDetailWarning('Staff roster loaded, but leave status is temporarily unavailable.');
        const leaveIds = new Set((leave.data ?? []).map((row) => row.employee_id));
        const nowIst = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
        items = ((team.data ?? []) as Record<string, unknown>[]).filter((row) => row.role !== 'admin' && (!onSiteOnly || row.status === 'present')).map((row) => {
          const shiftStart = row.shift_start ? String(row.shift_start) : null;
          const rawStatus = String(row.status ?? 'off');
          const status: StaffDetail['status'] = rawStatus === 'present' ? 'present'
            : rawStatus === 'left' ? 'left'
              : leaveIds.has(String(row.employee_id)) ? 'on_leave'
                : rawStatus === 'absent' && row.scheduled && shiftStart && shiftStart.slice(0, 5) > nowIst ? 'shift_not_started'
                  : rawStatus === 'absent' ? 'absent' : 'off';
          const detail: StaffDetail = {
            employeeId: String(row.employee_id ?? ''),
            employeeName: String(row.employee_name ?? 'Unnamed employee'),
            status,
            punchIn: row.punch_in ? String(row.punch_in) : null,
            punchOut: row.punch_out ? String(row.punch_out) : null,
            shiftStart,
            shiftEnd: row.shift_end ? String(row.shift_end) : null,
          };
          return { title: detail.employeeName, subtitle: '', staff: detail };
        });
      } else if (kind === 'checkins') {
        let activityDay = todayKey;
        if (focusSessionId) {
          const visit = await supabase.from('play_sessions').select('start_time').eq('id', focusSessionId).maybeSingle();
          if (!visit.error && visit.data?.start_time) {
            activityDay = new Date(visit.data.start_time).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
          }
        }
        const [checkins, activeVisits] = await Promise.all([
          supabase.rpc('admin_today_checkin_list', { p_day: activityDay, p_visit_type: visitType }),
          supabase.rpc('dashboard_list_checked_in_kids'),
        ]);
        if (checkins.error) throw checkins.error;
        if (activeVisits.error) throw activeVisits.error;
        const activeIds = new Set(((activeVisits.data ?? []) as Record<string, unknown>[]).map((row) => String(row.session_id)));
        const rows = (checkins.data ?? []) as Record<string, unknown>[];
        items = rows.map((row) => {
          const sessionId = String(row.session_id ?? '');
          const detail: CheckinDetail = {
            sessionId,
            childId: String(row.child_id ?? ''),
            childName: String(row.child_name ?? 'Unnamed child'),
            parentName: String(row.parent_name ?? 'Parent unavailable'),
            parentPhone: String(row.parent_phone ?? ''),
            visitType: String(row.visit_type ?? 'walk_in'),
            planName: row.plan_name ? String(row.plan_name) : null,
            membershipExpiresOn: row.membership_expires_on ? String(row.membership_expires_on) : null,
            checkedInAt: String(row.checked_in_at ?? ''),
            checkedOutAt: row.checked_out_at ? String(row.checked_out_at) : null,
            active: activeIds.has(sessionId),
          };
          return { title: detail.childName, subtitle: '', checkin: detail };
        });
      } else {
        const [registrations, sessions, parties, leave] = await Promise.all([
          supabase.from('membership_registrations').select('receipt_number,registration_type,child_name,submitted_at').eq('status', 'pending').order('submitted_at', { ascending: true }).limit(100),
          supabase.rpc('list_pending_sessions'),
          supabase.from('party_bookings').select('id,plan_name,child_name,parent_name,starts_at').eq('status', 'pending').order('starts_at', { ascending: true }).limit(100),
          supabase.from('employee_leave_requests').select('id,start_date,end_date,reason,created_at').eq('status', 'pending').order('created_at', { ascending: true }).limit(100),
        ]);
        const requestError = registrations.error ?? sessions.error ?? parties.error ?? leave.error;
        if (requestError) throw requestError;
        const registrationItems = ((registrations.data ?? []) as Record<string, unknown>[]).map((row) => ({
          title: `${String(row.registration_type ?? 'Membership')} · ${String(row.child_name ?? 'Renewal request')}`,
          subtitle: `Receipt ${String(row.receipt_number)} · Submitted ${new Date(String(row.submitted_at)).toLocaleDateString()}`,
        }));
        const sessionItems = toItems((sessions.data ?? []) as Record<string, unknown>[], 'child_name', (row) => `Check-in confirmation · ${String(row.parent_name ?? 'Parent unavailable')}`);
        const partyItems = toItems((parties.data ?? []) as Record<string, unknown>[], 'child_name', (row) => `${String(row.plan_name ?? 'Party request')} · ${String(row.parent_name ?? '')} · ${new Date(String(row.starts_at)).toLocaleDateString()}`);
        const leaveItems = ((leave.data ?? []) as Record<string, unknown>[]).map((row) => ({ title: 'Staff leave request', subtitle: `${String(row.start_date)} – ${String(row.end_date)} · ${String(row.reason ?? '')}` }));
        items = [...registrationItems, ...sessionItems, ...partyItems, ...leaveItems];
      }
      const focusedVisit = focusSessionId && items.find(item => item.checkin?.sessionId === focusSessionId);
      if (focusedVisit) setExpandedCheckinId(focusedVisit.checkin!.sessionId);
      setDetailItems(focusedVisit ? [focusedVisit, ...items.filter(item => item !== focusedVisit)] : items);
    } catch (cause) {
      const issue = cause as { message?: string; code?: string };
      setDetailError(`${issue?.message ?? 'Could not load the details.'}${issue?.code ? ` (${issue.code})` : ''}`);
    } finally {
      setDetailLoading(false);
    }
  }, [todayKey]);
  openDetailsRef.current = openDetails;
  openDailyLogRef.current = openDailyLog;

  const loadMetrics = useCallback(async (showRefresh = false) => {
    if (showRefresh) setOverviewRefresh(value => value + 1);
    else setLoading(true);
    setLoadError(false);

    try {
      const [{ data, error }, team, kids] = await Promise.all([
        supabase.rpc('admin_mobile_dashboard_summary', { p_day: todayKey }),
        supabase.rpc('dashboard_list_team_on_day', { p_day: todayKey }),
        supabase.rpc('dashboard_list_checked_in_kids'),
      ]);
      if (error) throw error;
      void refreshWidgets();
      const summary = data as Record<string, number | string>;
      setMetrics({
        today: Number(summary.checkins_today),
        sessions: Number(summary.pending_sessions),
      });
      if (!kids.error) setKidsOnSite((kids.data as OnSiteKid[] | null) ?? []);
      if (!team.error) {
        const rows = (team.data ?? []) as Record<string, unknown>[];
        const now = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
        setStaffOnSite(rows.filter((row) => row.status === 'present' || row.status === 'left' || row.status === 'absent').map((row) => ({
          employeeId: String(row.employee_id ?? ''),
          employeeName: String(row.employee_name ?? 'Unnamed employee'),
          status: row.status === 'left' ? 'left' : row.status === 'absent' ? row.shift_start && now < String(row.shift_start).slice(0, 5) ? 'shift_not_started' : 'absent' : 'present',
          punchIn: row.punch_in ? String(row.punch_in) : null,
          punchOut: row.punch_out ? String(row.punch_out) : null,
          shiftStart: row.shift_start ? String(row.shift_start) : null,
          shiftEnd: row.shift_end ? String(row.shift_end) : null,
        })));
      }

    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, [todayKey]);
  loadMetricsRef.current = loadMetrics;

  useEffect(() => {
    Animated.spring(entrance, {
      toValue: 1,
      damping: 19,
      stiffness: 125,
      mass: 0.8,
      useNativeDriver: true,
    }).start();
  }, [entrance]);

  useEffect(() => {
    void loadMetrics();
  }, [loadMetrics]);

  useEffect(() => {
    const channel = supabase.channel('mobile-admin-overview-play-sessions')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'play_sessions' }, () => {
        if (kidsRefreshTimer.current) clearTimeout(kidsRefreshTimer.current);
        kidsRefreshTimer.current = setTimeout(() => void loadMetrics(true), 300);
      })
      // Staff punching in or out updates Employees on site live.
      .on('postgres_changes', { event: '*', schema: 'public', table: 'attendance_logs' }, () => {
        if (kidsRefreshTimer.current) clearTimeout(kidsRefreshTimer.current);
        kidsRefreshTimer.current = setTimeout(() => void loadMetrics(true), 300);
      })
      .subscribe();
    const appState = AppState.addEventListener('change', state => { if (state === 'active') void loadMetrics(true); });
    return () => {
      if (kidsRefreshTimer.current) clearTimeout(kidsRefreshTimer.current);
      appState.remove();
      void supabase.removeChannel(channel);
    };
  }, [loadMetrics]);

  const entranceStyle = {
    opacity: entrance,
    transform: [{ translateY: entrance.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) }],
  };

  const signOut = async () => {
    setSigningOut(true);
    try {
      await onSignOut();
      setMoreOpen(false);
    } catch (error) {
      Alert.alert('Could not log out', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setSigningOut(false);
    }
  };

  const callParent = async (phone: string) => {
    const digits = phone.replace(/\D/g, '');
    if (!digits) { Alert.alert('Phone number unavailable', 'No parent phone number is recorded for this visit.'); return; }
    try { await Linking.openURL(`tel:${digits}`); }
    catch { Alert.alert('Could not open phone', 'This device could not open the phone dialer.'); }
  };

  const runKidSessionAction = async (kid: OnSiteKid, action: 'checkout' | 'extend', minutes?: 30 | 60) => {
    setBusyKidSessionId(kid.session_id);
    setKidActionMenu(null);
    setKidExtendMenu(null);
    try {
      if (action === 'checkout') {
        const { error } = await supabase.rpc('checkout_session', { p_session_id: kid.session_id });
        if (error) throw error;
      } else {
        await extendSessionTime(kid.session_id, minutes!);
      }
      await loadMetrics(true);
      if (action === 'extend') {
        Alert.alert('Time extended', `${minutes === 60 ? '1 hour' : '30 minutes'} added for ${kid.child_name}.`);
      }
    } catch (cause) {
      Alert.alert('Couldn’t update this visit', cause instanceof Error ? cause.message : 'Please refresh and try again.');
      await loadMetrics(true);
    } finally {
      setBusyKidSessionId(null);
    }
  };

  const confirmKidCheckout = (kid: OnSiteKid) => {
    setKidActionMenu(null);
    confirm('Check out child?', `End ${kid.child_name}’s visit now.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Check out', style: 'destructive', onPress: () => void runKidSessionAction(kid, 'checkout') },
    ]);
  };

  const messageParent = async (phone: string, parentName: string, childName: string, event: MessageTemplateEvent = 'customer_contact', checkoutTime?: string | null) => {
    if (!phone) { Alert.alert('Phone number unavailable', 'No parent phone number is recorded for this visit.'); return; }
    setMessageDraft({ phone, title: `Message ${parentName}`, event, values: { parent_name: parentName, child_name: childName, checkout_time: checkoutTime ? localClock(checkoutTime) : '', business_name: 'QureoCity' }, initialMessage: event === 'child_checkout_push' ? 'Hi {{parent_name}}! This is {{business_name}} — {{child_name}} has finished today’s visit. Let us know if you need anything.' : 'Hi {{parent_name}}! This is {{business_name}}. I’m reaching out about {{child_name}}’s visit. How can we help?' });
  };

  const confirmOverviewPunch = (staff: StaffDetail) => {
    const punchOut = staff.status === 'present';
    const verb = punchOut ? 'Punch out' : 'Punch in';
    confirm(verb + '?', staff.employeeName, [
      { text: 'Cancel', style: 'cancel' },
      { text: verb, onPress: async () => {
        setOverviewPunch(staff.employeeId);
        try {
          const { error } = await supabase.rpc(punchOut ? 'admin_force_punch_out' : 'admin_force_punch_in', { p_employee_id: staff.employeeId });
          if (error) Alert.alert('Could not update attendance', error.message);
          else await loadMetrics(true);
        } finally { setOverviewPunch(null); }
      } },
    ]);
  };

  const [notifyTarget, setNotifyTarget] = useState<StaffDetail | null>(null);
  const [notifyTopic, setNotifyTopic] = useState('General');
  const [notifyMessage, setNotifyMessage] = useState('');
  const notifyTopics = ['Attendance', 'Shift timings', 'Child on site', 'Your request', 'General'];

  const confirmStaffNotification = (employee: StaffDetail) => {
    setNotifyTopic('General');
    setNotifyMessage('');
    setNotifyTarget(employee);
  };

  const sendStaffNotification = async () => {
    if (!notifyTarget || !notifyMessage.trim()) return;
    setNotifyingEmployeeId(notifyTarget.employeeId);
    try {
      const { data, error } = await supabase.functions.invoke('mobile-admin-notify', {
        body: { employee_id: notifyTarget.employeeId, title: notifyTopic, message: notifyMessage.trim() },
      });
      if (error || data?.error) {
        Alert.alert('Could not notify staff', data?.error ?? error?.message ?? 'Please try again.');
        return;
      }
      setNotifyTarget(null);
      Alert.alert('Alert saved', data?.sent ? 'Saved to the employee inbox and sent for push delivery.' : 'Saved to the employee inbox.');
    } catch {
      Alert.alert('Could not notify staff', 'Please check your connection and try again.');
    } finally {
      setNotifyingEmployeeId(null);
    }
  };

  const navigate = useCallback((view: AdminView) => {
    if (view !== activeView) navigationHistory.current.push(activeView);
    setMoreOpen(false);
    setActiveView(view);
    setOpenPartyAvailability(false);
    setSearchOpen(false);
    setCustomerReturnDay(null);
    if (view !== 'staff') setStaffSearchSeed(undefined);
    if (view !== 'customers') { setCustomerSearchSeed(''); setCustomerIdSeed(undefined); setCustomerChildSeed(undefined); }
    if (view === 'overview') void loadMetrics(true);
  }, [activeView, loadMetrics]);
  const kidsSection = useRef<ComponentRef<typeof View>>(null);
  const staffSection = useRef<ComponentRef<typeof View>>(null);
  const widgetTarget = useRef<{section: 'kids' | 'staff' | 'top'; until: number} | null>(null);
  const alignWidgetSection = useCallback(() => {
    const target = widgetTarget.current;
    const scroll = overviewScroll.current;
    if (!target || !scroll || Date.now() > target.until) return;
    if (target.section === 'top') {
      scroll.scrollTo({y: 0, animated: false});
      return;
    }
    const section = target.section === 'kids' ? kidsSection.current : staffSection.current;
    const content = scroll.getInnerViewRef();
    if (!section || !content) return;
    section.measureLayout(content, (_, y) => {
      if (widgetTarget.current === target && overviewScroll.current === scroll) {
        scroll.scrollTo({y: Math.max(0, y - 12), animated: false});
      }
    });
  }, []);
  useWidgetLink('admin', (_, list) => {
    // The cards above the lists animate as data arrives. Follow their layout
    // briefly, and hand control back immediately when the user starts scrolling.
    widgetTarget.current = {section: list ?? 'top', until: Date.now() + 3000};
    setDetailKind(null);
    setEstimatedRevenueOpen(false);
    setAnalyticsVisible(false);
    navigate('overview');
    requestAnimationFrame(alignWidgetSection);
  });
  useEffect(() => {
    if (activeView === 'overview' && !analyticsVisible) alignWidgetSection();
    else widgetTarget.current = null;
  }, [activeView, analyticsVisible, alignWidgetSection]);
  const goBack = useCallback(() => {
    const previous = navigationHistory.current.pop() ?? 'overview';
    setMoreOpen(false);
    setActiveView(previous);
    setOpenPartyAvailability(false);
    setCustomerReturnDay(null);
    if (previous !== 'staff') setStaffSearchSeed(undefined);
    if (previous !== 'customers') { setCustomerSearchSeed(''); setCustomerIdSeed(undefined); setCustomerChildSeed(undefined); }
    if (previous === 'overview') void loadMetrics(true);
  }, [loadMetrics]);

  const returnStaffToDailyLog = () => {
    if (!staffDailyLogReturn) return;
    const destination = staffDailyLogReturn;
    if (destination.pushedHistoryEntry && navigationHistory.current[navigationHistory.current.length - 1] === destination.view) {
      navigationHistory.current.pop();
    }
    setStaffDailyLogReturn(null);
    setStaffSearchSeed(undefined);
    setSearchOpenSequence(value => value + 1);
    setActiveView(destination.view);
    openDailyLog(destination.day, 'staff');
  };

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (searchOpen) { setSearchOpen(false); return true; }
      if (moreOpen) { setMoreOpen(false); return true; }
      if (detailKind !== null) { setDetailKind(null); return true; }
      if (activeView !== 'overview') { goBack(); return true; }
      if (analyticsVisible) { returnToOverview(); return true; }
      return false;
    });
    return () => subscription.remove();
  }, [activeView, analyticsVisible, detailKind, goBack, moreOpen, returnToOverview, searchOpen]);

  const themedDirectory = activeView === 'staff' || activeView === 'customers' || activeView === 'plans';
  let secondaryScreen: ReactNode = null;
  if (activeView === 'requests') secondaryScreen = <AdminRequests onBack={goBack} onOpenSettings={() => navigate('settings')} />;
  else if (activeView === 'customers') secondaryScreen = <AdminCustomers key={searchOpenSequence} initialQuery={customerSearchSeed} initialCustomerId={customerIdSeed} initialChildId={customerChildSeed} initialCheckIn={customerCheckInSeed} onInitialCheckInHandled={() => setCustomerCheckInSeed(false)} onBack={goBack} onMembershipChanged={() => void loadMetrics(true)}
    onCloseProfile={customerReturnDay ? () => {
      goBack();
      openDailyLog(customerReturnDay);
    } : undefined} />;
  else if (activeView === 'plans') secondaryScreen = <AdminPlans onBack={goBack} initialAvailabilityOpen={openPartyAvailability} />;
  else if (activeView === 'staff') secondaryScreen = <AdminStaff key={searchOpenSequence} initialEmployeeId={staffSearchSeed} onBackToDailyLog={staffDailyLogReturn ? returnStaffToDailyLog : undefined} onNotify={(id, name) => confirmStaffNotification({ employeeId: id, employeeName: name, status: 'off', punchIn: null, punchOut: null, shiftStart: null, shiftEnd: null })} />;
  else if (activeView === 'settings') secondaryScreen = <AdminSettings onBack={goBack} onSignOut={signOut} />;
  else if (activeView === 'help') secondaryScreen = <AdminHelp embedded onBack={goBack} />;
  else if (activeView === 'leave') secondaryScreen = <AdminLeaveRequests onBack={goBack} />;
  else if (activeView === 'parties') secondaryScreen = <AdminParties embedded backLabel="Overview" onBack={goBack} />;
  else if (activeView === 'expiry') secondaryScreen = <AdminExpiryAlerts fontsLoaded={analyticsFontsLoaded} />;
  else if (activeView === 'birthdays') secondaryScreen = <AdminBirthdays fontsLoaded={analyticsFontsLoaded} />;
  else if (activeView === 'history') secondaryScreen = <AdminRequestHistory />;
  else if (activeView === 'activity') secondaryScreen = <AdminTodayActivity fontsLoaded={analyticsFontsLoaded} />;

  const notificationsActive = activeView === 'activity' || activeView === 'history' || activeView === 'birthdays' || activeView === 'expiry';
  // Help is a full themed page like Settings: no brand bar above it.
  const settingsActive = activeView === 'settings' || activeView === 'help' || activeView === 'parties';
  const themedView = activeView === 'overview' || themedDirectory || notificationsActive || settingsActive;
  const moreItems: { label: string; icon: IconName; view?: AdminView; action?: 'signOut' }[] = [
    { label: 'Settings', icon: 'settings', view: 'settings' },
    { label: 'Log out', icon: 'logout', action: 'signOut' },
    { label: 'Help', icon: 'help', view: 'help' },
  ];

  const moreDropdown = moreMenuAnimation.visible ? (
    <>
      <Pressable pointerEvents={moreOpen ? "auto" : "none"} accessibilityRole="button" accessibilityLabel="Close more menu" onPress={() => setMoreOpen(false)} style={styles.menuBackdrop} />
      <Animated.View pointerEvents={moreOpen ? "auto" : "none"} accessibilityViewIsModal={moreOpen} accessibilityElementsHidden={!moreOpen}
        importantForAccessibility={moreOpen ? "auto" : "no-hide-descendants"} style={[styles.moreMenu, morePosition, moreMenuAnimation.style, { backgroundColor: palette.surface, borderColor: palette.outline }]}>
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.moreMenuContent}>
          {moreItems.map((item) => (
            <Pressable key={item.label} accessibilityRole="button" onPress={() => {
              if (item.action === 'signOut') {
                confirm('Log out?', 'You will need your credentials to log in again.', [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Log out', style: 'destructive', onPress: () => void signOut() },
                ]);
              } else if (item.view) navigate(item.view);
            }} disabled={item.action === 'signOut' && signingOut}
              style={({ pressed }) => [styles.moreMenuItem, pressed && { backgroundColor: palette.surfaceHigh }]}>
              <Icon name={item.icon} size={17} color={item.action === 'signOut' ? palette.crimson : palette.textMuted} />
              <Text style={[styles.moreMenuLabel, analyticsFontsLoaded && styles.instrument,
                { color: item.action === 'signOut' ? palette.crimson : palette.text }]}>
                {item.action === 'signOut' && signingOut ? 'Logging out...' : item.label}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      </Animated.View>
    </>
  ) : null;

  const bottomNavigation = (
      <AdminNavBar selected={activeView === 'overview' || activeView === 'customers' || activeView === 'plans' || activeView === 'staff' ? activeView : undefined}
        onNavigate={destination => {
          if (destination === 'overview') returnToOverview();
          navigate(destination);
        }} />
  );

  const notificationTrigger = (
    <Pressable accessibilityRole="button" accessibilityLabel="Notifications"
      style={styles.overviewIconButton} onPress={() => navigate('activity')}>
      <Icon name="bell" size={22} color={palette.text} />
    </Pressable>
  );

  const openMoreDropdown = () => {
    if (moreOpen) {
      setMoreOpen(false);
      return;
    }
    searchContainer.current?.measureInWindow((rootX, rootY, rootWidth, rootHeight) => {
      moreAnchor.current?.measureInWindow((x, y, anchorWidth, anchorHeight) => {
        const top = Math.max(0, y - rootY + anchorHeight + 4);
        setMorePosition({
          top,
          right: Math.max(12, rootX + rootWidth - x - anchorWidth),
          maxHeight: Math.max(44, Math.min(420, rootHeight - top - 12)),
        });
        setMoreOpen(true);
      });
    });
  };

  const moreTrigger = (
    <View ref={moreAnchor} collapsable={false}>
      <Pressable accessibilityRole="button" accessibilityLabel="More admin tools" accessibilityState={{ expanded: moreOpen }}
        onPress={openMoreDropdown} style={styles.overviewIconButton}>
        <View style={styles.verticalDots}><Icon name="more" size={19} color={palette.text} /></View>
      </Pressable>
    </View>
  );

  const searchTrigger = (
    <View ref={searchAnchor} collapsable={false}>
      <Pressable accessibilityRole="button" accessibilityLabel="Global search" accessibilityState={{ expanded: searchOpen }}
        onPress={() => setSearchOpen(true)} style={styles.overviewIconButton}>
        <Icon name="search" size={22} color={palette.text} />
      </Pressable>
    </View>
  );

  const searchDestinations = [
    { key: 'overview', label: 'Home', icon: 'overview', keywords: 'dashboard', open: () => {
      returnToOverview();
      navigate('overview');
    } },
    { key: 'analytics', label: 'Analytics', icon: 'overview', keywords: 'reports check-in breakdown revenue', open: () => {
      navigate('overview');
      openAnalytics();
    } },
    { key: 'dailyLog', label: 'Daily Log', icon: 'calendar', keywords: 'check-ins attendance punches', open: () => openDailyLog(todayKey) },
    { key: 'staff', label: 'Staff', icon: 'staff', keywords: 'team employees attendance', open: () => {
      setStaffSearchSeed(undefined);
      setSearchOpenSequence(value => value + 1);
      navigate('staff');
    } },
    { key: 'partyAvailability', label: 'Party booking availability', icon: 'calendar', open: () => {
      navigate('plans');
      setOpenPartyAvailability(true);
    } },
    { key: 'activity', label: 'Today’s activity', icon: 'clock', keywords: 'check-ins check-outs requests notifications log', open: () => navigate('activity') },
    { key: 'history', label: 'Review history', icon: 'history', keywords: 'action decisions', open: () => navigate('history') },
    { key: 'birthdays', label: 'Upcoming birthdays', icon: 'cake', open: () => navigate('birthdays') },
    { key: 'expiry', label: 'Membership expiry', icon: 'hourglass', open: () => navigate('expiry') },
    { key: 'customers', label: 'Customers', icon: 'customers', open: () => {
      setCustomerSearchSeed('');
      setCustomerIdSeed(undefined);
      setCustomerChildSeed(undefined);
      setSearchOpenSequence(value => value + 1);
      navigate('customers');
    } },
    { key: 'plans', label: 'Plans', icon: 'plans', open: () => navigate('plans') },
    { key: 'requests', label: 'Registration inbox', icon: 'requests', open: () => navigate('requests') },
    { key: 'leave', label: 'Leave requests', icon: 'clock', open: () => navigate('leave') },
    { key: 'parties', label: 'Parties', icon: 'party', open: () => navigate('parties') },
    ...moreItems.flatMap(({ label, icon, view }) => view ? [{ key: view, label, icon, open: () => navigate(view) }] : []),
  ] satisfies ComponentProps<typeof AdminGlobalSearch>['destinations'];

  const globalSearch = (
    <AdminGlobalSearch visible={searchOpen} anchor={searchAnchor} logo={searchLogo} container={searchContainer}
        destinations={searchDestinations} fontsLoaded={analyticsFontsLoaded} onClose={() => setSearchOpen(false)}
        onOpenCustomer={target => {
          setCustomerCheckInSeed(false);
          setCustomerSearchSeed(target.phone);
          setCustomerIdSeed(target.customerId);
          setCustomerChildSeed(target.childId);
          setSearchOpenSequence(value => value + 1);
          navigate('customers');
        }}
        onCheckInCustomer={target => {
          setCustomerSearchSeed(target.phone);
          setCustomerIdSeed(target.customerId);
          setCustomerChildSeed(target.childId);
          setCustomerCheckInSeed(true);
          setSearchOpenSequence(value => value + 1);
          navigate('customers');
        }}
        onCheckOutKid={kid => confirmKidCheckout(kidsOnSite.find(row => row.session_id === kid.session_id) ?? kid as OnSiteKid)}
        onOpenEmployee={id => {
          setStaffSearchSeed(id);
          setSearchOpenSequence(value => value + 1);
          navigate('staff');
        }} />
  );

  return (
    <SafeAreaView edges={['top', 'bottom']} style={[styles.root, themedView && overviewPalette.root]}>
      <View ref={searchContainer} collapsable={false} style={StyleSheet.absoluteFill} pointerEvents="none" />
      <StatusBar barStyle={themedView && palette.mode === 'dark' ? 'light-content' : 'dark-content'} />
      {estimatedRevenueMounted ? (
        <AdminEstimatedRevenue visible={estimatedRevenueOpen} today={todayKey} fontLoaded={analyticsFontsLoaded} onClose={() => setEstimatedRevenueOpen(false)} />
      ) : null}
      <NativeMessageComposer open={Boolean(messageDraft)} onClose={() => setMessageDraft(null)} title={messageDraft?.title ?? 'Message family'} phone={messageDraft?.phone ?? ''} event={messageDraft?.event ?? 'customer_contact'} values={messageDraft?.values ?? {}} initialMessage={messageDraft?.initialMessage ?? ''} canManageTemplates />
      {activeView === 'overview' ? <ScrollView
        removeClippedSubviews={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.scrollContent, styles.overviewScroll, { paddingHorizontal: compact ? 21 : 24 }]}
        showsVerticalScrollIndicator={false}
        ref={overviewScroll}
        onScrollBeginDrag={() => { widgetTarget.current = null; }}
        onContentSizeChange={alignWidgetSection}
      >
        <Animated.View style={[styles.content, entranceStyle]}>
          <View style={[styles.topBar, styles.overviewTopBar]}>
            <View style={styles.analyticsBrand}>
              <AdminBrandLogo frameRef={searchLogo} style={styles.overviewLogoAlignment} />
              {analyticsVisible ? <Text accessibilityRole="header" style={[styles.analyticsTitle, overviewPalette.text, analyticsFontsLoaded && styles.lexend]}>Analytics</Text> : null}
            </View>
            {analyticsVisible ? null : (
              <View style={styles.topActions}>
                {searchTrigger}
                {notificationTrigger}
                {moreTrigger}
              </View>
            )}
          </View>
          {loadError ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => void loadMetrics(true)}
              style={({ pressed }) => [styles.loadError, pressed && styles.pressed]}
            >
              <Text style={styles.loadErrorTitle}>Dashboard data didn’t load</Text>
              <Text style={styles.loadErrorBody}>Tap to try again. You can still use the workspace.</Text>
            </Pressable>
          ) : null}

          {analyticsVisible ? (
            <View style={styles.monthSwitcher}>
              <Pressable accessibilityRole="button" accessibilityLabel="Previous month" hitSlop={10}
                onPress={() => shiftAnalyticsMonth(-1)}
                style={({ pressed }) => [styles.monthArrow, { borderColor: palette.outline }, pressed && styles.pressed]}>
                <Icon name="chevronLeft" size={18} color={palette.text} />
              </Pressable>
              <FadeSwap swapKey={analyticsMonth} direction={analyticsMonthDirection} style={styles.monthLabelWrap}>
                <Text accessibilityRole="header" accessibilityLiveRegion="polite" numberOfLines={1}
                  style={[styles.monthLabel, overviewPalette.text, analyticsFontsLoaded && styles.lexend]}>{analyticsMonthLabel}</Text>
              </FadeSwap>
              <Pressable accessibilityRole="button" accessibilityLabel="Next month" hitSlop={10}
                accessibilityState={{ disabled: analyticsMonth >= currentMonth }}
                disabled={analyticsMonth >= currentMonth} onPress={() => shiftAnalyticsMonth(1)}
                style={({ pressed }) => [styles.monthArrow, { borderColor: palette.outline }, analyticsMonth >= currentMonth && styles.monthArrowDisabled, pressed && styles.pressed]}>
                <Icon name="chevronRight" size={18} color={palette.text} />
              </Pressable>
            </View>
          ) : null}
          <FadeSwap swapKey={analyticsVisible ? analyticsMonth : 'overview'} direction={analyticsVisible ? analyticsMonthDirection : 0}>
            <AdminCheckinChart today={todayKey} todayCount={metrics.today} history={history}
              analytics={analyticsVisible} showBars={analyticsVisible} period={analyticsPeriod} periodLabel={analyticsMonthLabel}
              onOpenAnalytics={openAnalytics} onOpenDailyLog={openDailyLog} />
          </FadeSwap>
          <Animated.View style={{ opacity: overviewModeFade, transform: [{ translateY: overviewModeFade.interpolate({ inputRange: [0, 1], outputRange: [analyticsVisible ? 24 : 16, 0] }) }] }}>
          {!analyticsVisible ? <>
          {/* The bleed keeps card shadows and swipes from being clipped while the deck's height eases. */}
          <AutoHeight duration={380} style={{ marginHorizontal: -16, marginBottom: -28 }} contentStyle={{ paddingHorizontal: 16, paddingBottom: 28 }}><NeedsAttentionDeck refreshSignal={overviewRefresh} onCountsChanged={() => void loadMetrics()} onOpenMessage={setMessageDraft} onOpenCustomer={child => {
            setCustomerSearchSeed(child.name);
            setCustomerIdSeed(undefined);
            setCustomerChildSeed(child.id);
            setSearchOpenSequence(value => value + 1);
            navigate('customers');
          }} /></AutoHeight>
          <UpcomingPartiesList parties={partyFeed.parties} palette={palette} mode="today" fontsLoaded={analyticsFontsLoaded} onOpenAll={() => navigate('parties')} />
          <View ref={kidsSection} collapsable={false} onLayout={alignWidgetSection} style={styles.employeeSection}>
            <View style={styles.webPanelHeader}>
              <Text accessibilityRole="header" style={[styles.employeeHeading, overviewPalette.text, analyticsFontsLoaded && styles.lexend]}>Kids On Site</Text>
              <Text style={[styles.employeeTime, overviewPalette.muted, analyticsFontsLoaded && styles.instrument]}>{kidsOnSite.length} {kidsOnSite.length === 1 ? 'child' : 'children'}</Text>
            </View>
            <AutoHeight contentStyle={{ gap: 10 }}>
            {kidsOnSite.map(kid => {
              const endLabel = kid.end_time ? ` · Due out ${localClock(kid.end_time)}` : '';
              return (
                <View key={kid.session_id} style={styles.employeeRow}>
                  <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: palette.emerald }} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={1} style={[styles.employeeName, overviewPalette.text, analyticsFontsLoaded && styles.lexend]}>{kid.child_name}</Text>
                    <Text numberOfLines={1} style={[styles.employeeTime, overviewPalette.muted, analyticsFontsLoaded && styles.instrument]}>{kid.parent_name}{endLabel}</Text>
                  </View>
                  {kid.end_time ? <VisitTimer start={kid.start_time} end={kid.end_time} now={clockNow} fontLoaded={analyticsFontsLoaded} /> : null}
                  <Pressable accessibilityRole="button" accessibilityLabel={`Actions for ${kid.child_name}`}
                    disabled={busyKidSessionId === kid.session_id}
                    onPress={() => setKidActionMenu(kid)} style={{ padding: 10 }}>
                    {busyKidSessionId === kid.session_id ? <ActivityIndicator size="small" color={palette.primary} /> : <View style={{ transform: [{ rotate: '90deg' }] }}><Icon name="more" size={22} color={palette.text} /></View>}
                  </Pressable>
                </View>
              );
            })}
            {kidsOnSite.length === 0 ? <Text style={[styles.employeeTime, overviewPalette.muted, analyticsFontsLoaded && styles.instrument]}>{loading ? 'Loading kids on site…' : 'No kids with an active session'}</Text> : null}
            </AutoHeight>
          </View>
          <AutoHeight>{metrics.sessions ? <ReviewRow icon="check" label="Check-in confirmations" detail="Sessions needing confirmation" value={metrics.sessions} onPress={() => navigate('requests')} /> : null}</AutoHeight>
          <View ref={staffSection} collapsable={false} onLayout={alignWidgetSection} style={styles.employeeSection}>
            <View style={styles.webPanelHeader}>
              <Text accessibilityRole="header" style={[styles.employeeHeading, overviewPalette.text, analyticsFontsLoaded && styles.lexend]}>Employees On Site</Text>
              <Pressable accessibilityRole="button" onPress={() => { setStaffSearchSeed(undefined); navigate('staff'); }}
                style={[styles.overviewModeButton, palette.mode === 'light' && { backgroundColor: palette.primary, borderRadius: 99 }]}>
                <Text style={[styles.employeeViewAll, analyticsFontsLoaded && styles.instrument]}>View All</Text>
              </Pressable>
            </View>
            <AutoHeight contentStyle={{ gap: 10 }}>
            {staffOnSite.map(staff => (
              <View key={staff.employeeId} style={styles.employeeRow}>
                <View accessibilityLabel={staff.status.replaceAll('_', ' ')} style={{ width: 8, height: 8, borderRadius: 4,
                  backgroundColor: staff.status === 'present' ? palette.emerald : staff.status === 'absent' ? palette.crimson : staff.status === 'shift_not_started' ? '#818CF8' : palette.textMuted }} />

                <View style={{ flex: 1 }}>
                  <Text numberOfLines={1} style={[styles.employeeName, overviewPalette.text, analyticsFontsLoaded && styles.lexend]}>{staff.employeeName}</Text>
                  <Text style={[styles.employeeTime, overviewPalette.muted, analyticsFontsLoaded && styles.instrument]}>{(staff.status === 'absent' || staff.status === 'shift_not_started')
                    ? (staff.shiftStart ? 'Shift ' + staff.shiftStart.slice(0, 5) + ' · ' : '') + (staff.status === 'shift_not_started' ? 'Scheduled' : 'No punch')
                    : 'In ' + localClock(staff.punchIn) + (staff.status === 'left' && staff.punchOut ? ' · Left ' + localClock(staff.punchOut) : '')}</Text>
                </View>
                <Pressable accessibilityRole="button" accessibilityLabel={'Actions for ' + staff.employeeName}
                  onPress={() => setStaffActionMenu(staff)} style={{ padding: 10 }}>
                  <View style={{ transform: [{ rotate: '90deg' }] }}><Icon name="more" size={22} color={palette.text} /></View>
                </Pressable>
              </View>
            ))}
            {staffOnSite.length === 0 ? <Text style={[styles.employeeTime, overviewPalette.muted, analyticsFontsLoaded && styles.instrument]}>{loading ? 'Loading attendance…' : 'No staff on site'}</Text> : null}
            </AutoHeight>
          </View>
          </> : <>
          <FadeSwap swapKey={analyticsMonth} direction={analyticsMonthDirection}>
          <StaggeredEntrance index={1}>
          <CheckinBreakdown counts={analytics?.counts ?? null}
            estimate={analytics?.revenue ?? null}
            loading={!analytics} periodLabel={analyticsMonthLabel}
            palette={palette} fontLoaded={analyticsFontsLoaded} />
          </StaggeredEntrance>

          <StaggeredEntrance index={3}>
          <View style={styles.analyticsSection}>
            <Text accessibilityRole="header" style={[styles.analyticsHeading, overviewPalette.text, analyticsFontsLoaded && styles.lexend]}>Business Metrics</Text>
            <View style={styles.webMonthlyGrid}>
              {([
                { label: 'Estimated Revenue', value: rangeRevenueTotal != null ? formatRevenue(rangeRevenueTotal) : '—', detail: missingRevenuePrices(rangeRevenue) ? 'Some prices missing' : analyticsMonthLabel, icon: 'plans', color: '#34D399' },
                { label: 'Members Checked In', value: analytics?.members?.toLocaleString('en-IN') ?? '—', detail: 'Unique members this month', icon: 'plans', color: '#FEC700' },
                { label: 'Peak Capacity', value: analytics?.venue?.peakPeriod ?? '—', detail: analytics?.venue?.peakPeriod ? `${analytics.venue.peakCheckins} check-ins · IST` : 'Busiest hour · IST', icon: 'staff', color: '#FCD34D' },
                { label: 'Avg Stay', value: formatStay(analytics?.venue?.avgMinutes), detail: 'Completed visits', icon: 'clock', color: '#A5B4FC' },
              ] as const).map(metric => {
                const isRevenue = metric.label === 'Estimated Revenue';
                const Tile = isRevenue ? Pressable : View;
                return (
                  <Tile key={metric.label}
                    accessibilityRole={isRevenue ? 'button' : undefined}
                    accessibilityHint={isRevenue ? 'Opens the revenue calendar and breakdown' : undefined}
                    onPress={isRevenue ? () => setEstimatedRevenueOpen(true) : undefined}
                    style={[styles.businessTile, { backgroundColor: palette.surfaceLow, borderColor: palette.outline }]}>
                    <View style={styles.businessTileHeader}>
                      <Text style={[overviewPalette.muted, analyticsFontsLoaded && styles.instrument]}>{metric.label}</Text>
                      <Icon name={isRevenue ? 'chevronRight' : metric.icon} color={metric.color} size={18} />
                    </View>
                    <FadeSwap swapKey={`${analyticsMonth}-${metric.value}`}>
                      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.65} style={[styles.businessValue, overviewPalette.text, analyticsFontsLoaded && styles.lexend]}>{metric.value}</Text>
                    </FadeSwap>
                    <Text style={[styles.businessDetail, overviewPalette.muted, analyticsFontsLoaded && styles.instrument]}>{metric.detail}</Text>
                  </Tile>
                );
              })}
            </View>
          </View>
          </StaggeredEntrance>
          </FadeSwap>
          <Pressable accessibilityRole="button" onPress={returnToOverview} style={[styles.analyticsBack, { borderColor: palette.outline }]}>
            <Svg width={18} height={18} viewBox="0 0 24 24">
              <Path d="M 6 15 L 12 9 L 18 15" fill="none" stroke={palette.text} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
            </Svg>
            <Text style={[{ color: palette.text }, analyticsFontsLoaded && styles.instrument]}>Back to Overview</Text>
          </Pressable>
          </>}
          </Animated.View>
        </Animated.View>
      </ScrollView> : (
        <View style={styles.secondaryLayout}>
          {notificationsActive ? <View style={styles.notificationsHeader}>
            <View style={styles.notificationsTitleRow}>
              <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={goBack} hitSlop={8}>
                <Icon name="chevronLeft" size={24} color={palette.text} />
              </Pressable>
              <Text accessibilityRole="header" style={[styles.employeeHeading, overviewPalette.text, analyticsFontsLoaded && styles.lexend]}>Notifications</Text>
            </View>
            <NotificationTabs selected={activeView === 'history' || activeView === 'birthdays' || activeView === 'expiry' ? activeView : 'activity'}
              onSelect={setActiveView} palette={palette} fontLoaded={analyticsFontsLoaded} />
          </View> : settingsActive ? null : <View style={[styles.topBar, styles.secondaryTopBar]}>
            <AdminBrandLogo frameRef={searchLogo} style={styles.overviewLogoAlignment} />
            <View style={styles.topActions}>
              {searchTrigger}
              {notificationTrigger}
              {moreTrigger}
            </View>
          </View>}
          <FadeSwap swapKey={['activity', 'history', 'birthdays', 'expiry'].includes(activeView) ? activeView : 'screen'}
            direction={['activity', 'history', 'birthdays', 'expiry'].includes(activeView) ? 1 : 0}
            style={[styles.secondaryScreen, activeView === 'customers' && styles.customerSecondaryScreen]}>{secondaryScreen}</FadeSwap>
        </View>
      )}

      {notifyTarget ? <Modal visible animationType="slide" onRequestClose={() => { if (!notifyingEmployeeId) setNotifyTarget(null); }}>
        <SafeAreaView style={{ flex: 1, backgroundColor: palette.bg }}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20, gap: 12 }}>
            <Text style={{ color: palette.text, fontSize: 20, fontWeight: '800' }}>Notify {notifyTarget.employeeName}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
              {notifyTopics.map(topic => <Pressable key={topic} accessibilityRole="radio"
                accessibilityState={{ checked: topic === notifyTopic }} onPress={() => setNotifyTopic(topic)}>
                <Text style={{ color: topic === notifyTopic ? palette.primary : palette.text, padding: 8 }}>{topic}</Text>
              </Pressable>)}
            </View>
            <TextInput accessibilityLabel="Employee alert message" placeholder="Explain what the employee should review"
              placeholderTextColor={palette.textMuted} multiline maxLength={500} value={notifyMessage} onChangeText={setNotifyMessage}
              style={{ backgroundColor: palette.surface, color: palette.text, padding: 12, borderRadius: 10, minHeight: 80 }} />
            <Pressable accessibilityRole="button" disabled={!!notifyingEmployeeId || !notifyMessage.trim()} onPress={() => void sendStaffNotification()}>
              <Text style={{ color: palette.primary, paddingVertical: 8 }}>{notifyingEmployeeId ? 'Sending…' : 'Send alert'}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={!!notifyingEmployeeId} onPress={() => setNotifyTarget(null)}>
              <Text style={{ color: palette.text, paddingVertical: 8 }}>Cancel</Text>
            </Pressable>
          </ScrollView>
        </SafeAreaView>
      </Modal> : null}
      <Modal visible={staffActionMenu !== null} transparent animationType="fade" onRequestClose={() => setStaffActionMenu(null)}>
        <View style={styles.staffActionsOverlay}>
          <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={() => setStaffActionMenu(null)} />
          {staffActionMenu ? <View accessibilityViewIsModal style={[styles.staffActionsPanel, {
            backgroundColor: palette.mode === 'dark' ? palette.bg : palette.surface, borderColor: palette.outline,
          }]}>
            <View style={styles.staffActionsHeader}>
              <Text accessibilityRole="header" style={[styles.staffActionsTitle, analyticsFontsLoaded && styles.lexend,
                { color: palette.text }]}>{staffActionMenu.employeeName}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Close staff actions"
                onPress={() => setStaffActionMenu(null)} style={styles.staffActionsClose}>
                <Icon name="close" size={20} color={palette.text} />
              </Pressable>
            </View>
            <Pressable accessibilityRole="button" style={({ pressed }) => [styles.staffActionsRow, pressed && { backgroundColor: palette.surfaceHigh }]} onPress={() => {
              confirmStaffNotification(staffActionMenu);
              setStaffActionMenu(null);
            }}>
              <Icon name="bell" size={18} color={palette.text} />
              <Text style={[styles.staffActionsLabel, analyticsFontsLoaded && styles.instrument, { color: palette.text }]}>Notify</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={overviewPunch !== null}
              style={({ pressed }) => [styles.staffActionsRow, pressed && { backgroundColor: palette.surfaceHigh }]} onPress={() => {
                confirmOverviewPunch(staffActionMenu);
                setStaffActionMenu(null);
              }}>
              <Icon name="workClock" size={18} color={staffActionMenu.status === 'present' ? palette.crimson : palette.emerald} />
              <Text style={[styles.staffActionsLabel, analyticsFontsLoaded && styles.instrument,
                { color: staffActionMenu.status === 'present' ? palette.crimson : palette.emerald }]}>
                {staffActionMenu.status === 'present' ? 'Punch out' : 'Punch in'}
              </Text>
            </Pressable>
          </View> : null}
        </View>
      </Modal>
      <Modal visible={dailyLogDay !== null} animationType="slide" presentationStyle="fullScreen" onRequestClose={() => setDailyLogDay(null)}>
        {dailyLogDay ? <AdminCheckinActivity initialDay={dailyLogDay} initialFilter={dailyLogFilter}
          onVisitChanged={() => void loadMetrics(true)}
          onClose={() => setDailyLogDay(null)}
          onOpenCustomer={(customerId, childId, phone, day) => {
            setDailyLogDay(null);
            setCustomerSearchSeed(phone);
            setCustomerIdSeed(customerId);
            setCustomerChildSeed(childId);
            setSearchOpenSequence(value => value + 1);
            navigate('customers');
            setCustomerReturnDay(day);
          }}
          onOpenEmployee={(employeeId, day) => {
            setStaffDailyLogReturn({ day, view: activeView, pushedHistoryEntry: activeView !== 'staff' });
            setDailyLogDay(null);
            setStaffSearchSeed(employeeId);
            setSearchOpenSequence(value => value + 1);
            navigate('staff');
          }}
          onNavigate={destination => {
            setDailyLogDay(null);
            if (destination === 'overview') returnToOverview();
            navigate(destination);
          }} /> : null}
      </Modal>

      <Modal visible={kidActionMenu !== null} transparent animationType="fade" onRequestClose={() => setKidActionMenu(null)}>
        <View style={styles.staffActionsOverlay}>
          <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={() => setKidActionMenu(null)} />
          {kidActionMenu ? <View accessibilityViewIsModal style={[styles.staffActionsPanel, { backgroundColor: palette.surface, borderColor: palette.outline }]}>
            <View style={styles.staffActionsHeader}>
              <Text accessibilityRole="header" style={[styles.staffActionsTitle, analyticsFontsLoaded && styles.lexend, { color: palette.text }]}>{kidActionMenu.child_name}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Close actions" onPress={() => setKidActionMenu(null)} style={styles.staffActionsClose}>
                <Icon name="close" size={20} color={palette.textMuted} />
              </Pressable>
            </View>
            {kidActionMenu.visit_type !== 'special' && kidActionMenu.end_time ? <Pressable accessibilityRole="button"
              style={({ pressed }) => [styles.staffActionsRow, pressed && { backgroundColor: palette.surfaceHigh }]}
              onPress={() => { setKidExtendMenu(kidActionMenu); setKidActionMenu(null); }}>
              <Icon name="clock" size={22} strokeWidth={2.2} color={palette.primary} />
              <Text style={[styles.staffActionsLabel, analyticsFontsLoaded && styles.instrument, { color: palette.text }]}>Extend time</Text>
            </Pressable> : null}
            <Pressable accessibilityRole="button"
              style={({ pressed }) => [styles.staffActionsRow, pressed && { backgroundColor: palette.surfaceHigh }]}
              onPress={() => confirmKidCheckout(kidActionMenu)}>
              <Icon name="check" size={18} color={palette.crimson} />
              <Text style={[styles.staffActionsLabel, analyticsFontsLoaded && styles.instrument, { color: palette.crimson }]}>Check out</Text>
            </Pressable>
          </View> : null}
        </View>
      </Modal>

      <Modal visible={kidExtendMenu !== null} transparent animationType="fade" onRequestClose={() => setKidExtendMenu(null)}>
        <View style={styles.staffActionsOverlay}>
          <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={() => setKidExtendMenu(null)} />
          {kidExtendMenu ? <View accessibilityViewIsModal style={[styles.staffActionsPanel, { backgroundColor: palette.surface, borderColor: palette.outline }]}>
            <View style={styles.staffActionsHeader}>
              <Text accessibilityRole="header" style={[styles.staffActionsTitle, analyticsFontsLoaded && styles.lexend, { color: palette.text }]}>Extend {kidExtendMenu.child_name}’s time</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Close extension options" onPress={() => setKidExtendMenu(null)} style={styles.staffActionsClose}>
                <Icon name="close" size={20} color={palette.textMuted} />
              </Pressable>
            </View>
            {([30, 60] as const).map(minutes => <Pressable key={minutes} accessibilityRole="button"
              style={({ pressed }) => [styles.staffActionsRow, pressed && { backgroundColor: palette.surfaceHigh }]}
              onPress={() => void runKidSessionAction(kidExtendMenu, 'extend', minutes)}>
              <Icon name="clock" size={22} strokeWidth={2.2} color={palette.primary} />
              <Text style={[styles.staffActionsLabel, analyticsFontsLoaded && styles.instrument, { color: palette.text }]}>{minutes === 60 ? '1 hour' : '30 minutes'}</Text>
            </Pressable>)}
          </View> : null}
        </View>
      </Modal>

      <Modal visible={activeView === 'overview' && detailKind !== null} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => { if (!dismissConfirmation()) setDetailKind(null); }}>
        <View style={styles.detailSheet}>
          <View style={styles.detailHeader}>
            <View>
              <Text style={styles.sectionEyebrow}>ADMIN WORKSPACE</Text>
              <Text accessibilityRole="header" style={styles.detailTitle}>{detailKind === 'kids' ? 'Children on site' : detailKind === 'staff' ? 'Staff on site' : detailKind === 'checkins' ? detailVisitType === 'membership' ? 'Member check-ins' : detailVisitType === 'walk_in' ? 'Walk-in check-ins' : detailVisitType === 'special' ? 'Special event check-ins' : 'Today’s check-ins' : 'Pending requests'}</Text>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="Close details" onPress={() => setDetailKind(null)} style={styles.detailClose}><Text style={styles.detailCloseText}>Done</Text></Pressable>
          </View>
          {detailWarning ? <Text style={styles.detailWarning}>{detailWarning}</Text> : null}
          {detailLoading ? <ActivityIndicator color={C.plum} style={styles.detailLoader} /> : detailError ? (
            <Pressable accessibilityRole="button" onPress={() => detailKind && void openDetails(detailKind, detailVisitType)} style={styles.loadError}>
              <Text style={styles.loadErrorTitle}>Details didn’t load</Text>
              <Text style={styles.loadErrorBody}>{detailError} · Tap to retry.</Text>
            </Pressable>
          ) : detailItems.length === 0 ? <Text style={styles.detailEmpty}>Nothing to show right now.</Text> : (
            <ScrollView contentContainerStyle={styles.detailList} showsVerticalScrollIndicator={false}>
              {detailItems.map((item, index) => (
                item.checkin ? (
                  <CheckinDetailRow
                    key={item.checkin.sessionId || `${item.title}-${index}`}
                    item={item.checkin}
                    expanded={expandedCheckinId === item.checkin.sessionId}
                    onToggleParent={() => setExpandedCheckinId((current) => current === item.checkin!.sessionId ? null : item.checkin!.sessionId)}
                    onCall={() => void callParent(item.checkin!.parentPhone)}
                    onMessage={() => void messageParent(item.checkin!.parentPhone, item.checkin!.parentName, item.checkin!.childName, item.checkin!.active ? 'customer_contact' : 'child_checkout_push', item.checkin!.checkedOutAt)}
                    onEdit={() => {
                      const visit = item.checkin!;
                      setDetailKind(null);
                      setCustomerSearchSeed(visit.parentPhone || visit.parentName);
                      setCustomerChildSeed(visit.childId);
                      navigate('customers');
                    }}
                  />
                ) : item.staff ? (
                  <StaffDetailRow
                    key={item.staff.employeeId}
                    item={item.staff}
                    expanded={expandedStaffId === item.staff.employeeId}
                    notifying={notifyingEmployeeId === item.staff.employeeId}
                    onToggle={() => setExpandedStaffId((current) => current === item.staff!.employeeId ? null : item.staff!.employeeId)}
                    onNotify={() => confirmStaffNotification(item.staff!)}
                    onViewDetails={() => {
                      setStaffSearchSeed(item.staff!.employeeId);
                      setDetailKind(null);
                      navigate('staff');
                    }}
                  />
                ) : (
                  <View key={`${item.title}-${index}`} style={styles.detailRow}>
                    <Text style={styles.detailItemTitle}>{item.title}</Text>
                    <Text style={styles.detailItemSubtitle}>{item.subtitle}</Text>
                  </View>
                )
              ))}
            </ScrollView>
          )}
          <ConfirmationLayer active={activeView === 'overview' && detailKind !== null} />
        </View>
      </Modal>

      {bottomNavigation}
      {moreDropdown}
      {globalSearch}
    </SafeAreaView>
  );
}

const visitMix = [
  { type: 'membership', label: 'Member passes', color: '#FEC700' },
  { type: 'walk_in', label: 'Day passes', color: '#818CF8' },
  { type: 'special', label: 'Special events', color: '#34D399' },
] as const;

function formatStay(minutes: number | null | undefined) {
  if (minutes == null) return '—';
  const hours = Math.floor(minutes / 60);
  return hours ? hours + 'h ' + minutes % 60 + 'm' : minutes + 'm';
}

function SegmentControl<T extends string | number>({ options, selected, onSelect, palette, fontLoaded, fullWidth = false }: {
  options: { value: T; label: string; icon?: IconName }[];
  selected: T;
  fullWidth?: boolean;
  onSelect: (value: T) => void;
  palette: StitchPalette;
  fontLoaded: boolean;
}) {
  // A pill slides behind the selected option.
  const [layouts, setLayouts] = useState<Record<string, { x: number; width: number }>>({});
  const pillX = useRef(new Animated.Value(0)).current;
  const pillWidth = useRef(new Animated.Value(0)).current;
  const placed = useRef(false);
  const target = layouts[String(selected)];
  useEffect(() => {
    if (!target) return;
    if (!placed.current) { pillX.setValue(target.x); pillWidth.setValue(target.width); placed.current = true; return; }
    const animation = Animated.parallel([
      Animated.timing(pillX, { toValue: target.x, duration: 240, easing: Easing.out(Easing.cubic), useNativeDriver: false }),
      Animated.timing(pillWidth, { toValue: target.width, duration: 240, easing: Easing.out(Easing.cubic), useNativeDriver: false }),
    ]);
    animation.start();
    return () => animation.stop();
  }, [pillWidth, pillX, target]);
  return (
    <View accessibilityRole="tablist" style={[styles.segmentControl, { backgroundColor: palette.surfaceLow }]}>
      {target ? <Animated.View pointerEvents="none" style={{ position: 'absolute', top: 4, bottom: 4, left: 0, borderRadius: 999,
        backgroundColor: palette.surfaceHighest, width: pillWidth, transform: [{ translateX: pillX }] }} /> : null}
      {options.map(({ value, label, icon }) => (
        <Pressable key={value} accessibilityRole="tab" accessibilityState={{ selected: value === selected }}
          onLayout={({ nativeEvent: { layout } }) => setLayouts(current => current[String(value)]?.x === layout.x && current[String(value)]?.width === layout.width ? current : { ...current, [String(value)]: { x: layout.x, width: layout.width } })}
          onPress={() => onSelect(value)} style={[styles.segmentOption, fullWidth && styles.notificationSegmentOption, icon && styles.segmentWithIcon]}>
          {icon ? <Icon name={icon} size={13} color={value === selected ? palette.text : palette.textMuted} /> : null}
          <Text style={[{ color: value === selected ? palette.text : palette.textMuted, fontSize: 12 }, icon && styles.segmentIconLabel, fullWidth && styles.notificationSegmentLabel, fontLoaded && styles.instrument]}>{label}</Text>
        </Pressable>
      ))}
    </View>
  );
}
function CheckinBreakdown({ counts, estimate, loading, palette, fontLoaded, periodLabel }: {
  counts: VisitBreakdown | null;
  estimate: RevenueEstimate | null;
  loading: boolean;
  palette: StitchPalette;
  fontLoaded: boolean;
  periodLabel: string;
}) {
  const [mode, setMode] = useState<'counts' | 'revenue'>('counts');
  const showCounts = mode === 'counts';
  const values = showCounts ? counts : estimate;
  const available = showCounts ? counts !== null : estimate !== null && (estimate.priced > 0 || estimate.unpriced === 0);
  const targets = visitMix.map(item => available ? Number(values?.[item.type] ?? 0) : 0);
  const tweened = useTweenedNumbers(targets, 560);
  const segments = visitMix.map((item, index) => ({ ...item, count: tweened[index] ?? 0 }));
  const total = segments.reduce((sum, item) => sum + item.count, 0);
  const displayTotal = !available ? '—' : showCounts ? String(Math.round(total)) : formatRevenue(Math.round(total));
  return (
    <View style={styles.analyticsSection}>
      <View style={styles.breakdownHeader}>
        <Text accessibilityRole="header" style={[styles.analyticsHeading, { color: palette.text }, fontLoaded && styles.lexend]}>Check-in Breakdown</Text>
        <SegmentControl options={[{ value: 'counts', label: 'Counts' }, { value: 'revenue', label: 'Revenue' }]}
          selected={mode} onSelect={setMode} palette={palette} fontLoaded={fontLoaded} />
      </View>
      <Text style={{ color: palette.textMuted }}>{periodLabel}{loading ? ' · Updating…' : ''}</Text>
      <View accessible accessibilityLabel={showCounts ? displayTotal + ' total check-ins' : displayTotal + ' estimated revenue'} style={styles.mixArc}>
        <Svg width={200} height={102} viewBox="0 0 200 102" style={styles.mixGraphic}>
          <Path d="M 14 94 A 86 86 0 0 1 186 94" fill="none" stroke={palette.outline} strokeWidth={12} strokeLinecap="round" />
          {available && segments.map((item, index) => {
            if (item.count <= 0 || total === 0) return null;
            const before = segments.slice(0, index).reduce((sum, segment) => sum + segment.count, 0);
            const after = before + item.count;
            if (after <= before) return null;
            const inset = Math.min(total * 0.024, (after - before) / 3);
            const point = (count: number) => {
              const angle = Math.PI * count / total;
              return (100 - 86 * Math.cos(angle)) + ' ' + (94 - 86 * Math.sin(angle));
            };
            return <Path key={item.type} d={'M ' + point(before === 0 ? before : before + inset) + ' A 86 86 0 0 1 ' + point(after === total ? after : after - inset)}
              fill="none" stroke={item.color} strokeWidth={12} strokeLinecap="round" />;
          })}
        </Svg>
        <Text style={[styles.mixTotal, { color: palette.text }]}>{displayTotal}</Text>
        <Text style={[{ color: palette.textMuted }, fontLoaded && styles.instrument]}>{showCounts ? 'total' : available ? 'Estimated revenue' : 'Revenue estimate unavailable'}</Text>
      </View>
      {!showCounts && estimate && estimate.unpriced > 0 ? (
        <Text style={[{ color: palette.textMuted }, fontLoaded && styles.instrument]}>
          {estimate.unpriced} unpriced {estimate.unpriced === 1 ? 'item excluded' : 'items excluded'}
        </Text>
      ) : null}
      {segments.map(item => (
        <View key={item.type}
          style={[styles.mixLegend, { borderBottomColor: palette.outline }]}>
          <View style={[styles.webBreakdownDot, { backgroundColor: item.color }]} />
          <Text style={{ flex: 1, color: palette.text }}>{item.label}</Text>
          <Text style={{ color: palette.textMuted }}>{!available ? '—' : (showCounts ? Math.round(item.count) : formatRevenue(item.count)) + ' · ' + (total ? Math.round(item.count / total * 100) : 0) + '%'}</Text>
        </View>
      ))}
    </View>
  );
}
function makeOverviewStyles(palette: StitchPalette) {
  return StyleSheet.create({
    root: { backgroundColor: palette.bg },
    text: { color: palette.text },
    muted: { color: palette.textMuted },
    panel: { backgroundColor: palette.surface, borderColor: palette.outline },
  });
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.canvas },
  scrollContent: { flexGrow: 1, paddingTop: 10, paddingBottom: 126 },
  overviewScroll: { paddingTop: 17 },
  secondaryLayout: { flex: 1, paddingHorizontal: 18, paddingTop: 8 },
  secondaryTopBar: { marginBottom: 12 },
  secondaryScreen: { flex: 1, paddingBottom: 82 },
  customerSecondaryScreen: { paddingBottom: 82 },
  content: { width: '100%', maxWidth: 560, alignSelf: 'center' },
  topBar: { zIndex: 3, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 27 },
  overviewTopBar: { marginBottom: 20, paddingHorizontal: 0 },
  employeeSection: { marginTop: 20, gap: 10 },
  employeeHeading: { fontSize: 20, lineHeight: 26, letterSpacing: -0.3, fontWeight: '700' },
  employeeViewAll: { color: '#FFFFFF', fontSize: 12, lineHeight: 16, letterSpacing: 0.3 },
  notificationsHeader: { gap: 12, marginTop: 8, zIndex: 20 },
  notificationsTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  verticalDots: { transform: [{ rotate: '90deg' }] },
  employeeRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingHorizontal: 0 },
  employeeName: { fontSize: 16, lineHeight: 20, fontWeight: '700' },
  employeeTime: { fontSize: 13, lineHeight: 18, fontVariant: ['tabular-nums'] },
  topActions: { flexDirection: 'row', alignItems: 'center', marginRight: -8 },
  overviewIconButton: { width: 36, height: 44, alignItems: 'center', justifyContent: 'center' },
  reviewIconBox: { width: 32, height: 32, borderRadius: 10, backgroundColor: C.plumTint, alignItems: 'center', justifyContent: 'center', marginRight: 10 },
  reviewArrowBox: { width: 22, alignItems: 'flex-end' },
  overviewLogoAlignment: { marginLeft: -8 },
  overviewModeButton: { paddingHorizontal: 8, paddingVertical: 10 },
  webPanelHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 15 },
  lexend: { fontFamily: 'LexendBold', fontWeight: 'normal' },
  instrument: { fontFamily: 'InstrumentMedium' },
  analyticsBrand: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  analyticsTitle: { fontSize: 20, fontWeight: '700' },
  analyticsHeading: { fontSize: 18, fontWeight: '700', flexShrink: 1 },
  segmentControl: { flexDirection: 'row', padding: 4, gap: 2, borderRadius: 999 },
  notificationSegmentOption: { flex: 1, minHeight: 40, paddingHorizontal: 4 },
  notificationSegmentLabel: { textAlign: 'center' },
  segmentWithIcon: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  segmentIconLabel: { flexShrink: 1 },
  segmentOption: { paddingHorizontal: 10, minHeight: 30, borderRadius: 999, justifyContent: 'center' },
  breakdownHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  businessTile: { width: '48%', minHeight: 94, padding: 12, gap: 6, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth },
  businessTileHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4 },
  businessValue: { fontSize: 22, fontWeight: '800' },
  businessDetail: { fontSize: 11 },
  analyticsSection: { marginTop: 12, marginBottom: 22, gap: 10 },
  monthSwitcher: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14 },
  monthArrow: { width: 36, height: 36, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center' },
  monthArrowDisabled: { opacity: 0.35 },
  monthLabelWrap: { flex: 1, alignItems: 'center' },
  monthLabel: { fontSize: 17, fontWeight: '800' },
  analyticsBack: { flexDirection: 'row', gap: 6, minHeight: 48, alignItems: 'center', justifyContent: 'center', borderTopWidth: StyleSheet.hairlineWidth },
  mixArc: { alignSelf: 'center', width: 200, height: 110, alignItems: 'center', justifyContent: 'flex-end' },
  mixGraphic: { position: 'absolute', top: 0, left: 0 },
  mixTotal: { fontSize: 32, fontWeight: '800' },
  mixLegend: { flexDirection: 'row', alignItems: 'center', minHeight: 42, gap: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  webBreakdownDot: { width: 8, height: 8, borderRadius: 5 },
  webMonthlyGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  loadError: { backgroundColor: '#FBE8E2', borderColor: '#EDC5B9', borderWidth: 1, borderRadius: 13, padding: 12, marginBottom: 16 },
  loadErrorTitle: { color: '#9F413C', fontSize: 11, fontWeight: '800' },
  loadErrorBody: { color: '#9F625D', fontSize: 10, lineHeight: 15, marginTop: 3 },
  detailSheet: { flex: 1, backgroundColor: C.canvas, paddingHorizontal: 20, paddingTop: 22 },
  detailHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: C.line, paddingBottom: 16, marginBottom: 12 },
  detailTitle: { color: C.ink, fontSize: 22, fontWeight: '800', marginTop: 4 },
  detailClose: { backgroundColor: C.plumTint, borderRadius: 11, paddingHorizontal: 14, paddingVertical: 9 },
  detailCloseText: { color: C.plumDark, fontSize: 11, fontWeight: '800' },
  detailLoader: { marginTop: 36 },
  detailWarning: { color: '#846314', backgroundColor: '#FFF8E5', borderRadius: 10, paddingHorizontal: 11, paddingVertical: 8, fontSize: 10, lineHeight: 15, marginBottom: 9 },
  detailEmpty: { color: C.muted, fontSize: 13, textAlign: 'center', marginTop: 36 },
  detailList: { paddingBottom: 28 },
  detailRow: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, borderRadius: 14, padding: 13, marginBottom: 8 },
  detailItemTitle: { color: C.ink, fontSize: 12, fontWeight: '800' },
  detailItemSubtitle: { color: C.muted, fontSize: 10, lineHeight: 15, marginTop: 4 },
  staffDetailCard: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, borderRadius: 17, paddingHorizontal: 13, paddingTop: 12, marginBottom: 8 },
  staffDetailSummary: { minHeight: 48, flexDirection: 'row', alignItems: 'center' },
  staffInitial: { width: 36, height: 36, borderRadius: 13, backgroundColor: C.plumTint, alignItems: 'center', justifyContent: 'center', marginRight: 10 },
  staffInitialText: { color: C.plumDark, fontSize: 14, fontWeight: '800' },
  staffDetailCopy: { flex: 1 },
  staffDetailName: { color: C.ink, fontSize: 12, fontWeight: '800' },
  staffStatus: { fontSize: 8, fontWeight: '900', letterSpacing: 0.65, marginTop: 4 },
  staffStatus_present: { color: '#2F8B69' },
  staffStatus_left: { color: C.muted },
  staffStatus_absent: { color: C.coral },
  staffStatus_off: { color: C.muted },
  staffStatus_on_leave: { color: '#A97916' },
  staffStatus_shift_not_started: { color: C.plum },
  staffDisclosureArrow: { color: C.muted, fontSize: 16, paddingHorizontal: 4 },
  staffExpanded: { borderTopWidth: 1, borderTopColor: C.line, marginTop: 9, paddingTop: 10, paddingBottom: 5 },
  staffTimes: { color: C.muted, fontSize: 10, marginBottom: 5 },
  staffActions: { flexDirection: 'row', gap: 24, paddingTop: 5 },
  staffAction: { minHeight: 35, justifyContent: 'center' },
  staffActionText: { color: C.plum, fontSize: 11, fontWeight: '800' },
  checkinCard: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, borderRadius: 17, paddingHorizontal: 14, paddingTop: 14, paddingBottom: 9, marginBottom: 9 },
  checkinHeading: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 },
  checkinTitleBlock: { flex: 1 },
  checkinChildName: { color: C.ink, fontSize: 14, fontWeight: '800' },
  checkinParentPreview: { color: C.muted, fontSize: 10, marginTop: 3 },
  checkinStatus: { fontSize: 8, fontWeight: '900', letterSpacing: 0.6, marginTop: 2 },
  memberStatus: { color: C.plum },
  guestStatus: { color: C.muted },
  checkinPlan: { color: C.plumDark, fontSize: 10, fontWeight: '700', marginTop: 9 },
  checkinTiming: { color: C.muted, fontSize: 10, marginTop: 4 },
  checkinActions: { flexDirection: 'row', gap: 23, paddingTop: 11, paddingBottom: 8 },
  checkinAction: { minHeight: 34, justifyContent: 'center' },
  checkinActionText: { color: C.plum, fontSize: 11, fontWeight: '800' },
  parentDisclosure: { minHeight: 35, borderTopWidth: 1, borderTopColor: C.line, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  parentDisclosureText: { color: C.muted, fontSize: 10, fontWeight: '700' },
  parentDisclosureArrow: { color: C.muted, fontSize: 15 },
  parentDetails: { borderTopWidth: 1, borderTopColor: C.line, paddingTop: 9, paddingBottom: 3 },
  parentName: { color: C.ink, fontSize: 11, fontWeight: '700' },
  parentPhone: { color: C.muted, fontSize: 10, marginTop: 3 },
  sectionEyebrow: { color: C.muted, fontSize: 9, fontWeight: '800', letterSpacing: 1.25 },
  reviewRow: { minHeight: 57, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#ECEAF0', paddingVertical: 8 },
  reviewCopy: { flex: 1, paddingRight: 8 },
  reviewTitle: { color: '#1A1A1A', fontSize: 12, fontWeight: '700' },
  reviewDetail: { color: '#77727F', fontSize: 10, lineHeight: 14, marginTop: 2 },
  reviewCount: { minWidth: 28, textAlign: 'right', color: '#0A0A0A', fontSize: 16, fontWeight: '700' },
  staffActionsOverlay: { flex: 1, justifyContent: 'center', padding: 22, backgroundColor: '#0007' },
  staffActionsPanel: { alignSelf: 'center', width: '100%', maxWidth: 360, borderRadius: 24, padding: 16, borderWidth: 1, gap: 4 },
  staffActionsHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingLeft: 8 },
  staffActionsTitle: { flexShrink: 1, fontSize: 18, fontWeight: '700' },
  staffActionsClose: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  staffActionsRow: { minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 8, borderRadius: 10 },
  staffActionsLabel: { fontSize: 15, fontWeight: '600' },
  menuBackdrop: { ...StyleSheet.absoluteFill, zIndex: 8 },
  moreMenu: { position: 'absolute', zIndex: 11, width: 204, borderRadius: 16, overflow: 'hidden', borderWidth: 1,
    shadowColor: '#000', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.2, shadowRadius: 12, elevation: 10 },
  moreMenuContent: { padding: 5 },
  moreMenuItem: { minHeight: 44, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 9, gap: 9, borderRadius: 9 },
  moreMenuLabel: { flex: 1, fontSize: 13, fontWeight: '600' },
  pressed: { opacity: 0.82, transform: [{ scale: 0.99 }] },
});
