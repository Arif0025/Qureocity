import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useFonts } from 'expo-font';
import { supabase } from '../lib/supabase';
import { useAppTheme, type StitchPalette } from '../theme/ThemeContext';
import Icon from '../components/Icon';
import NativeMessageComposer from '../components/NativeMessageComposer';
import SlidingTabIndicator from '../components/SlidingTabIndicator';
import { AutoHeight, Collapsible, FadeSwap, PopIn, TurningChevron } from '../components/Motion';
import { ConfirmationLayer, useConfirmation } from '../components/ThemedConfirmation';
import type { MessageTemplateEvent, MessageTemplateValues } from '../lib/messageTemplates';

export type PartyStatus = 'pending' | 'quoted' | 'confirmed' | 'cancelled';
export type PartyBooking = {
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
  status: PartyStatus;
  created_at: string;
  reviewed_at?: string | null;
  special_notes?: string | null;
  customer_accepted_at?: string | null;
  confirmed_at?: string | null;
  cancelled_at?: string | null;
  cancel_reason?: string | null;
  cancelled_after_confirm?: boolean | null;
  cancel_revenue_deduction?: number | null;
  confirmed_revenue_price?: number | null;
  revenue_price_override?: number | null;
  edited_at?: string | null;
};
type PartyDetail = PartyBooking & {
  confirmed_by_name?: string | null;
  accepted_by_name?: string | null;
  cancelled_by_name?: string | null;
  reviewed_by_name?: string | null;
  edits?: { edited_at: string; edited_by_name: string | null; changes: Record<string, { from: unknown; to: unknown }> }[];
};
type Tab = 'requests' | 'upcoming' | 'past';
type Draft = { phone: string; event: MessageTemplateEvent; title: string; values: MessageTemplateValues; initialMessage: string };

const TABS: { key: Tab; label: string }[] = [
  { key: 'requests', label: 'Requests' },
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'past', label: 'Past' },
];
const PAGE = 30;
const DAY = 86_400_000;
const MIGRATION_HINT = 'Run migration 0147 (party booking workflow) in Supabase to use this.';

const istDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(iso));
const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
const dateLong = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const dateShort = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' });
const stamp = (iso: string) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const inr = (value: number | null | undefined) => value == null ? '—' : `₹${Number(value).toLocaleString('en-IN')}`;
const areaLabel = (area: string) => area === 'entire_play_area' ? 'Entire play area' : 'Party room';
const durationLabel = (minutes: number) => minutes % 60 === 0 ? `${minutes / 60} hr` : minutes > 60 ? `${Math.floor(minutes / 60)} hr ${minutes % 60} min` : `${minutes} min`;
const partyAmount = (row: PartyBooking) => row.revenue_price_override ?? row.confirmed_revenue_price ?? row.admin_quote ?? row.plan_price;
const relativeDay = (iso: string) => {
  const today = istDay(new Date().toISOString());
  const day = istDay(iso);
  if (day === today) return 'Today';
  if (day === istDay(new Date(Date.now() + DAY).toISOString())) return 'Tomorrow';
  return new Date(iso).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'short' });
};
const friendlyError = (error: { message?: string; code?: string } | null | undefined) => {
  if (!error) return '';
  if (error.code === 'PGRST202' || error.code === '42883' || /could not find the function/i.test(error.message ?? '')) return MIGRATION_HINT;
  return error.message ?? 'Something went wrong.';
};

function statusTone(row: PartyBooking, palette: StitchPalette) {
  const dark = palette.mode === 'dark';
  if (row.status === 'pending') return { label: row.custom_request ? 'Needs quote' : 'Requested', bg: palette.amberBg, fg: dark ? '#FCD34D' : '#92400E' };
  if (row.status === 'quoted') return { label: 'Quoted', bg: palette.indigoBg, fg: dark ? '#C7D2FE' : '#3730A3' };
  if (row.status === 'cancelled') return { label: row.cancelled_after_confirm ? 'Cancelled' : 'Declined', bg: palette.crimsonBg, fg: palette.crimson };
  if (new Date(row.ends_at).getTime() < Date.now()) return { label: 'Done', bg: palette.slateBg, fg: palette.textMuted };
  return { label: 'Confirmed', bg: palette.emeraldBg, fg: palette.emerald };
}

