import { deadline, urgency } from '../lib/widgetData';
import { refreshWidgets, useWidgetLink } from '../lib/widgets';
import { useStaffAlerts } from '../components/StaffAlerts';
import { useStaffSession } from '../auth/StaffSession';
import { useConfirmation } from '../components/ThemedConfirmation';
import AdminBrandLogo from '../components/AdminBrandLogo';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps, type ComponentRef, type ReactNode } from 'react';
import { useFonts } from 'expo-font';
import {
  ActivityIndicator,
  Alert,
  Animated,
  BackHandler,
  Image,
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { supabase } from '../lib/supabase';
import { useActiveSessionNotifications } from '../lib/useActiveSessionNotifications';
import { usePartyReminders } from '../lib/usePartyReminders';
import UpcomingPartiesList from '../components/UpcomingPartiesList';
import { colors, shadows } from '../theme/tokens';
import * as Notifications from 'expo-notifications';
import { extendSessionTime, NOTIFICATION_ACTIONS } from '../lib/notificationActions';
import MobileNotifications from '../components/MobileNotifications';
import AccountSecurity from '../components/AccountSecurity';
import TermsScreen from './TermsScreen';
import { useAppTheme, type StitchPalette } from '../theme/ThemeContext';
import VisitTimer from '../components/VisitTimer';
import StaffAttendance from './StaffAttendance';
import AdminCustomers from './AdminCustomers';
import StaffNotifications from './StaffNotifications';
import StaffSettings from './StaffSettings';
import StaffNavBar from '../components/StaffNavBar';
import AdminGlobalSearch from '../components/AdminGlobalSearch';
import { FadeSwap } from '../components/Motion';
import AdminHelp from './AdminHelp';
import Icon, { type IconName } from '../components/Icon';
import { SkeletonBlock } from '../components/UiPrimitives';

const C = { ...colors, mint: colors.mintSoft, gold: colors.goldSoft };


type StaffTab = 'home' | 'attendance' | 'directory' | 'settings' | 'help' | 'terms' | 'notifications';
type CustomerSeed = { sequence: number; query: string; customerId?: string; childId?: string; checkIn?: boolean };

type OnSiteChild = {
  session_id: string;
  child_id: string;
  child_name: string;
  age: number;
  start_time: string;
  end_time: string | null;
  status: string;
  parent_name: string;
  phone: string;
  has_medical_info: boolean;
  visit_type: 'membership' | 'walk_in' | 'special' | null;
  plan_name: string | null;
  is_special_today: boolean;
  special_plan_name: string | null;
};

function countdown(endTime: string | null, now: number) {
  if (!endTime) return { label: 'No time limit', tone: 'unlimited' as const };
  const remaining = new Date(endTime).getTime() - now;
  const span = (total: number) => total >= 60 ? `${Math.floor(total / 60)}h${total % 60 ? ` ${total % 60}m` : ''}` : `${total}m`;
  if (remaining <= 0) {
    const late = Math.max(1, Math.ceil(Math.abs(remaining) / 60_000));
    return { label: `${span(late)} over`, tone: 'late' as const };
  }
  const minutes = Math.ceil(remaining / 60_000);
  // Green with plenty of time, amber in the last 15 minutes, red once overdue (matches the timer ring).
  if (minutes <= 15) return { label: `${span(minutes)} left`, tone: 'soon' as const };
  return { label: `${span(minutes)} left`, tone: 'normal' as const };
}

function visitTime(value: string | null) {
  if (!value) return 'No set time';
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true,
  }).format(new Date(value));
}

