import { useFonts } from 'expo-font';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { supabase } from '../lib/supabase';
import { useAppTheme, type StitchPalette } from '../theme/ThemeContext';
import StaggeredEntrance from '../components/StaggeredEntrance';
import { FadeSwap } from '../components/Motion';

type Row = {
  id: string;
  kind: string;
  name: string;
  requester?: string;
  detail: string;
  status: string;
  reviewed_at: string;
  reviewed_by: string | null;
};
type LinkedParent = { name: string };
type LinkedChild = { name: string; parent: LinkedParent | null };
type RegRow = {
  id: string;
  child_name: string | null;
  parent_name: string | null;
  registration_type: 'new' | 'renewal' | 'special';
  status: string;
  reviewed_at: string;
  reviewed_by: string | null;
  plan_name_snapshot: string | null;
  child: LinkedChild | null;
  renewal_child: LinkedChild | null;
  customer: LinkedParent | null;
  renewal_customer: LinkedParent | null;
};
type PartyRow = { id: string; child_name: string; status: string; reviewed_at: string; reviewed_by: string | null; parent_name: string; plan_name: string };
type LeaveRow = { id: string; start_date: string; end_date: string; status: string; reviewed_at: string; reviewed_by: string | null; employees: { name: string } | null };
type RemovalRow = {
  id: string; child_name: string; parent_name: string | null; plan_name: string | null; receipt_number: string | null;
  membership_started_on: string | null; membership_expires_on: string | null; removed_at: string; removed_by: string | null;
};
// One row per employee: a later decision overwrites reviewed_at, so only the latest one shows.
type StaffRegistrationRow = { employee_id: string; status: 'approved' | 'changes_requested'; profile: { name?: string } | null; review_note: string | null; reviewed_at: string; reviewed_by: string | null; employees: { name: string } | null };
const REVIEW_HISTORY_PAGE_SIZE = 20;