export default function AdminParties({ onBack, embedded = false, backLabel = 'Back', initialTab = 'requests' }: {
  onBack: () => void;
  embedded?: boolean;
  backLabel?: string;
  initialTab?: Tab;
}) {
  const { palette } = useAppTheme();
  const styles = useMemo(() => makeStyles(palette, embedded), [palette, embedded]);
  const [fontsLoaded] = useFonts({ LexendBold: require('../../assets/Lexend-Bold.ttf'), InstrumentMedium: require('../../assets/InstrumentSans-Medium.ttf') });
  const heading = fontsLoaded && styles.lexend;
  const body = fontsLoaded && styles.instrument;
  const { confirm } = useConfirmation();

  const [tab, setTab] = useState<Tab>(initialTab);
  const [tabDirection, setTabDirection] = useState(0);
  const [rows, setRows] = useState<PartyBooking[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [counts, setCounts] = useState<{ requests: number; upcoming: number }>({ requests: 0, upcoming: 0 });

  const [detailId, setDetailId] = useState<string | null>(null);
  const [detail, setDetail] = useState<PartyDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [quoteDraft, setQuoteDraft] = useState('');
  const [editing, setEditing] = useState<PartyBooking | null>(null);
  const [cancelling, setCancelling] = useState<PartyBooking | null>(null);
  const [messageDraft, setMessageDraft] = useState<Draft | null>(null);
  const pendingDraft = useRef<Draft | null>(null);

  const query = useCallback((which: Tab, offset: number) => {
    const nowIso = new Date().toISOString();
    const base = supabase.from('party_bookings').select('*');
    if (which === 'requests') return base.in('status', ['pending', 'quoted']).order('starts_at', { ascending: true }).range(offset, offset + PAGE - 1);
    if (which === 'upcoming') return base.eq('status', 'confirmed').gte('ends_at', nowIso).order('starts_at', { ascending: true }).range(offset, offset + PAGE - 1);
    return base.or(`status.eq.cancelled,and(status.eq.confirmed,ends_at.lt.${nowIso})`).order('starts_at', { ascending: false }).range(offset, offset + PAGE - 1);
  }, []);

  const loadCounts = useCallback(async () => {
    const nowIso = new Date().toISOString();
    const [requests, upcoming] = await Promise.all([
      supabase.from('party_bookings').select('id', { count: 'exact', head: true }).in('status', ['pending', 'quoted']),
      supabase.from('party_bookings').select('id', { count: 'exact', head: true }).eq('status', 'confirmed').gte('ends_at', nowIso),
    ]);
    setCounts({ requests: requests.count ?? 0, upcoming: upcoming.count ?? 0 });
  }, []);

  const load = useCallback(async (which: Tab, mode: 'initial' | 'refresh' | 'quiet' = 'initial') => {
    if (mode === 'initial') setLoading(true);
    if (mode === 'refresh') setRefreshing(true);
    const { data, error: loadError } = await query(which, 0);
    if (loadError) setError(friendlyError(loadError));
    else {
      setError('');
      const page = (data ?? []) as PartyBooking[];
      setRows(page);
      setHasMore(page.length === PAGE);
    }
    setLoading(false);
    setRefreshing(false);
    void loadCounts();
  }, [loadCounts, query]);

  const loadMore = async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    const { data, error: loadError } = await query(tab, rows.length);
    if (loadError) setError(friendlyError(loadError));
    else {
      const page = (data ?? []) as PartyBooking[];
      setRows(current => [...current, ...page.filter(row => !current.some(existing => existing.id === row.id))]);
      setHasMore(page.length === PAGE);
    }
    setLoadingMore(false);
  };

  useEffect(() => { void load(tab); }, [load, tab]);

  const loadDetail = useCallback(async (id: string, fallback?: PartyBooking) => {
    setDetailLoading(true);
    const { data, error: detailError } = await supabase.rpc('admin_party_booking_detail', { p_booking_id: id });
    if (!detailError && data) setDetail(data as PartyDetail);
    else if (fallback) setDetail({ ...fallback });
    else {
      const { data: row } = await supabase.from('party_bookings').select('*').eq('id', id).maybeSingle();
      if (row) setDetail(row as PartyDetail);
    }
    setDetailLoading(false);
  }, []);

  // Live: another admin's change (or a new request) shows up without a refresh.
  const liveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const detailIdRef = useRef(detailId);
  detailIdRef.current = detailId;
  useEffect(() => {
    const channel = supabase.channel('mobile-admin-parties')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'party_bookings' }, () => {
        if (liveTimer.current) clearTimeout(liveTimer.current);
        liveTimer.current = setTimeout(() => {
          void load(tabRef.current, 'quiet');
          if (detailIdRef.current) void loadDetail(detailIdRef.current);
        }, 400);
      })
      .subscribe();
    return () => {
      if (liveTimer.current) clearTimeout(liveTimer.current);
      void supabase.removeChannel(channel);
    };
  }, [load, loadDetail]);

  const selectTab = (next: Tab) => {
    if (next === tab) return;
    setTabDirection(TABS.findIndex(item => item.key === next) > TABS.findIndex(item => item.key === tab) ? 1 : -1);
    setRows([]);
    setTab(next);
  };

  const openDetail = (row: PartyBooking) => {
    setActionError('');
    setHistoryOpen(false);
    setQuoteDraft(row.admin_quote != null ? String(row.admin_quote) : '');
    setDetail(row);
    setDetailId(row.id);
    void loadDetail(row.id, row);
  };
  const closeDetail = () => { if (!busy) { setDetailId(null); } };

  const messageValues = (row: PartyBooking, quote?: number | null): MessageTemplateValues => ({
    parent_name: row.parent_name,
    child_name: row.child_name,
    plan_name: row.plan_name,
    party_datetime: `${dateLong(row.starts_at)}, ${clock(row.starts_at)}`,
    quote_amount: inr(quote ?? row.admin_quote),
    business_name: 'QureoCity',
  });
  const draftFor = (row: PartyBooking, kind: 'confirmed' | 'cancelled' | 'quoted', quote?: number | null): Draft => ({
    phone: row.phone,
    event: kind === 'confirmed' ? 'party_approved' : kind === 'cancelled' ? 'party_declined' : 'party_quote',
    title: kind === 'confirmed' ? 'Party confirmed' : kind === 'cancelled' ? (row.status === 'confirmed' ? 'Party cancelled' : 'Party declined') : 'Send party quote',
    values: messageValues(row, quote),
    initialMessage: kind === 'confirmed'
      ? 'Hi {{parent_name}}, {{child_name}}’s party at {{business_name}} is confirmed for {{party_datetime}}. We look forward to celebrating with you!'
      : kind === 'cancelled'
        ? 'Hi {{parent_name}}, we’re sorry, but {{child_name}}’s party booking for {{party_datetime}} has been cancelled. Please reply if you would like to choose another date.'
        : 'Hi {{parent_name}}, we have prepared a quote of {{quote_amount}} for {{child_name}}’s party request. Requested start: {{party_datetime}}. Please reply if you would like to discuss or confirm it.',
  });
  // Close the sheet first so the message composer never stacks on top of it.
  const offerMessage = (draft: Draft) => {
    pendingDraft.current = draft;
    setDetailId(null);
    setEditing(null);
    setCancelling(null);
    setTimeout(() => {
      if (pendingDraft.current) { setMessageDraft(pendingDraft.current); pendingDraft.current = null; }
    }, 320);
  };

  const afterChange = () => { void load(tab, 'quiet'); };

  const confirmBooking = (row: PartyBooking) => {
    confirm('Confirm this party?', `${row.child_name}’s party on ${dateLong(row.starts_at)} at ${clock(row.starts_at)} will be confirmed and counted in revenue today.`, [
      { text: 'Not now', style: 'cancel' },
      { text: 'Confirm party', onPress: async () => {
        setBusy(true); setActionError('');
        const { error: updateError } = await supabase.from('party_bookings').update({ status: 'confirmed' }).eq('id', row.id).eq('status', 'pending');
        setBusy(false);
        if (updateError) { setActionError(friendlyError(updateError)); return; }
        afterChange();
        offerMessage(draftFor(row, 'confirmed'));
      } },
    ]);
  };

  const customerAccepted = (row: PartyBooking) => {
    confirm('Customer accepted the quote?', `This records that ${row.parent_name} accepted ${inr(row.admin_quote)} and confirms ${row.child_name}’s party.`, [
      { text: 'Not yet', style: 'cancel' },
      { text: 'Yes, confirm party', onPress: async () => {
        setBusy(true); setActionError('');
        let { error: rpcError } = await supabase.rpc('admin_party_customer_accepted', { p_booking_id: row.id });
        if (rpcError && friendlyError(rpcError) === MIGRATION_HINT) {
          ({ error: rpcError } = await supabase.from('party_bookings').update({ status: 'confirmed' }).eq('id', row.id).eq('status', 'quoted'));
        }
        setBusy(false);
        if (rpcError) { setActionError(friendlyError(rpcError)); return; }
        afterChange();
        offerMessage(draftFor(row, 'confirmed'));
      } },
    ]);
  };

  const saveQuote = async (row: PartyBooking) => {
    const amount = Number(quoteDraft);
    if (!quoteDraft.trim() || !Number.isFinite(amount) || amount < 0) { setActionError('Enter the quote amount in rupees.'); return; }
    setBusy(true); setActionError('');
    const { error: updateError } = await supabase.from('party_bookings').update({ status: 'quoted', admin_quote: amount }).eq('id', row.id).in('status', ['pending', 'quoted']);
    setBusy(false);
    if (updateError) { setActionError(friendlyError(updateError)); return; }
    afterChange();
    offerMessage(draftFor({ ...row, admin_quote: amount }, 'quoted', amount));
  };

  const call = (phone: string) => { void Linking.openURL(`tel:${phone}`); };

  // Rows, grouped by day on Upcoming.
  const sections = useMemo(() => {
    if (tab !== 'upcoming') return [{ title: '', rows }];
    const groups: { title: string; rows: PartyBooking[] }[] = [];
    rows.forEach(row => {
      const title = relativeDay(row.starts_at);
      const last = groups[groups.length - 1];
      if (last && last.title === title) last.rows.push(row);
      else groups.push({ title, rows: [row] });
    });
    return groups;
  }, [rows, tab]);

  const tabIndex = TABS.findIndex(item => item.key === tab);
  const emptyText = tab === 'requests' ? 'No party requests waiting.' : tab === 'upcoming' ? 'No confirmed parties coming up.' : 'No past or cancelled parties yet.';

  const renderRow = (row: PartyBooking, index: number) => {
    const tone = statusTone(row, palette);
    const guests = `${row.kids_count} kids · ${row.adults_count} adults`;
    return (
      <Pressable key={row.id} accessibilityRole="button" accessibilityLabel={`${row.child_name}'s party, ${tone.label}`}
        onPress={() => openDetail(row)}
        style={({ pressed }) => [styles.row, index > 0 && styles.rowDivider, pressed && styles.pressed]}>
        <View style={styles.dateBlock}>
          <Text style={[styles.dateDay, heading]}>{new Date(row.starts_at).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric' })}</Text>
          <Text style={[styles.dateMonth, body]}>{new Date(row.starts_at).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', month: 'short' }).toUpperCase()}</Text>
        </View>
        <View style={styles.rowCopy}>
          <View style={styles.rowTitleLine}>
            <Text numberOfLines={1} style={[styles.rowTitle, heading]}>{row.child_name}</Text>
            <View style={[styles.tag, { backgroundColor: tone.bg }]}><Text style={[styles.tagText, body, { color: tone.fg }]}>{tone.label}</Text></View>
          </View>
          <Text numberOfLines={1} style={[styles.rowMeta, body]}>{clock(row.starts_at)} – {clock(row.ends_at)} · {areaLabel(row.area_type)}</Text>
          <Text numberOfLines={1} style={[styles.rowMeta, body]}>{row.custom_request ? 'Custom party' : row.plan_name} · {guests}</Text>
          {row.special_notes ? <Text numberOfLines={1} style={[styles.rowNote, body]}>Note: {row.special_notes}</Text> : null}
        </View>
        <View style={styles.rowSide}>
          <Text style={[styles.rowAmount, body]}>{row.status === 'pending' && row.custom_request ? 'Quote' : inr(partyAmount(row))}</Text>
          <Icon name="chevronRight" size={14} color={palette.textMuted} />
        </View>
      </Pressable>
    );
  };

  const d = detail;
  const dTone = d ? statusTone(d, palette) : null;
  const upcomingConfirmed = d?.status === 'confirmed' && new Date(d.ends_at).getTime() > Date.now();

  return (
    <View style={styles.root}>
      <NativeMessageComposer open={Boolean(messageDraft)} onClose={() => setMessageDraft(null)}
        title={messageDraft?.title ?? 'Message family'} phone={messageDraft?.phone ?? ''}
        event={messageDraft?.event ?? 'party_approved'} values={messageDraft?.values ?? {}}
        initialMessage={messageDraft?.initialMessage ?? ''} canManageTemplates />

      <View style={styles.pageHeader}>
        <Pressable accessibilityRole="button" accessibilityLabel={`Back to ${backLabel}`} onPress={onBack} style={styles.backButton} hitSlop={6}>
          <Icon name="chevronLeft" size={22} color={palette.text} />
        </Pressable>
        <Text accessibilityRole="header" numberOfLines={1} style={[styles.pageTitle, heading]}>Parties</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Refresh parties" hitSlop={10}
          onPress={() => void load(tab, 'refresh')} style={({ pressed }) => [styles.refresh, pressed && styles.pressed]}>
          <Icon name="refresh" size={18} color={palette.textMuted} />
        </Pressable>
      </View>

      <View style={styles.tabsWrap}>
        <View accessibilityRole="tablist" style={styles.tabs}>
          <SlidingTabIndicator index={tabIndex} count={TABS.length} inset={3} gap={0} color={palette.surfaceHighest} />
          {TABS.map(item => {
            const on = item.key === tab;
            const count = item.key === 'requests' ? counts.requests : item.key === 'upcoming' ? counts.upcoming : 0;
            return (
              <Pressable key={item.key} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => selectTab(item.key)} style={styles.tab}>
                <Text style={[styles.tabText, on && styles.tabTextOn, body]}>{item.label}</Text>
                {count > 0 ? <View style={[styles.tabCount, item.key === 'requests' && { backgroundColor: palette.amberBg }]}><Text style={[styles.tabCountText, body]}>{count}</Text></View> : null}
              </Pressable>
            );
          })}
        </View>
      </View>

      <FadeSwap swapKey={tab} direction={tabDirection} style={styles.flex}>
        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(tab, 'refresh')} tintColor={palette.primary} colors={[palette.primary]} />}
          onScroll={({ nativeEvent }) => {
            const { contentOffset, contentSize, layoutMeasurement } = nativeEvent;
            if (contentOffset.y + layoutMeasurement.height > contentSize.height - 240) void loadMore();
          }} scrollEventThrottle={200}>
          {error ? <View accessibilityRole="alert" style={styles.errorBox}><Text style={[styles.errorText, body]}>{error}</Text></View> : null}
          {loading && rows.length === 0 ? <ActivityIndicator color={palette.primary} style={styles.loading} /> : rows.length === 0 ? (
            <View style={styles.empty}>
              <View style={styles.emptyIcon}><Icon name="party" size={22} color={palette.primary} /></View>
              <Text style={[styles.emptyText, body]}>{emptyText}</Text>
            </View>
          ) : (
            <AutoHeight>
              {sections.map(section => (
                <View key={section.title || 'all'} style={styles.section}>
                  {section.title ? <Text style={[styles.sectionTitle, body]}>{section.title.toUpperCase()}</Text> : null}
                  {section.rows.map((row, index) => renderRow(row, index))}
                </View>
              ))}
            </AutoHeight>
          )}
          {loadingMore ? <ActivityIndicator color={palette.primary} style={styles.loading} /> : null}
        </ScrollView>
      </FadeSwap>

      {/* Party detail */}
      <Modal visible={Boolean(detailId)} transparent animationType="fade" onRequestClose={closeDetail} statusBarTranslucent>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.scrim}>
          <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={closeDetail} />
          {d && dTone ? <PopIn style={styles.sheet}>
            <View style={styles.sheetHeader}>
              <View style={styles.flex}>
                <Text numberOfLines={1} style={[styles.sheetTitle, heading]}>{d.child_name}’s party</Text>
                <View style={styles.sheetSubline}>
                  <View style={[styles.tag, { backgroundColor: dTone.bg }]}><Text style={[styles.tagText, body, { color: dTone.fg }]}>{dTone.label}</Text></View>
                  <Text numberOfLines={1} style={[styles.rowMeta, body]}>{d.custom_request ? 'Custom party' : d.plan_name}</Text>
                </View>
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel={`Call ${d.parent_name}`} hitSlop={8} onPress={() => call(d.phone)} style={styles.headerIcon}>
                <Icon name="phone" size={19} color={palette.primary} />
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={`Message ${d.parent_name}`} hitSlop={8}
                onPress={() => offerMessage(draftFor(d, d.status === 'quoted' || (d.status === 'pending' && d.custom_request) ? 'quoted' : d.status === 'cancelled' ? 'cancelled' : 'confirmed'))} style={styles.headerIcon}>
                <Icon name="message" size={19} color={palette.primary} />
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="Close" hitSlop={8} onPress={closeDetail} style={styles.headerIcon}>
                <Icon name="close" size={20} color={palette.textMuted} />
              </Pressable>
            </View>

            <ScrollView style={styles.sheetBody} contentContainerStyle={styles.sheetBodyContent} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              <View style={styles.infoGrid}>
                <InfoRow styles={styles} body={body} icon="calendar" label="When" value={`${dateLong(d.starts_at)}\n${clock(d.starts_at)} – ${clock(d.ends_at)} · ${durationLabel(d.duration_minutes)}`} />
                <InfoRow styles={styles} body={body} icon="home" label="Area" value={areaLabel(d.area_type)} />
                <InfoRow styles={styles} body={body} icon="customers" label="Guests" value={`${d.kids_count} kids · ${d.adults_count} adults`} />
                <InfoRow styles={styles} body={body} icon="profile" label="Parent" value={`${d.parent_name} · ${d.phone}`} />
                <InfoRow styles={styles} body={body} icon="rupee" label={d.custom_request ? 'Quote' : 'Package price'}
                  value={d.custom_request ? (d.admin_quote != null ? inr(d.admin_quote) : 'Not quoted yet') : inr(d.admin_quote ?? d.plan_price)} />
              </View>

              {d.request_message ? <View style={styles.noteBlock}>
                <Text style={[styles.blockLabel, body]}>FAMILY’S REQUEST</Text>
                <Text style={[styles.noteText, body]}>{d.request_message}</Text>
              </View> : null}
              <View style={styles.noteBlock}>
                <Text style={[styles.blockLabel, body]}>SPECIAL NOTES</Text>
                <Text style={[styles.noteText, body, !d.special_notes && { color: palette.textMuted }]}>{d.special_notes || 'Nothing outside the usual. Add notes with Edit.'}</Text>
              </View>

              {d.status === 'cancelled' ? <View style={styles.noteBlock}>
                <Text style={[styles.blockLabel, body]}>{d.cancelled_after_confirm ? 'CANCELLATION' : 'DECLINED'}</Text>
                <Text style={[styles.noteText, body]}>{d.cancel_reason || 'No reason recorded.'}</Text>
                {d.cancelled_after_confirm ? <Text style={[styles.rowMeta, body]}>
                  {Number(d.cancel_revenue_deduction ?? 0) > 0 ? `${inr(d.cancel_revenue_deduction)} deducted from revenue` : 'Revenue kept (no deduction)'}
                </Text> : null}
              </View> : null}

              <Text style={[styles.blockLabel, body, styles.timelineLabel]}>TIMELINE</Text>
              <Timeline styles={styles} body={body} palette={palette} items={[
                { label: 'Requested', at: d.created_at, done: true },
                ...(d.custom_request ? [{ label: d.admin_quote != null ? `Quoted ${inr(d.admin_quote)}` : 'Quote', at: d.status === 'pending' ? null : (d.customer_accepted_at ? null : d.reviewed_at), done: d.status !== 'pending' && (d.admin_quote != null) }] : []),
                ...(d.custom_request ? [{ label: 'Customer accepted', at: d.customer_accepted_at ?? null, by: d.accepted_by_name, done: Boolean(d.customer_accepted_at) }] : []),
                { label: 'Confirmed', at: d.confirmed_at ?? (d.status === 'confirmed' ? d.reviewed_at : null), by: d.confirmed_by_name, done: d.status === 'confirmed' || Boolean(d.cancelled_after_confirm) },
                ...(d.status === 'cancelled' ? [{ label: d.cancelled_after_confirm ? 'Cancelled' : 'Declined', at: d.cancelled_at ?? d.reviewed_at ?? null, by: d.cancelled_by_name, done: true, bad: true }] : []),
              ]} />

              {d.edits && d.edits.length > 0 ? <View style={styles.historyWrap}>
                <Pressable accessibilityRole="button" accessibilityState={{ expanded: historyOpen }} onPress={() => setHistoryOpen(open => !open)} style={styles.historyHeader}>
                  <Text style={[styles.blockLabel, body]}>EDIT HISTORY · {d.edits.length}</Text>
                  <TurningChevron open={historyOpen}><Icon name="chevronRight" size={12} color={palette.textMuted} /></TurningChevron>
                </Pressable>
                <Collapsible open={historyOpen}>
                  {d.edits.map((edit, index) => <View key={`${edit.edited_at}-${index}`} style={[styles.editRow, index > 0 && styles.rowDivider]}>
                    <Text style={[styles.rowMeta, body]}>{stamp(edit.edited_at)} · {edit.edited_by_name ?? 'Admin'}</Text>
                    {Object.entries(edit.changes ?? {}).map(([field, change]) => <Text key={field} style={[styles.editText, body]}>{describeChange(field, change)}</Text>)}
                  </View>)}
                </Collapsible>
              </View> : null}

              {detailLoading ? <ActivityIndicator color={palette.primary} style={styles.loading} /> : null}
              {actionError ? <Text accessibilityRole="alert" style={[styles.errorInline, body]}>{actionError}</Text> : null}
            </ScrollView>

            <View style={styles.sheetFooter}>
              {d.status === 'pending' && d.custom_request ? <>
                <View style={styles.quoteField}>
                  <Text style={[styles.quotePrefix, body]}>₹</Text>
                  <TextInput value={quoteDraft} onChangeText={setQuoteDraft} keyboardType="decimal-pad" placeholder="Quote amount"
                    placeholderTextColor={palette.textMuted} style={[styles.quoteInput, body]} accessibilityLabel="Quote amount" />
                </View>
                <View style={styles.footerRow}>
                  <FooterButton styles={styles} body={body} kind="quiet" label="Decline" disabled={busy} onPress={() => setCancelling(d)} />
                  <FooterButton styles={styles} body={body} kind="primary" label="Save quote & message" busy={busy} onPress={() => void saveQuote(d)} />
                </View>
              </> : d.status === 'pending' ? <View style={styles.footerRow}>
                <FooterButton styles={styles} body={body} kind="quiet" label="Decline" disabled={busy} onPress={() => setCancelling(d)} />
                <FooterButton styles={styles} body={body} kind="quiet" label="Edit" disabled={busy} onPress={() => setEditing(d)} />
                <FooterButton styles={styles} body={body} kind="primary" label="Confirm party" busy={busy} onPress={() => confirmBooking(d)} />
              </View> : d.status === 'quoted' ? <View style={styles.footerRow}>
                <FooterButton styles={styles} body={body} kind="quiet" label="Decline" disabled={busy} onPress={() => setCancelling(d)} />
                <FooterButton styles={styles} body={body} kind="quiet" label="Edit" disabled={busy} onPress={() => setEditing(d)} />
                <FooterButton styles={styles} body={body} kind="primary" label="Customer accepted" busy={busy} onPress={() => customerAccepted(d)} />
              </View> : d.status === 'confirmed' ? <View style={styles.footerRow}>
                {upcomingConfirmed ? <FooterButton styles={styles} body={body} kind="danger" label="Cancel party" disabled={busy} onPress={() => setCancelling(d)} /> : null}
                <FooterButton styles={styles} body={body} kind="primary" label="Edit details" disabled={busy} onPress={() => setEditing(d)} />
              </View> : <View style={styles.footerRow}>
                <FooterButton styles={styles} body={body} kind="quiet" label="Close" onPress={closeDetail} />
              </View>}
            </View>
          </PopIn> : null}
        </KeyboardAvoidingView>
        {editing ? <PartyEditor key={editing.id} booking={editing} styles={styles} palette={palette} heading={heading} body={body}
          onClose={() => setEditing(null)}
          onSaved={(updated) => {
            setEditing(null);
            setDetail(current => current ? { ...current, ...updated } : current);
            if (detailId) void loadDetail(detailId);
            afterChange();
          }} /> : null}
        {cancelling ? <CancelParty key={cancelling.id} booking={cancelling} styles={styles} palette={palette} heading={heading} body={body}
          onClose={() => setCancelling(null)}
          onDone={(row) => {
            afterChange();
            offerMessage(draftFor(row, 'cancelled'));
          }} /> : null}
        <ConfirmationLayer active={Boolean(detailId)} />
      </Modal>
    </View>
  );
}