function ChildCard({
  child,
  now,
  busy,
  onExtend,
  onCheckout,
}: {
  child: OnSiteChild;
  now: number;
  busy: boolean;
  onExtend: (child: OnSiteChild, minutes: 30 | 60) => void;
  onCheckout: (child: OnSiteChild) => void;
}) {
  const { palette } = useAppTheme();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const timer = countdown(child.end_time, now);
  const canExtend = (child.visit_type === 'walk_in' || child.visit_type === 'membership') && !!child.end_time && !child.is_special_today;
  const planName = child.visit_type === 'special'
    ? child.special_plan_name ?? 'Party Guest'
    : child.plan_name ?? (child.visit_type === 'walk_in' ? 'Day Pass' : 'Unlimited');

  return (
    <View style={[
      styles.childCard,
      timer.tone === 'late' ? styles.childCardLate : timer.tone === 'soon' ? styles.childCardSoon : styles.childCardActive,
    ]}>
      {timer.tone === 'late' || timer.tone === 'soon'
        ? <View pointerEvents="none" style={[styles.toneStripe, { backgroundColor: timer.tone === 'soon' ? '#F59E0B' : palette.crimson }]} /> : null}
      <View style={styles.childHeader}>
        <View style={styles.childIdentity}>
          <View style={styles.childTitleRow}>
            <Text style={styles.childName}>{child.child_name}</Text>
            <Text style={styles.childAgePlan}>Age {child.age} · {planName}</Text>
          </View>
          <Text style={styles.parentName} numberOfLines={1}>Parent: {child.parent_name}</Text>
          {child.has_medical_info ? <Text style={styles.careNote}>Care note on file</Text> : null}
        </View>
        <View style={styles.timerIndicator}>
          <VisitTimer start={child.start_time} end={child.end_time} now={now} />
        </View>
      </View>

      <View style={styles.childTimeRow}>
        <Icon name={timer.tone === 'late' ? 'hourglass' : 'clock'} size={16} color={timer.tone === 'late' ? palette.crimson : palette.textMuted} />
        <Text style={[styles.childTimeText, timer.tone === 'late' && { color: palette.crimson }]}>{timer.tone === 'late'
          ? `In ${visitTime(child.start_time)} · Was due out ${visitTime(child.end_time)}`
          : `In ${visitTime(child.start_time)} · Out ${visitTime(child.end_time)}`}</Text>
      </View>

      <View style={styles.childActionsColumn}>
        <View style={styles.childActionsRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Extend ${child.child_name}'s visit by 30 minutes`}
            accessibilityState={{ disabled: busy || !canExtend }}
            disabled={busy || !canExtend}
            onPress={() => onExtend(child, 30)}
            style={({ pressed }) => [styles.extendButton, pressed && !busy && canExtend && styles.pressed, (busy || !canExtend) && styles.busyButton]}
          >
            {busy ? <ActivityIndicator color={palette.text} size="small" /> : <>
              <Icon name="moreTime" size={16} color={palette.text} />
              <Text style={styles.extendText}>Extend +30m</Text>
            </>}
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Call ${child.parent_name}`}
            disabled={!child.phone}
            onPress={() => void Linking.openURL(`tel:${child.phone}`)}
            style={({ pressed }) => [styles.callButton, pressed && styles.pressed]}
          >
            <Icon name="phone" size={16} color={palette.bg} />
            <Text style={styles.callText}>Call Parent</Text>
          </Pressable>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: busy }}
          disabled={busy}
          onPress={() => onCheckout(child)}
          style={({ pressed }) => [styles.checkoutButton, pressed && !busy && styles.checkoutPressed, busy && styles.busyButton]}
        >
          <Icon name="logout" size={16} color={palette.onAccentYellow} />
          <Text style={styles.checkoutText}>Check Out</Text>
        </Pressable>
      </View>
    </View>
  );
}

export default function StaffDashboard({
  employeeName,
  onSignOut,
}: {
  employeeName: string;
  onSignOut: () => Promise<void>;
}) {
  useActiveSessionNotifications();
  const { profile } = useStaffSession();
  const alerts = useStaffAlerts(profile?.id);
  const adminNeedsAttention = alerts.unread > 0 || alerts.registrationNeedsAttention;
  const { palette } = useAppTheme();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const partyFeed = usePartyReminders();
  const { confirm } = useConfirmation();
  const [kids, setKids] = useState<OnSiteChild[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busySessionId, setBusySessionId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const searchOpenRef = useRef(false);
  searchOpenRef.current = searchOpen;
  const [signingOut, setSigningOut] = useState(false);
  const [activeTab, setActiveTabState] = useState<StaffTab>('home');
  const activeTabRef = useRef<StaffTab>('home');
  activeTabRef.current = activeTab;
  const tabHistory = useRef<StaffTab[]>([]);
  /** Moves to a tab and remembers where we came from, so Android back steps back instead of closing the app. */
  const setActiveTab = useCallback((tab: StaffTab) => {
    const current = activeTabRef.current;
    if (current === tab) return;
    tabHistory.current = tab === 'home' ? [] : [...tabHistory.current.filter(item => item !== tab && item !== current), current].slice(-8);
    activeTabRef.current = tab;
    setActiveTabState(tab);
  }, []);
  const [scanRequest, setScanRequest] = useState(0);
  const floorScroll = useRef<ComponentRef<typeof ScrollView>>(null);
  useWidgetLink('staff', scan => {
    setSearchOpen(false);
    if (!scan) {
      setQuery('');
      floorScroll.current?.scrollTo({y: 0, animated: false});
    }
    setActiveTab(scan ? 'attendance' : 'home');
    if (scan) setScanRequest(value => value + 1);
    void loadSnapshot(true);
  });
  const goBack = useCallback(() => {
    const previous = tabHistory.current.pop() ?? (activeTabRef.current === 'home' ? null : 'home');
    if (!previous) return false;
    activeTabRef.current = previous;
    setActiveTabState(previous);
    return true;
  }, []);
  const [notificationsTab, setNotificationsTab] = useState<'today' | 'parties' | 'admin'>('today');
  const [customerSeed, setCustomerSeed] = useState<CustomerSeed>({ sequence: 0, query: '' });
  const searchContainer = useRef<ComponentRef<typeof View>>(null);
  const searchAnchor = useRef<ComponentRef<typeof View>>(null);
  const searchLogo = useRef<ComponentRef<typeof View>>(null);
  const [fontsLoaded] = useFonts({ LexendBold: require('../../assets/Lexend-Bold.ttf'), InstrumentMedium: require('../../assets/InstrumentSans-Medium.ttf') });
  const [now, setNow] = useState(() => Date.now());
  const entrance = useRef(new Animated.Value(0)).current;
  const realtimeRefreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const snapshotRequest = useRef<AbortController | null>(null);
  const handledNotificationIds = useRef(new Set<string>());
  const loadSnapshot = useCallback(async (manual = false) => {
    snapshotRequest.current?.abort();
    const controller = new AbortController();
    snapshotRequest.current = controller;
    const { signal } = controller;
    if (manual) setRefreshing(true);
    else setLoading(true);
    setLoadError(null);

    try {
      const kidsResult = await supabase.rpc('dashboard_list_checked_in_kids').abortSignal(signal);
      if (signal.aborted) return;
      if (kidsResult.error) throw kidsResult.error;
      void refreshWidgets();
      setKids((kidsResult.data as OnSiteChild[] | null) ?? []);
    } catch {
      if (!signal.aborted) setLoadError('Couldn’t refresh the on-site list. Tap refresh to try again.');
    } finally {
      if (!signal.aborted) {
        snapshotRequest.current = null;
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    Animated.spring(entrance, { toValue: 1, damping: 19, stiffness: 125, mass: 0.8, useNativeDriver: true }).start();
  }, [entrance]);

  useEffect(() => {
    void loadSnapshot();
    const channel = supabase
      .channel('mobile-staff-play-sessions')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'play_sessions' }, () => {
        // Coalesce rapid multi-row updates into one snapshot refresh.
        if (realtimeRefreshTimer.current) clearTimeout(realtimeRefreshTimer.current);
        realtimeRefreshTimer.current = setTimeout(() => void loadSnapshot(true), 300);
      })
      .subscribe();
    return () => {
      snapshotRequest.current?.abort();
      if (realtimeRefreshTimer.current) clearTimeout(realtimeRefreshTimer.current);
      void supabase.removeChannel(channel);
    };
  }, [loadSnapshot]);

  // A customer opened from search is a one-off: leaving the tab forgets it.
  useEffect(() => {
    if (activeTab === 'directory') return;
    setCustomerSeed(current => current.query || current.customerId || current.childId || current.checkIn
      ? { sequence: current.sequence + 1, query: '' } : current);
  }, [activeTab]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (searchOpenRef.current) { setSearchOpen(false); return true; }
      return goBack();
    });
    return () => subscription.remove();
  }, [goBack]);

  useEffect(() => {
    if (activeTab !== 'home') return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [activeTab]);

  const handleNotificationAction = useCallback(async (response: Notifications.NotificationResponse) => {
    const id = response.notification.request.identifier;
    if (handledNotificationIds.current.has(id)) return;
    handledNotificationIds.current.add(id);

    const data = response.notification.request.content.data as { session_id?: unknown; event?: unknown };

    if (response.actionIdentifier !== NOTIFICATION_ACTIONS.extend30 && response.actionIdentifier !== NOTIFICATION_ACTIONS.extend60) {
      const event = typeof data.event === 'string' ? data.event : '';
      if (event === 'manual_nudge') {
        setNotificationsTab('admin');
        setActiveTab('notifications');
      } else if (event === 'party_update') {
        setNotificationsTab('parties');
        setActiveTab('notifications');
      } else if (event === 'employee_leave' || event === 'staff_punch_in' || event === 'staff_punch_out') {
        setActiveTab('attendance');
      } else if (event === 'child_checkin' || event === 'child_checkout' || event === 'session_ending' || event === 'session_overdue') {
        setActiveTab('home');
        void loadSnapshot(true);
      }
      return;
    }

    if (typeof data.session_id !== 'string' || !data.session_id) { Alert.alert('Could not extend time', 'This notification is missing its visit reference.'); return; }
    const minutes = response.actionIdentifier === NOTIFICATION_ACTIONS.extend30 ? 30 : 60;
    try {
      await extendSessionTime(data.session_id, minutes);
      await loadSnapshot(true);
      Alert.alert('Time extended', `${minutes === 60 ? '1 hour' : '30 minutes'} added to the visit.`);
    } catch (cause) {
      Alert.alert('Could not extend time', cause instanceof Error ? cause.message : 'Refresh the on-site list and try again.');
    }
  }, [loadSnapshot]);

  useEffect(() => {
    const subscription = Notifications.addNotificationResponseReceivedListener(response => {
      void handleNotificationAction(response).finally(() => { void Notifications.clearLastNotificationResponseAsync(); });
    });
    void Notifications.getLastNotificationResponseAsync().then(response => {
      if (response) void handleNotificationAction(response).finally(() => { void Notifications.clearLastNotificationResponseAsync(); });
    });
    return () => subscription.remove();
  }, [handleNotificationAction]);

  const extendSession = (child: OnSiteChild, minutes: 30 | 60) => {
    confirm(
      `Add ${minutes === 60 ? '1 hour' : '30 minutes'}?`,
      `Add time to ${child.child_name}’s visit.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Confirm', onPress: () => void runSessionAction(child, 'extend', minutes) },
      ],
    );
  };

  const checkOut = (child: OnSiteChild) => {
    confirm(
      'Check out child?',
      `End ${child.child_name}’s visit now?`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Check out', style: 'destructive', onPress: () => void runSessionAction(child, 'checkout') },
      ],
    );
  };

  const runSessionAction = async (child: OnSiteChild, action: 'extend' | 'checkout', minutes?: 30 | 60) => {
    setBusySessionId(child.session_id);
    try {
      const result = action === 'extend'
        ? await supabase.rpc('staff_extend_walkin_session', { p_session_id: child.session_id, p_minutes: minutes })
        : await supabase.rpc('checkout_session', { p_session_id: child.session_id });
      if (result.error) throw result.error;
      await loadSnapshot(true);
      if (action === 'extend') {
        Alert.alert('Time added', `${minutes === 60 ? '1 hour' : '30 minutes'} added for ${child.child_name}.`);
      }
    } catch (cause) {
      Alert.alert('Couldn’t update this visit', cause instanceof Error ? cause.message : 'Please refresh and try again.');
      await loadSnapshot(true);
    } finally {
      setBusySessionId(null);
    }
  };

  const signOut = async () => {
    setSigningOut(true);
    try {
      await onSignOut();
    } finally {
      setSigningOut(false);
    }
  };

  const visibleKids = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return kids.filter((kid) => !needle
      || kid.child_name.toLocaleLowerCase().includes(needle)
      || kid.parent_name.toLocaleLowerCase().includes(needle))
      .sort((a, b) => urgency(deadline(a.end_time), deadline(b.end_time)));
  }, [kids, query]);
  const viewStyle = {
    opacity: entrance,
    transform: [{ translateY: entrance.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) }],
  };

  const floorNeedsAttention = kids.some(kid => kid.end_time && Date.parse(kid.end_time) <= now)
    || partyFeed.parties.some(party => party.status === 'confirmed'
      && new Date(party.starts_at).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) === new Date(now).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
      && Date.parse(party.ends_at) > now);

  const openNotifications = (tab: 'today' | 'parties' | 'admin') => {
    setNotificationsTab(tab);
    setActiveTab('notifications');
  };

  const openCustomers = (seed: Omit<CustomerSeed, 'sequence'>) => {
    setCustomerSeed(current => ({ ...seed, sequence: current.sequence + 1 }));
    setActiveTab('directory');
  };

  const topBar = <View style={styles.staffTopBar}>
    <AdminBrandLogo frameRef={searchLogo} style={styles.staffLogo} />
    <View style={styles.staffTopActions}>
      <View ref={searchAnchor} collapsable={false}>
        <Pressable accessibilityRole="button" accessibilityLabel="Search" accessibilityState={{ expanded: searchOpen }}
          onPress={() => setSearchOpen(true)} style={styles.staffIconButton}>
          <Icon name="search" size={22} color={palette.text} />
        </Pressable>
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel={alerts.unread ? `Notifications, ${alerts.unread} unread admin alerts` : adminNeedsAttention || floorNeedsAttention ? 'Notifications, something needs attention' : 'Notifications'}
        onPress={() => openNotifications(adminNeedsAttention ? 'admin' : 'today')} style={styles.staffIconButton}>
        <Icon name="bell" size={22} color={palette.text} />
        {alerts.unread ? <View style={styles.bellBadge}><Text style={styles.bellBadgeText}>{alerts.unread > 9 ? '9+' : alerts.unread}</Text></View>
          : adminNeedsAttention || floorNeedsAttention ? <View style={styles.bellDot} /> : null}
      </Pressable>
    </View>
  </View>;

  const searchDestinations = [
    { key: 'home', label: 'Home', icon: 'overview', keywords: 'kids on site floor', open: () => setActiveTab('home') },
    { key: 'customers', label: 'Customers', icon: 'customers', keywords: 'families members directory', open: () => openCustomers({ query: '' }) },
    { key: 'attendance', label: 'Attendance', icon: 'calendar', keywords: 'punch leave calendar', open: () => setActiveTab('attendance') },
    { key: 'activity', label: 'Today’s activity', icon: 'clock', keywords: 'notifications check-ins check-outs over time', open: () => openNotifications('today') },
    { key: 'parties', label: 'Parties', icon: 'party', keywords: 'birthday party reminders', open: () => openNotifications('parties') },
    { key: 'settings', label: 'Settings', icon: 'settings', keywords: 'notifications password account', open: () => setActiveTab('settings') },
    { key: 'help', label: 'Help & guides', icon: 'help', open: () => setActiveTab('help') },
    { key: 'terms', label: 'Terms & conditions', icon: 'document', open: () => setActiveTab('terms') },
  ] satisfies ComponentProps<typeof AdminGlobalSearch>['destinations'];

  const globalSearch = (
    <AdminGlobalSearch visible={searchOpen} anchor={searchAnchor} logo={searchLogo} container={searchContainer}
      destinations={searchDestinations} fontsLoaded={fontsLoaded} includeStaff={false} onClose={() => setSearchOpen(false)}
      onOpenCustomer={target => openCustomers({ query: target.phone, customerId: target.customerId, childId: target.childId })}
      onCheckInCustomer={target => openCustomers({ query: target.phone, customerId: target.customerId, childId: target.childId, checkIn: true })}
      onCheckOutKid={kid => checkOut(kids.find(row => row.session_id === kid.session_id) ?? kid as OnSiteChild)}
      onOpenEmployee={() => setActiveTab('attendance')} />
  );

  let screen: ReactNode;
  if (activeTab === 'attendance') {
    screen = <StaffAttendance scanRequest={scanRequest} onScanOpened={() => setScanRequest(0)} onBack={() => setActiveTab('home')} />;
  } else if (activeTab === 'directory') {
    screen = <View style={styles.secondaryLayout}>
      {topBar}
      <View style={styles.flex}>
        <AdminCustomers key={customerSeed.sequence} staffMode onBack={() => setActiveTab('home')}
          initialQuery={customerSeed.query} initialCustomerId={customerSeed.customerId} initialChildId={customerSeed.childId}
          initialCheckIn={customerSeed.checkIn} onInitialCheckInHandled={() => setCustomerSeed(current => ({ ...current, checkIn: false }))} />
      </View>
    </View>;
  } else if (activeTab === 'notifications') {
    screen = <View style={styles.secondaryLayout}>
      <StaffNotifications key={notificationsTab} initialTab={notificationsTab} employeeId={profile?.id} employeeName={employeeName} alerts={alerts} parties={partyFeed.parties} fontsLoaded={fontsLoaded} onBack={() => { if (!goBack()) setActiveTab('home'); }} />
    </View>;
  } else if (activeTab === 'help') {
    screen = <AdminHelp isAdmin={false} backLabel="Settings" onBack={() => setActiveTab('settings')} />;
  } else if (activeTab === 'terms') {
    screen = <View style={styles.secondaryLayout}><TermsScreen palette={palette} fontsLoaded={fontsLoaded} onBack={() => { if (!goBack()) setActiveTab('settings'); }} /></View>;
  } else if (activeTab === 'settings') {
    screen = <View style={styles.secondaryLayout}>
      <StaffSettings employeeId={profile?.id} employeeName={employeeName} fontsLoaded={fontsLoaded} onSignOut={onSignOut}
        onOpenHelp={() => setActiveTab('help')} onOpenTerms={() => setActiveTab('terms')} />
    </View>;
  } else {
    screen = <ScrollView
        ref={floorScroll}
        contentContainerStyle={styles.scrollContent}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void loadSnapshot(true)} tintColor={palette.primary} colors={[palette.primary]} />}
      >
        <Animated.View style={[styles.content, viewStyle]}>
          {topBar}
          <View style={styles.homeHeading}>
            <Text accessibilityRole="header" style={[styles.homeTitle, !fontsLoaded && styles.fallbackHeading]}>Kids On Site</Text>
            <Text style={[styles.homeSubtitle, !fontsLoaded && styles.fallbackBody]}>{loading ? 'Loading floor…' : `${kids.length} active · Floor shift`}</Text>
          </View>

          {loadError ? (
            <Pressable accessibilityRole="button" onPress={() => void loadSnapshot(true)} style={({ pressed }) => [styles.errorCard, pressed && styles.pressed]}>
              <Text style={styles.errorTitle}>Floor refresh needed</Text>
              <Text style={styles.errorText}>{loadError}</Text>
            </Pressable>
          ) : null}

          {loading ? (
            <View style={styles.skeletonGroup}>
              <SkeletonBlock height={194} style={{ backgroundColor: palette.surfaceLow, borderColor: palette.outline }} />
              <SkeletonBlock height={194} style={{ backgroundColor: palette.surfaceLow, borderColor: palette.outline }} />
            </View>
          ) : kids.length === 0 ? (
            <View style={styles.emptyCard}>
              <View style={styles.emptyIcon}>
                <Icon name="customers" size={22} color={palette.primary} />
              </View>
              <Text style={styles.emptyTitle}>No children on site</Text>
              <Text style={styles.emptyText}>Children appear here as soon as they’re checked in, each with a live countdown of their visit time.</Text>
              <Text style={styles.emptyMeta}>
                Updated {new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' }).format(new Date(now))} · Pull down to refresh
              </Text>
            </View>
          ) : (
            <View style={styles.childList}>
              {kids.map((child) => (
                <ChildCard
                  key={child.session_id}
                  child={child}
                  now={now}
                  busy={busySessionId === child.session_id}
                  onExtend={extendSession}
                  onCheckout={checkOut}
                />
              ))}
            </View>
          )}
          <UpcomingPartiesList parties={partyFeed.parties} palette={palette} mode="week" fontsLoaded={fontsLoaded} />
        </Animated.View>
      </ScrollView>;
  }

  const navSelected = activeTab === 'help' || activeTab === 'terms' ? 'settings' : activeTab === 'notifications' ? undefined : activeTab;

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.root}>
      <StatusBar barStyle={palette.mode === 'dark' ? 'light-content' : 'dark-content'} />
      <View ref={searchContainer} collapsable={false} style={StyleSheet.absoluteFill} pointerEvents="none" />
      <FadeSwap swapKey={activeTab} style={activeTab === 'home' ? styles.flex : styles.screenBody}>{screen}</FadeSwap>
      <StaffNavBar selected={navSelected} onNavigate={destination => {
        setSearchOpen(false);
        // The tab opens on the plain list, not on the last customer opened from search.
        if (destination === 'directory') setCustomerSeed(current => ({ sequence: current.sequence + 1, query: '' }));
        setActiveTab(destination);
      }} />
      {globalSearch}
    </SafeAreaView>
  );
}