export default function AdminRequestHistory({ onBack }: { onBack?: () => void }) {
  const { palette } = useAppTheme();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const [fontsLoaded] = useFonts({
    LexendBold: require('../../assets/Lexend-Bold.ttf'),
    InstrumentMedium: require('../../assets/InstrumentSans-Medium.ttf'),
  });
  const [reviewers, setReviewers] = useState<Record<string, string>>({});
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [page, setPage] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [todayOnly, setTodayOnly] = useState(false);
  const load = useCallback(async (requestedPage = 0) => {
    if (requestedPage === 0) setLoading(true);
    else setLoadingMore(true);
    setError(null);
    const from = requestedPage * REVIEW_HISTORY_PAGE_SIZE;
    const to = from + REVIEW_HISTORY_PAGE_SIZE - 1;
    const [registrations, parties, leave, removals, staffRegistrations] = await Promise.all([
      supabase.from('membership_registrations').select(`
        id,child_name,registration_type,status,reviewed_at,reviewed_by,parent_name,plan_name_snapshot,
        child:children!membership_registrations_child_id_fkey(name,parent:customers!children_customer_id_fkey(name)),
        renewal_child:children!membership_registrations_renewal_child_id_fkey(name,parent:customers!children_customer_id_fkey(name)),
        customer:customers!membership_registrations_customer_id_fkey(name),
        renewal_customer:customers!membership_registrations_renewal_customer_id_fkey(name)
      `).in('status', ['confirmed', 'discarded']).not('reviewed_at', 'is', null).order('reviewed_at', { ascending: false }).range(from, to),
      supabase.from('party_bookings').select('id,child_name,status,reviewed_at,reviewed_by,parent_name,plan_name').in('status', ['confirmed', 'cancelled', 'quoted']).not('reviewed_at', 'is', null).order('reviewed_at', { ascending: false }).range(from, to),
      supabase.from('employee_leave_requests').select('id,start_date,end_date,status,reviewed_at,reviewed_by,employees!employee_leave_requests_employee_id_fkey(name)').in('status',['approved','rejected']).not('reviewed_at','is',null).order('reviewed_at',{ascending:false}).range(from, to),
      supabase.from('membership_assignment_removal_history').select('id,child_name,parent_name,plan_name,receipt_number,membership_started_on,membership_expires_on,removed_at,removed_by').order('removed_at',{ascending:false}).range(from, to),
      supabase.from('staff_registrations').select('employee_id,status,profile,review_note,reviewed_at,reviewed_by,employees!staff_registrations_employee_id_fkey(name)')
        .in('status', ['approved', 'changes_requested']).not('reviewed_at', 'is', null).order('reviewed_at', { ascending: false }).range(from, to),
    ]);
    if (registrations.error || parties.error || leave.error || removals.error || staffRegistrations.error) setError((registrations.error ?? parties.error ?? leave.error ?? removals.error ?? staffRegistrations.error)!.message);
    else {
      const registrationRows = (registrations.data ?? []) as unknown as RegRow[];
      const displayTypesResult = registrationRows.length ? await supabase.rpc('admin_membership_request_display_types', {
        p_ids: registrationRows.map(row => row.id),
      }) : null;
      const displayTypes = (displayTypesResult?.data ?? {}) as Record<string, 'new' | 'renewal' | 'special'>;
      if (displayTypesResult?.error) setError('Couldn’t verify first membership and renewal labels.');
      const partyRows = (parties.data ?? []) as PartyRow[];
      const leaveRows = (leave.data ?? []) as unknown as LeaveRow[];
      const removalRows = (removals.data ?? []) as unknown as RemovalRow[];
      const staffRegistrationRows = (staffRegistrations.data ?? []) as unknown as StaffRegistrationRow[];
      const mapped: Row[] = [
        ...registrationRows.map(row => ({
          id: `registration-${row.id}`,
          kind: row.registration_type === 'special' ? 'Special day' : displayTypes[row.id] === 'renewal' ? 'Renewal' : displayTypes[row.id] === 'new' ? 'New membership' : 'Membership',
          name: row.child_name?.trim() || row.child?.name || row.renewal_child?.name || 'Child unavailable',
          requester: row.parent_name?.trim() || row.customer?.name || row.renewal_customer?.name
            || row.child?.parent?.name || row.renewal_child?.parent?.name || '',
          detail: row.plan_name_snapshot ?? '',
          status: row.status,
          reviewed_at: row.reviewed_at,
          reviewed_by: row.reviewed_by,
        })),
        ...partyRows.map((row) => ({ id: `party-${row.id}`, kind: 'Party', name: row.child_name, requester: row.parent_name, detail: row.plan_name, status: row.status, reviewed_at: row.reviewed_at, reviewed_by: row.reviewed_by })),
        ...leaveRows.map((row) => ({ id: `leave-${row.id}`, kind: 'Staff leave', name: row.employees?.name ?? 'Staff member', detail: row.start_date === row.end_date ? row.start_date : `${row.start_date} – ${row.end_date}`, status: row.status, reviewed_at: row.reviewed_at, reviewed_by: row.reviewed_by })),
        ...removalRows.map(row => ({
          id: `membership-removal-${row.id}`,
          kind: 'Accidental membership removal',
          name: row.child_name,
          requester: row.parent_name ?? undefined,
          detail: [row.plan_name, row.receipt_number ? `Receipt ${row.receipt_number}` : null].filter(Boolean).join(' · '),
          status: 'removed',
          reviewed_at: row.removed_at,
          reviewed_by: row.removed_by,
        })),
        ...staffRegistrationRows.map(row => ({
          id: `staff-registration-${row.employee_id}`,
          kind: 'Staff registration',
          name: row.profile?.name?.trim() || row.employees?.name || 'Staff member',
          detail: row.status === 'changes_requested' ? row.review_note?.trim() ?? '' : '',
          status: row.status,
          reviewed_at: row.reviewed_at,
          reviewed_by: row.reviewed_by,
        })),
      ].sort((a, b) => Date.parse(b.reviewed_at) - Date.parse(a.reviewed_at));
      setHasMore((registrations.data?.length ?? 0) === REVIEW_HISTORY_PAGE_SIZE
        || (parties.data?.length ?? 0) === REVIEW_HISTORY_PAGE_SIZE || (leave.data?.length ?? 0) === REVIEW_HISTORY_PAGE_SIZE
        || (removals.data?.length ?? 0) === REVIEW_HISTORY_PAGE_SIZE || (staffRegistrations.data?.length ?? 0) === REVIEW_HISTORY_PAGE_SIZE);
      setPage(requestedPage);
      const reviewerIds = [...new Set(mapped.map(row => row.reviewed_by).filter((id): id is string => Boolean(id)))];
      if (reviewerIds.length) {
        const { data, error: reviewerError } = await supabase.from('employees').select('id,name').in('id', reviewerIds);
        if (reviewerError) setError('Couldn’t load reviewer names.');
        setReviewers(current => ({ ...(requestedPage ? current : {}), ...Object.fromEntries((data ?? []).map(employee => [employee.id, employee.name])) }));
      } else if (!requestedPage) setReviewers({});
      setRows(current => {
        if (!requestedPage) return mapped;
        const combined = new Map(current.map(row => [row.id, row]));
        mapped.forEach(row => combined.set(row.id, row));
        return [...combined.values()].sort((a, b) => Date.parse(b.reviewed_at) - Date.parse(a.reviewed_at));
      });
    }
    setLoading(false); setLoadingMore(false);
  }, []);
  useEffect(() => { void load(); }, [load]);
  const headline = fontsLoaded ? styles.lexend : null;
  const body = fontsLoaded ? styles.instrument : null;
  const istDay = (value: string | number) => new Date(value).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const today = istDay(Date.now());
  const visibleRows = todayOnly ? rows.filter(row => istDay(row.reviewed_at) === today) : rows;
  return (
    <ScrollView style={styles.root} contentContainerStyle={[styles.scroll, onBack && styles.standalone]} showsVerticalScrollIndicator={false}>
      {onBack ? <>
        <Text accessibilityRole="button" onPress={onBack} style={[styles.back, body]}>‹ Back</Text>
        <Text accessibilityRole="header" style={[styles.title, headline]}>Review history</Text>
      </> : null}
      <View accessibilityRole="tablist" style={{ flexDirection: 'row', gap: 8, marginBottom: 8 }}>
        {([['All', false], ['Today', true]] as const).map(([label, value]) => (
          <Pressable key={label} accessibilityRole="tab" accessibilityState={{ selected: todayOnly === value }} onPress={() => setTodayOnly(value)}
            style={{ borderRadius: 999, paddingHorizontal: 14, paddingVertical: 7, backgroundColor: todayOnly === value ? palette.primary : palette.surfaceHigh }}>
            <Text style={[{ fontSize: 13, color: todayOnly === value ? palette.onPrimary : palette.text }, body]}>{label}</Text>
          </Pressable>
        ))}
      </View>
      {error ? <Text accessibilityRole="alert" style={[styles.error, body]}>{error}</Text> : null}
      {loading ? <ActivityIndicator color={palette.primary} style={styles.message} /> : null}
      <FadeSwap swapKey={todayOnly ? 'today' : 'all'}>
      {!loading && !error && visibleRows.length === 0 ? <Text style={[styles.meta, styles.message, body]}>{todayOnly ? 'No decisions today.' : 'No recent decisions yet.'}</Text> : null}
      {!loading ? visibleRows.map((row, index) => {
        const approved = row.status === 'confirmed' || row.status === 'approved';
        const quoted = row.status === 'quoted';
        const removed = row.status === 'removed';
        const correction = row.status === 'changes_requested';
        const decision = removed ? 'Removed' : approved ? 'Approved' : quoted ? 'Quoted' : correction ? 'Correction needed' : 'Declined';
        const reviewer = row.reviewed_by ? reviewers[row.reviewed_by] : null;
        const reviewedAt = new Date(row.reviewed_at).toLocaleString('en-IN', {
          timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short',
        });
        return (
          <StaggeredEntrance key={row.id} index={index}>
            <View style={styles.row}>
              <View style={styles.requestCopy}>
                <Text style={[styles.name, headline]} numberOfLines={2}>{row.name}</Text>
                <Text style={[styles.meta, body]} numberOfLines={2}>{row.kind}{row.detail ? ' · ' + row.detail : ''}</Text>
                {row.requester ? <Text style={[styles.meta, body]} numberOfLines={1}>Requested by {row.requester}</Text> : null}
                <Text style={[styles.timestamp, body]}>{reviewedAt}</Text>
              </View>
              <View style={styles.decisionSide}>
                <Text style={[styles.reviewer, body]} numberOfLines={2}>
                  By {reviewer ?? (row.reviewed_by ? 'Reviewer unavailable' : 'Unknown')}
                </Text>
                <Text style={[styles.decision, body, { color: removed ? palette.crimson : approved ? palette.emerald : quoted ? palette.primary : palette.crimson }]}>{decision}</Text>
              </View>
            </View>
          </StaggeredEntrance>
        );
      }) : null}
      </FadeSwap>
      {!loading && hasMore && !todayOnly ? <Pressable accessibilityRole="button" disabled={loadingMore}
        onPress={() => void load(page + 1)} style={styles.loadMore}>
        {loadingMore ? <ActivityIndicator color={palette.primary} /> : <Text style={[styles.loadMoreText, body]}>Load more history</Text>}
      </Pressable> : null}
    </ScrollView>
  );
}