type Styles = ReturnType<typeof makeStyles>;
type FontStyle = false | { fontFamily: string; fontWeight: 'normal' };

function InfoRow({ styles, body, icon, label, value }: { styles: Styles; body: FontStyle; icon: 'calendar' | 'home' | 'customers' | 'profile' | 'rupee'; label: string; value: string }) {
  const { palette } = useAppTheme();
  return <View style={styles.infoRow}>
    <View style={styles.infoIcon}><Icon name={icon} size={15} color={palette.textMuted} /></View>
    <Text style={[styles.infoLabel, body]}>{label}</Text>
    <Text style={[styles.infoValue, body]}>{value}</Text>
  </View>;
}

function Timeline({ styles, body, palette, items }: { styles: Styles; body: FontStyle; palette: StitchPalette; items: { label: string; at?: string | null; by?: string | null; done: boolean; bad?: boolean }[] }) {
  return <View style={styles.timeline}>
    {items.map((item, index) => {
      const color = item.bad ? palette.crimson : item.done ? palette.emerald : palette.outline;
      return <View key={`${item.label}-${index}`} style={styles.timelineRow}>
        <View style={styles.timelineRail}>
          <View style={[styles.timelineDot, { backgroundColor: item.done ? color : 'transparent', borderColor: color }]} />
          {index < items.length - 1 ? <View style={[styles.timelineLine, { backgroundColor: items[index + 1].done ? palette.emerald : palette.outline }]} /> : null}
        </View>
        <View style={styles.timelineCopy}>
          <Text style={[styles.timelineText, body, !item.done && { color: palette.textMuted }]}>{item.label}</Text>
          {item.at ? <Text style={[styles.rowMeta, body]}>{stamp(item.at)}{item.by ? ` · ${item.by}` : ''}</Text> : !item.done ? <Text style={[styles.rowMeta, body]}>Waiting</Text> : null}
        </View>
      </View>;
    })}
  </View>;
}