const makeStyles = (palette: StitchPalette) => StyleSheet.create({
  root: { flex: 1, backgroundColor: palette.bg },
  screenBody: { flex: 1, paddingBottom: 82 },
  flex: { flex: 1 },
  secondaryLayout: { flex: 1, paddingHorizontal: 18, paddingTop: 8 },
  staffTopBar: { zIndex: 3, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  staffLogo: { marginLeft: -8 },
  staffTopActions: { flexDirection: 'row', alignItems: 'center', marginRight: -8 },
  staffIconButton: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center' },
  bellBadge: { position: 'absolute', top: 1, right: 0, minWidth: 16, height: 16, borderRadius: 8, paddingHorizontal: 3, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.primary },
  bellBadgeText: { color: palette.onPrimary, fontSize: 9, fontWeight: '800' },
  bellDot: { position: 'absolute', top: 10, right: 9, width: 8, height: 8, borderRadius: 4, backgroundColor: palette.crimson, borderWidth: 1.5, borderColor: palette.bg },
  homeHeading: { marginTop: 4, marginBottom: 14 },
  fallbackHeading: { fontFamily: undefined, fontWeight: '800' },
  fallbackBody: { fontFamily: undefined },
  scrollContent: { flexGrow: 1, paddingTop: 8, paddingBottom: 112, paddingHorizontal: 16 },
  content: { width: '100%', maxWidth: 448, alignSelf: 'center' },
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 9, flexShrink: 1 },
  brandLogo: { width: 54, height: 42 },
  userIdentity: { minWidth: 0, borderLeftWidth: 1, borderLeftColor: palette.outline, paddingLeft: 9 },
  welcomeBack: { color: palette.textMuted, fontSize: 9, lineHeight: 12 },
  userName: { color: palette.text, fontSize: 11, fontWeight: '800', maxWidth: 90 },
  topActions: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  headerAction: { width: 34, height: 36, borderRadius: 10, backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.outline, alignItems: 'center', justifyContent: 'center' },
  refreshButton: { width: 42, height: 42, borderRadius: 14, backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.outline, alignItems: 'center', justifyContent: 'center' },
  homeHeader: { minHeight: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14 },
  homeLogo: { width: 42, height: 34 },
  homeHeaderCopy: { flex: 1, minWidth: 0 },
  homeTitle: { color: palette.text, fontFamily: 'LexendBold', fontSize: 20, lineHeight: 25, fontWeight: 'normal' },
  homeSubtitle: { color: palette.textMuted, fontFamily: 'InstrumentMedium', fontSize: 12, lineHeight: 16, marginTop: 2, fontVariant: ['tabular-nums'] },
  headerSearch: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  greetingBlock: { marginBottom: 20 },
  pageTitle: { color: palette.text, fontSize: 19, lineHeight: 25, fontWeight: '800', letterSpacing: -0.3, marginTop: 5 },
  greetingTitle: { color: palette.text, fontSize: 20, lineHeight: 26, fontWeight: '800', letterSpacing: -0.45 },
  greetingBody: { color: palette.textMuted, fontSize: 13, lineHeight: 19, marginTop: 5 },
  searchBox: { height: 46, borderWidth: 1, borderColor: palette.outline, borderRadius: 14, backgroundColor: palette.surface, flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 13, marginBottom: 14 },
  searchInput: { flex: 1, color: palette.text, fontSize: 13, paddingVertical: 0 },
  skeletonGroup: { marginTop: 4 },
  helpRowButton: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.outline, borderRadius: 16, padding: 14, marginTop: 12, ...shadows.card },
  helpRowIcon: { width: 38, height: 38, borderRadius: 12, backgroundColor: palette.purpleBg, alignItems: 'center', justifyContent: 'center' },
  helpRowCopy: { flex: 1 },
  helpRowTitle: { color: palette.text, fontSize: 13, fontWeight: '800' },
  helpRowSubtitle: { color: palette.textMuted, fontSize: 11, marginTop: 2 },
  errorCard: { backgroundColor: palette.crimsonBg, borderColor: palette.crimsonBg, borderWidth: 1, borderRadius: 13, padding: 12, marginBottom: 12 },
  errorTitle: { color: palette.crimson, fontSize: 11, fontWeight: '800' },
  errorText: { color: palette.crimson, fontSize: 10, lineHeight: 15, marginTop: 3 },
  emptyCard: { minHeight: 260, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 28, paddingVertical: 32 },
  emptyIcon: { width: 56, height: 56, borderRadius: 28, backgroundColor: palette.purpleBg, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  emptyTitle: { color: palette.text, fontFamily: 'LexendBold', fontSize: 18, lineHeight: 24, fontWeight: 'normal', textAlign: 'center' },
  emptyText: { color: palette.textMuted, fontFamily: 'InstrumentMedium', fontSize: 13, lineHeight: 19, marginTop: 6, textAlign: 'center', maxWidth: 300 },
  emptyMeta: { color: palette.textMuted, fontFamily: 'InstrumentMedium', fontSize: 11, marginTop: 12, textAlign: 'center' },
  childList: { gap: 12 },
  childCard: { overflow: 'hidden', borderWidth: 1, borderRadius: 16, padding: 16, gap: 12, shadowColor: '#141413', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.06, shadowRadius: 12, elevation: 2 },
  childCardLate: { backgroundColor: palette.surfaceLow, borderColor: palette.mode === 'dark' ? 'rgba(239,68,68,0.45)' : 'rgba(186,26,26,0.35)' },
  toneStripe: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 4 },
  statusPillOver: { backgroundColor: palette.crimson },
  statusTextOver: { color: '#FFFFFF' },
  childCardSoon: { backgroundColor: palette.surfaceLow, borderColor: palette.outline },
  childCardActive: { backgroundColor: palette.surfaceLow, borderColor: 'rgba(120,117,107,0.45)' },
  childHeader: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 },
  childIdentity: { flex: 1, minWidth: 0 },
  childTitleRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 8, rowGap: 2 },
  childName: { color: palette.text, fontFamily: 'LexendBold', fontSize: 17, lineHeight: 21, fontWeight: 'normal', flexShrink: 1 },
  childAgePlan: { color: palette.textMuted, fontFamily: 'InstrumentMedium', fontSize: 12, lineHeight: 16, fontVariant: ['tabular-nums'] },
  parentName: { color: palette.textMuted, fontFamily: 'InstrumentMedium', fontSize: 13, lineHeight: 18, marginTop: 2 },
  careNote: { color: palette.crimson, fontSize: 10, fontWeight: '700', marginTop: 2 },
  timerIndicator: { marginTop: -4, marginRight: -2 },
  statusPill: { maxWidth: 118, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, alignItems: 'center', flexShrink: 0 },
  statusPillLate: { backgroundColor: 'rgba(220,38,38,0.15)' },
  statusPillSoon: { backgroundColor: 'rgba(245,158,11,0.16)' },
  statusPillActive: { backgroundColor: 'rgba(16,185,129,0.15)' },
  statusText: { fontSize: 11, lineHeight: 15, fontWeight: '600' },
  statusTextLate: { color: palette.crimson },
  statusTextSoon: { color: (palette.mode === 'dark' ? '#FBBF24' : '#78350F') },
  statusTextActive: { color: (palette.mode === 'dark' ? '#4ADE80' : '#166534') },
  statusPillOpen: { backgroundColor: 'rgba(98,50,136,0.12)' },
  statusTextOpen: { color: palette.primary },
  childTimeRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  childTimeText: { color: palette.text, fontFamily: 'InstrumentMedium', fontSize: 13, lineHeight: 18, fontWeight: 'normal', fontVariant: ['tabular-nums'] },
  childActionsColumn: { flexDirection: 'column', gap: 8, paddingTop: 4 },
  childActionsRow: { flexDirection: 'row', gap: 8 },
  callButton: { flex: 1, minHeight: 36, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: 999, backgroundColor: palette.text, paddingHorizontal: 10 },
  callText: { color: palette.bg, fontFamily: 'InstrumentMedium', fontSize: 12, fontWeight: 'normal' },
  extendButton: { flex: 1, minHeight: 36, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: 999, backgroundColor: palette.surface, paddingHorizontal: 10, shadowColor: '#141413', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.08, shadowRadius: 3, elevation: 1 },
  extendText: { color: palette.text, fontFamily: 'InstrumentMedium', fontSize: 12, fontWeight: 'normal' },
  checkoutButton: { width: '100%', minHeight: 36, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: 999, backgroundColor: palette.accentYellow, paddingHorizontal: 12 },
  checkoutPressed: { opacity: 0.9, transform: [{ scale: 0.99 }] },
  checkoutText: { color: palette.onAccentYellow, fontFamily: 'InstrumentMedium', fontSize: 12, fontWeight: 'normal' },
  busyButton: { opacity: 0.55 },
  signOutButton: { minHeight: 45, borderRadius: 13, borderWidth: 1, borderColor: palette.outline, backgroundColor: palette.surface, alignItems: 'center', justifyContent: 'center', marginTop: 20 },
  signOutText: { color: palette.text, fontSize: 11, fontWeight: '700' },
  tabBar: { position: 'absolute', zIndex: 12, left: 13, right: 13, bottom: 16, maxWidth: 358, alignSelf: 'center', minHeight: 60, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around', gap: 4, backgroundColor: 'rgba(255,255,255,0.72)', borderWidth: 1, borderColor: 'rgba(20,20,19,0.10)', borderRadius: 999, paddingHorizontal: 6, paddingVertical: 6, shadowColor: '#141413', shadowOffset: { width: 0, height: 7 }, shadowOpacity: 0.12, shadowRadius: 20, elevation: 10 },
  tabActive: { flex: 1, minWidth: 0, alignItems: 'center', justifyContent: 'center', height: 48, borderRadius: 999, backgroundColor: 'rgba(98,50,136,0.15)' },
  tabItem: { flex: 1, minWidth: 0, alignItems: 'center', justifyContent: 'center', height: 48, borderRadius: 999 },
  pressed: { opacity: 0.82, transform: [{ scale: 0.99 }] },
});