const makeStyles = (palette: StitchPalette) => StyleSheet.create({
  root: { flex: 1, backgroundColor: palette.bg },
  scroll: { width: '100%', maxWidth: 600, alignSelf: 'center', paddingTop: 4, paddingBottom: 28 },
  standalone: { paddingHorizontal: 18 },
  back: { color: palette.primary, fontSize: 13, paddingVertical: 9 },
  title: { color: palette.text, fontSize: 20, fontWeight: '700', marginBottom: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 76, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.outline },
  requestCopy: { flex: 1, minWidth: 0, gap: 3 },
  decisionSide: { width: '36%', maxWidth: 170, alignItems: 'flex-end', gap: 7 },
  name: { color: palette.text, fontSize: 15, fontWeight: '700' },
  meta: { color: palette.textMuted, fontSize: 13 },
  timestamp: { color: palette.textMuted, fontSize: 11, marginTop: 3 },
  reviewer: { color: palette.textMuted, fontSize: 12, textAlign: 'right' },
  decision: { fontSize: 13, fontWeight: '700', textAlign: 'right' },
  lexend: { fontFamily: 'LexendBold', fontWeight: 'normal' },
  instrument: { fontFamily: 'InstrumentMedium' },
  message: { paddingVertical: 20 },
  loadMore: { alignSelf: 'center', minHeight: 44, justifyContent: 'center', paddingHorizontal: 18, marginTop: 12, marginBottom: 16 },
  loadMoreText: { color: palette.primary, fontSize: 14, fontWeight: '700' },
  error: { color: palette.crimson, fontSize: 13, paddingVertical: 8 },
});