function FooterButton({ styles, body, kind, label, onPress, busy = false, disabled = false }: { styles: Styles; body: FontStyle; kind: 'primary' | 'quiet' | 'danger'; label: string; onPress: () => void; busy?: boolean; disabled?: boolean }) {
  const { palette } = useAppTheme();
  const primaryBg = palette.mode === 'dark' ? palette.accentYellow : palette.primary;
  const primaryFg = palette.mode === 'dark' ? palette.onAccentYellow : '#FFFFFF';
  return <Pressable accessibilityRole="button" disabled={busy || disabled} onPress={onPress}
    style={({ pressed }) => [styles.footerButton, kind === 'primary' && { backgroundColor: primaryBg, flex: 1.6 },
      kind === 'danger' && { backgroundColor: palette.crimsonBg }, kind === 'quiet' && { backgroundColor: palette.surfaceLow },
      (busy || disabled) && styles.disabled, pressed && styles.pressed]}>
    {busy ? <ActivityIndicator color={primaryFg} /> : <Text numberOfLines={1} style={[styles.footerButtonText, body,
      { color: kind === 'primary' ? primaryFg : kind === 'danger' ? palette.crimson : palette.text }]}>{label}</Text>}
  </Pressable>;
}

const FIELD_LABELS: Record<string, string> = {
  child_name: 'Child', parent_name: 'Parent', phone: 'Phone', plan_name: 'Plan', starts_at: 'Start', duration_minutes: 'Duration',
  area_type: 'Area', kids_count: 'Kids', adults_count: 'Adults', admin_quote: 'Quote', special_notes: 'Special notes',
};
function describeChange(field: string, change: { from: unknown; to: unknown }) {
  const show = (value: unknown) => {
    if (value == null || value === '') return 'none';
    if (field === 'starts_at') return `${dateShort(String(value))} ${clock(String(value))}`;
    if (field === 'area_type') return areaLabel(String(value));
    if (field === 'admin_quote') return inr(Number(value));
    if (field === 'duration_minutes') return durationLabel(Number(value));
    return String(value);
  };
  return `${FIELD_LABELS[field] ?? field}: ${show(change.from)} → ${show(change.to)}`;
}

function Stepper({ styles, body, label, value, onMinus, onPlus, onMinusLong, onPlusLong }: { styles: Styles; body: FontStyle; label: string; value: string; onMinus: () => void; onPlus: () => void; onMinusLong?: () => void; onPlusLong?: () => void }) {
  const { palette } = useAppTheme();
  return <View style={styles.stepperRow}>
    <Text style={[styles.fieldLabel, body]}>{label}</Text>
    <View style={styles.stepper}>
      <Pressable accessibilityRole="button" accessibilityLabel={`Decrease ${label}`} onPress={onMinus} onLongPress={onMinusLong} hitSlop={6} style={({ pressed }) => [styles.stepButton, pressed && styles.pressed]}>
        <Icon name="chevronLeft" size={16} color={palette.text} />
      </Pressable>
      <Text numberOfLines={1} style={[styles.stepValue, body]}>{value}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={`Increase ${label}`} onPress={onPlus} onLongPress={onPlusLong} hitSlop={6} style={({ pressed }) => [styles.stepButton, pressed && styles.pressed]}>
        <Icon name="chevronRight" size={16} color={palette.text} />
      </Pressable>
    </View>
  </View>;
}

function PartyEditor({ booking, styles, palette, heading, body, onClose, onSaved }: {
  booking: PartyBooking; styles: Styles; palette: StitchPalette; heading: FontStyle; body: FontStyle;
  onClose: () => void; onSaved: (row: PartyBooking) => void;
}) {
  const [childName, setChildName] = useState(booking.child_name);
  const [parentName, setParentName] = useState(booking.parent_name);
  const [phone, setPhone] = useState(booking.phone);
  const [planName, setPlanName] = useState(booking.plan_name);
  const [start, setStart] = useState(new Date(booking.starts_at).getTime());
  const [duration, setDuration] = useState(booking.duration_minutes);
  const [area, setArea] = useState(booking.area_type);
  const [kids, setKids] = useState(booking.kids_count);
  const [adults, setAdults] = useState(booking.adults_count);
  const [quote, setQuote] = useState(booking.admin_quote != null ? String(booking.admin_quote) : '');
  const [notes, setNotes] = useState(booking.special_notes ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const showQuote = booking.custom_request || booking.admin_quote != null;

  const save = async () => {
    const quoteValue = quote.trim() ? Number(quote) : null;
    if (quoteValue != null && (!Number.isFinite(quoteValue) || quoteValue < 0)) { setError('Enter a valid quote amount.'); return; }
    setSaving(true); setError('');
    const { data, error: saveError } = await supabase.rpc('admin_update_party_booking', {
      p_booking_id: booking.id,
      p_child_name: childName,
      p_parent_name: parentName,
      p_phone: phone,
      p_plan_name: planName,
      p_starts_at: new Date(start).toISOString(),
      p_duration_minutes: duration,
      p_area_type: area,
      p_kids_count: kids,
      p_adults_count: adults,
      p_admin_quote: quoteValue,
      p_special_notes: notes,
    });
    setSaving(false);
    if (saveError) { setError(friendlyError(saveError)); return; }
    onSaved(data as PartyBooking);
  };

  const field = (label: string, value: string, onChange: (text: string) => void, extra?: object) => <View style={styles.field}>
    <Text style={[styles.fieldLabel, body]}>{label}</Text>
    <TextInput value={value} onChangeText={onChange} placeholderTextColor={palette.textMuted} style={[styles.input, body]} accessibilityLabel={label} {...extra} />
  </View>;
  const endIso = new Date(start + duration * 60_000).toISOString();

  return <View style={[StyleSheet.absoluteFill, styles.scrim]}>
    <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={() => { if (!saving) onClose(); }} />
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.overlayCenter} pointerEvents="box-none">
      <PopIn style={styles.sheet}>
        <View style={styles.sheetHeader}>
          <Text style={[styles.sheetTitle, heading, styles.flex]}>Edit party</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Close" disabled={saving} onPress={onClose} hitSlop={8} style={styles.headerIcon}>
            <Icon name="close" size={20} color={palette.textMuted} />
          </Pressable>
        </View>
        <ScrollView style={styles.sheetBody} contentContainerStyle={styles.sheetBodyContent} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          <Text style={[styles.blockLabel, body]}>WHEN AND WHERE</Text>
          <Stepper styles={styles} body={body} label="Date" value={dateLong(new Date(start).toISOString())}
            onMinus={() => setStart(value => value - DAY)} onPlus={() => setStart(value => value + DAY)}
            onMinusLong={() => setStart(value => value - 7 * DAY)} onPlusLong={() => setStart(value => value + 7 * DAY)} />
          <Stepper styles={styles} body={body} label="Start time" value={clock(new Date(start).toISOString())}
            onMinus={() => setStart(value => value - 15 * 60_000)} onPlus={() => setStart(value => value + 15 * 60_000)}
            onMinusLong={() => setStart(value => value - 60 * 60_000)} onPlusLong={() => setStart(value => value + 60 * 60_000)} />
          <Stepper styles={styles} body={body} label="Duration" value={`${durationLabel(duration)} · ends ${clock(endIso)}`}
            onMinus={() => setDuration(value => Math.max(15, value - 15))} onPlus={() => setDuration(value => Math.min(600, value + 15))} />
          <Text style={[styles.hint, body]}>Hold an arrow to jump a week or an hour.</Text>
          <View style={styles.areaChoice}>
            {(['party_room', 'entire_play_area'] as const).map(option => {
              const on = area === option;
              return <Pressable key={option} accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={() => setArea(option)}
                style={[styles.areaOption, on && { backgroundColor: palette.surfaceHighest, borderColor: palette.primary }]}>
                <Text style={[styles.areaText, body, on && { color: palette.text }]}>{areaLabel(option)}</Text>
              </Pressable>;
            })}
          </View>
          <Stepper styles={styles} body={body} label="Kids" value={String(kids)} onMinus={() => setKids(value => Math.max(0, value - 1))} onPlus={() => setKids(value => Math.min(200, value + 1))}
            onMinusLong={() => setKids(value => Math.max(0, value - 5))} onPlusLong={() => setKids(value => Math.min(200, value + 5))} />
          <Stepper styles={styles} body={body} label="Adults" value={String(adults)} onMinus={() => setAdults(value => Math.max(0, value - 1))} onPlus={() => setAdults(value => Math.min(200, value + 1))}
            onMinusLong={() => setAdults(value => Math.max(0, value - 5))} onPlusLong={() => setAdults(value => Math.min(200, value + 5))} />

          <Text style={[styles.blockLabel, body, styles.blockGap]}>FAMILY AND PLAN</Text>
          {field('Child name', childName, setChildName)}
          {field('Parent name', parentName, setParentName)}
          {field('Phone', phone, setPhone, { keyboardType: 'phone-pad' })}
          {field('Plan name', planName, setPlanName)}
          {showQuote ? field('Quote (₹)', quote, setQuote, { keyboardType: 'decimal-pad', placeholder: 'No quote' }) : null}

          <Text style={[styles.blockLabel, body, styles.blockGap]}>SPECIAL NOTES</Text>
          <TextInput value={notes} onChangeText={setNotes} multiline maxLength={2000} placeholder="Anything outside the usual: theme, own cake, extra time, decorations…"
            placeholderTextColor={palette.textMuted} style={[styles.input, styles.multiline, body]} accessibilityLabel="Special notes" />
          <Text style={[styles.hint, body]}>Staff can see these notes.</Text>
          {error ? <Text accessibilityRole="alert" style={[styles.errorInline, body]}>{error}</Text> : null}
        </ScrollView>
        <View style={styles.sheetFooter}>
          <View style={styles.footerRow}>
            <FooterButton styles={styles} body={body} kind="quiet" label="Cancel" disabled={saving} onPress={onClose} />
            <FooterButton styles={styles} body={body} kind="primary" label="Save changes" busy={saving} onPress={() => void save()} />
          </View>
        </View>
      </PopIn>
    </KeyboardAvoidingView>
  </View>;
}

function CancelParty({ booking, styles, palette, heading, body, onClose, onDone }: {
  booking: PartyBooking; styles: Styles; palette: StitchPalette; heading: FontStyle; body: FontStyle;
  onClose: () => void; onDone: (row: PartyBooking) => void;
}) {
  const confirmed = booking.status === 'confirmed';
  const full = Number(partyAmount(booking) ?? 0);
  const [reason, setReason] = useState('');
  const [mode, setMode] = useState<'full' | 'custom' | 'none'>('full');
  const [amount, setAmount] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    let custom: number | null = null;
    if (confirmed && mode === 'custom') {
      custom = Number(amount);
      if (!amount.trim() || !Number.isFinite(custom) || custom < 0) { setError('Enter the amount to deduct.'); return; }
      if (custom > full) { setError(`You can deduct at most ${inr(full)}.`); return; }
    }
    setSaving(true); setError('');
    let { error: cancelError } = await supabase.rpc('admin_cancel_party_booking', {
      p_booking_id: booking.id, p_reason: reason.trim() || null, p_deduction: confirmed ? mode : 'none', p_amount: custom,
    });
    // Before 0147 is applied a request can still be declined the old way.
    if (cancelError && !confirmed && friendlyError(cancelError) === MIGRATION_HINT) {
      ({ error: cancelError } = await supabase.from('party_bookings').update({ status: 'cancelled' }).eq('id', booking.id));
    }
    setSaving(false);
    if (cancelError) { setError(friendlyError(cancelError)); return; }
    onClose();
    onDone(booking);
  };

  const option = (value: 'full' | 'custom' | 'none', title: string, detail: string) => {
    const on = mode === value;
    return <Pressable key={value} accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={() => setMode(value)}
      style={[styles.choice, on && { borderColor: palette.primary, backgroundColor: palette.surfaceHighest }]}>
      <View style={[styles.radio, { borderColor: on ? palette.primary : palette.textMuted }]}>{on ? <View style={[styles.radioDot, { backgroundColor: palette.primary }]} /> : null}</View>
      <View style={styles.flex}>
        <Text style={[styles.choiceTitle, body]}>{title}</Text>
        <Text style={[styles.rowMeta, body]}>{detail}</Text>
      </View>
    </Pressable>;
  };

  return <View style={[StyleSheet.absoluteFill, styles.scrim]}>
    <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={() => { if (!saving) onClose(); }} />
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.overlayCenter} pointerEvents="box-none">
      <PopIn style={[styles.sheet, styles.sheetCompact]}>
        <View style={styles.sheetHeader}>
          <Text style={[styles.sheetTitle, heading, styles.flex]}>{confirmed ? 'Cancel party' : 'Decline request'}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Close" disabled={saving} onPress={onClose} hitSlop={8} style={styles.headerIcon}>
            <Icon name="close" size={20} color={palette.textMuted} />
          </Pressable>
        </View>
        <ScrollView style={styles.sheetBody} contentContainerStyle={styles.sheetBodyContent} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          <Text style={[styles.noteText, body]}>{booking.child_name}’s party · {dateLong(booking.starts_at)}, {clock(booking.starts_at)}</Text>
          {confirmed ? <>
            <Text style={[styles.blockLabel, body, styles.blockGap]}>REVENUE</Text>
            <Text style={[styles.hint, body]}>{inr(full)} was counted when this party was confirmed. Choose what comes off today’s revenue.</Text>
            <View style={styles.choices}>
              {option('full', 'Deduct the full amount', `${inr(full)} comes off revenue`)}
              {option('custom', 'Deduct a different amount', 'For example, when you keep part of the payment')}
              <Collapsible open={mode === 'custom'}>
                <View style={[styles.quoteField, styles.customAmount]}>
                  <Text style={[styles.quotePrefix, body]}>₹</Text>
                  <TextInput value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder={`Up to ${full.toLocaleString('en-IN')}`}
                    placeholderTextColor={palette.textMuted} style={[styles.quoteInput, body]} accessibilityLabel="Amount to deduct" />
                </View>
              </Collapsible>
              {option('none', 'Don’t deduct', 'Revenue stays as it is')}
            </View>
            <Text style={[styles.hint, body]}>Staff and other admins get a “Party cancelled” notification.</Text>
          </> : null}
          <Text style={[styles.blockLabel, body, styles.blockGap]}>REASON (OPTIONAL)</Text>
          <TextInput value={reason} onChangeText={setReason} multiline maxLength={500} placeholder={confirmed ? 'Why was it cancelled?' : 'Why was it declined?'}
            placeholderTextColor={palette.textMuted} style={[styles.input, styles.multilineShort, body]} accessibilityLabel="Reason" />
          {error ? <Text accessibilityRole="alert" style={[styles.errorInline, body]}>{error}</Text> : null}
        </ScrollView>
        <View style={styles.sheetFooter}>
          <View style={styles.footerRow}>
            <FooterButton styles={styles} body={body} kind="quiet" label="Keep it" disabled={saving} onPress={onClose} />
            <FooterButton styles={styles} body={body} kind="danger" label={saving ? 'Saving…' : confirmed ? 'Cancel party' : 'Decline'} disabled={saving} onPress={() => void submit()} />
          </View>
        </View>
      </PopIn>
    </KeyboardAvoidingView>
  </View>;
}

const makeStyles = (palette: StitchPalette, embedded: boolean) => StyleSheet.create({
  lexend: { fontFamily: 'LexendBold', fontWeight: 'normal' },
  instrument: { fontFamily: 'InstrumentMedium', fontWeight: 'normal' },
  flex: { flex: 1, minWidth: 0 },
  root: { flex: 1, backgroundColor: palette.bg },
  pageHeader: { width: '100%', maxWidth: 760, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: embedded ? 0 : 18, paddingTop: embedded ? 0 : 12, marginBottom: 10 },
  backButton: { width: 44, height: 44, alignItems: 'flex-start', justifyContent: 'center' },
  pageTitle: { flex: 1, color: palette.text, fontSize: 24, fontWeight: '800', letterSpacing: -0.25 },
  refresh: { width: 36, height: 36, alignItems: 'flex-end', justifyContent: 'center' },
  tabsWrap: { width: '100%', maxWidth: 760, alignSelf: 'center', paddingHorizontal: embedded ? 0 : 18, marginBottom: 8 },
  tabs: { flexDirection: 'row', borderRadius: 999, padding: 3, backgroundColor: palette.surfaceLow },
  tab: { flex: 1, minHeight: 40, borderRadius: 999, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  tabText: { color: palette.textMuted, fontSize: 13, fontWeight: '600' },
  tabTextOn: { color: palette.text },
  tabCount: { minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 5, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.slateBg },
  tabCountText: { color: palette.text, fontSize: 11, fontWeight: '800' },
  content: { width: '100%', maxWidth: 760, alignSelf: 'center', paddingHorizontal: embedded ? 0 : 18, paddingBottom: embedded ? 32 : 112 },
  section: { marginTop: 6 },
  sectionTitle: { color: palette.textMuted, fontSize: 11, fontWeight: '700', letterSpacing: 1, marginTop: 12, marginBottom: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 13, minHeight: 74 },
  rowDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.outline },
  dateBlock: { width: 44, alignItems: 'center' },
  dateDay: { color: palette.text, fontSize: 20, fontWeight: '800', lineHeight: 24 },
  dateMonth: { color: palette.textMuted, fontSize: 10, fontWeight: '700', letterSpacing: 0.8 },
  rowCopy: { flex: 1, minWidth: 0, gap: 2 },
  rowTitleLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  rowTitle: { flexShrink: 1, color: palette.text, fontSize: 15, fontWeight: '700' },
  rowMeta: { color: palette.textMuted, fontSize: 12, lineHeight: 17 },
  rowNote: { color: palette.text, fontSize: 12, lineHeight: 17, fontStyle: 'italic' },
  rowSide: { alignItems: 'flex-end', gap: 6 },
  rowAmount: { color: palette.text, fontSize: 13, fontWeight: '700' },
  tag: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  tagText: { fontSize: 10, fontWeight: '800', letterSpacing: 0.3 },
  empty: { alignItems: 'center', paddingVertical: 40, gap: 10 },
  emptyIcon: { width: 44, height: 44, borderRadius: 14, backgroundColor: palette.purpleBg, alignItems: 'center', justifyContent: 'center' },
  emptyText: { color: palette.textMuted, fontSize: 13 },
  loading: { paddingVertical: 18 },
  errorBox: { backgroundColor: palette.crimsonBg, borderRadius: 12, padding: 12, marginVertical: 8 },
  errorText: { color: palette.crimson, fontSize: 12, lineHeight: 17 },
  errorInline: { color: palette.crimson, fontSize: 12, lineHeight: 17, marginTop: 12 },
  scrim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center', padding: 16 },
  overlayCenter: { flex: 1, justifyContent: 'center' },
  sheet: { width: '100%', maxWidth: 560, maxHeight: '90%', alignSelf: 'center', borderRadius: 22, backgroundColor: palette.surface, overflow: 'hidden' },
  sheetCompact: { maxHeight: '86%' },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 18, paddingTop: 16, paddingBottom: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.outline },
  sheetTitle: { color: palette.text, fontSize: 19, fontWeight: '800' },
  sheetSubline: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 5 },
  headerIcon: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  sheetBody: { flexGrow: 0 },
  sheetBodyContent: { paddingHorizontal: 18, paddingTop: 12, paddingBottom: 18 },
  sheetFooter: { paddingHorizontal: 18, paddingTop: 12, paddingBottom: 16, gap: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.outline },
  footerRow: { flexDirection: 'row', gap: 8 },
  footerButton: { flex: 1, minHeight: 46, borderRadius: 13, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10 },
  footerButtonText: { fontSize: 13, fontWeight: '800' },
  infoGrid: { gap: 0 },
  infoRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 9, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.outline },
  infoIcon: { width: 20, alignItems: 'center', paddingTop: 1 },
  infoLabel: { width: 92, color: palette.textMuted, fontSize: 12, lineHeight: 18 },
  infoValue: { flex: 1, color: palette.text, fontSize: 13, lineHeight: 19, fontWeight: '600' },
  noteBlock: { marginTop: 14, gap: 4 },
  blockLabel: { color: palette.textMuted, fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  blockGap: { marginTop: 18 },
  noteText: { color: palette.text, fontSize: 13, lineHeight: 19 },
  timelineLabel: { marginTop: 18, marginBottom: 8 },
  timeline: { gap: 0 },
  timelineRow: { flexDirection: 'row', gap: 10, minHeight: 44 },
  timelineRail: { width: 14, alignItems: 'center' },
  timelineDot: { width: 12, height: 12, borderRadius: 6, borderWidth: 2, marginTop: 3 },
  timelineLine: { flex: 1, width: 2, marginVertical: 2 },
  timelineCopy: { flex: 1, paddingBottom: 10 },
  timelineText: { color: palette.text, fontSize: 13, fontWeight: '700' },
  historyWrap: { marginTop: 8 },
  historyHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 40 },
  editRow: { paddingVertical: 8, gap: 2 },
  editText: { color: palette.text, fontSize: 12, lineHeight: 17 },
  quoteField: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 46, borderRadius: 12, borderWidth: 1, borderColor: palette.outline, backgroundColor: palette.surfaceLow, paddingHorizontal: 12 },
  quotePrefix: { color: palette.textMuted, fontSize: 15, fontWeight: '700' },
  quoteInput: { flex: 1, color: palette.text, fontSize: 15, paddingVertical: 8 },
  customAmount: { marginTop: 2, marginBottom: 6 },
  field: { marginTop: 10 },
  fieldLabel: { color: palette.textMuted, fontSize: 12, marginBottom: 5 },
  input: { minHeight: 46, borderRadius: 12, borderWidth: 1, borderColor: palette.outline, backgroundColor: palette.surfaceLow, paddingHorizontal: 12, color: palette.text, fontSize: 14 },
  multiline: { minHeight: 96, paddingTop: 11, textAlignVertical: 'top' },
  multilineShort: { minHeight: 70, paddingTop: 11, textAlignVertical: 'top', marginTop: 6 },
  hint: { color: palette.textMuted, fontSize: 11, lineHeight: 16, marginTop: 6 },
  stepperRow: { marginTop: 10 },
  stepper: { flexDirection: 'row', alignItems: 'center', minHeight: 46, borderRadius: 12, backgroundColor: palette.surfaceLow, borderWidth: 1, borderColor: palette.outline },
  stepButton: { width: 46, height: 44, alignItems: 'center', justifyContent: 'center' },
  stepValue: { flex: 1, textAlign: 'center', color: palette.text, fontSize: 14, fontWeight: '700' },
  areaChoice: { flexDirection: 'row', gap: 8, marginTop: 12 },
  areaOption: { flex: 1, minHeight: 42, borderRadius: 12, borderWidth: 1, borderColor: palette.outline, alignItems: 'center', justifyContent: 'center' },
  areaText: { color: palette.textMuted, fontSize: 13, fontWeight: '700' },
  choices: { gap: 8, marginTop: 10 },
  choice: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 58, borderRadius: 13, borderWidth: 1, borderColor: palette.outline, paddingHorizontal: 12, paddingVertical: 9 },
  choiceTitle: { color: palette.text, fontSize: 14, fontWeight: '700' },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  radioDot: { width: 10, height: 10, borderRadius: 5 },
  disabled: { opacity: 0.5 },
  pressed: { opacity: 0.7 },
});
