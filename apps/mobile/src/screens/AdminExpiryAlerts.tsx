import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { supabase } from '../lib/supabase';
import { useAppTheme, type StitchPalette } from '../theme/ThemeContext';
import NativeMessageComposer from '../components/NativeMessageComposer';
import Icon from '../components/Icon';
import type { MessageTemplateEvent, MessageTemplateValues } from '../lib/messageTemplates';

type ExpiryStatus = 'expiring_soon' | 'expired';
type ExpiryRow = { child_id: string; child_name: string; parent_name: string; phone: string | null; secondary_phone: string | null; plan_name: string; expires_on: string; days_remaining: number; date_of_birth: string };
const PAGE_SIZE = 30;
const dateLabel = (value: string) => new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
type Draft = { phone: string; event: MessageTemplateEvent; title: string; values: MessageTemplateValues; initialMessage: string };

export default function AdminExpiryAlerts({ onBack, fontsLoaded = false }: { onBack?: () => void; fontsLoaded?: boolean }) {
  const { palette } = useAppTheme();
  const standalone = Boolean(onBack);
  const styles = useMemo(() => makeStyles(palette, standalone), [palette, standalone]);
  const heading = fontsLoaded && styles.lexend;
  const body = fontsLoaded && styles.instrument;
  const [status, setStatus] = useState<ExpiryStatus>('expiring_soon');
  const [counts, setCounts] = useState({ expiring_soon: 0, expired: 0 });
  const [rows, setRows] = useState<ExpiryRow[]>([]);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingCounts, setLoadingCounts] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [messageDraft, setMessageDraft] = useState<Draft | null>(null);

  const loadCounts = useCallback(async () => {
    setLoadingCounts(true);
    const { data, error: countError } = await supabase.rpc('admin_membership_expiry_alert_counts');
    if (countError) setError(`${countError.message}${countError.code ? ` (${countError.code})` : ''}`);
    else {
      const row = (Array.isArray(data) ? data[0] : data) as { expiring_soon?: number; expired?: number } | null;
      setCounts({ expiring_soon: Number(row?.expiring_soon ?? 0), expired: Number(row?.expired ?? 0) });
    }
    setLoadingCounts(false);
  }, []);
  const loadPage = useCallback(async (nextStatus: ExpiryStatus, nextOffset = 0, append = false) => {
    setLoading(true); setError(null);
    const { data, error: queryError } = await supabase.rpc('admin_membership_expiry_alerts', { p_status: nextStatus, p_limit: PAGE_SIZE, p_offset: nextOffset });
    if (queryError) setError(`${queryError.message}${queryError.code ? ` (${queryError.code})` : ''}`);
    else {
      const page = (data as ExpiryRow[] | null) ?? [];
      setRows((current) => append ? [...current, ...page] : page);
      setOffset(nextOffset + page.length);
      setHasMore(page.length === PAGE_SIZE);
    }
    setLoading(false);
  }, []);
  useEffect(() => { if (standalone) void loadCounts(); }, [loadCounts, standalone]);
  useEffect(() => { setRows([]); setOffset(0); void loadPage(status); }, [loadPage, status]);

  const openMessageDraft = (row: ExpiryRow) => {
    const phone = row.phone || row.secondary_phone;
    if (!phone) { setError('There is no customer phone number for this membership.'); return; }
    const expiryDate = dateLabel(row.expires_on);
    setMessageDraft({ phone, event: 'membership_expiry', title: `Membership reminder for ${row.child_name}`, values: { parent_name: row.parent_name, child_name: row.child_name, expiry_date: expiryDate, business_name: 'QureoCity' }, initialMessage: 'Hi {{parent_name}}! Just a heads up that {{child_name}}’s membership at {{business_name}} expires on {{expiry_date}}. Renew anytime at the front desk to keep the fun going!' });
  };

  return <View style={styles.root}><NativeMessageComposer open={Boolean(messageDraft)} onClose={() => setMessageDraft(null)} title={messageDraft?.title ?? 'Membership reminder'} phone={messageDraft?.phone ?? ''} event={messageDraft?.event ?? 'membership_expiry'} values={messageDraft?.values ?? {}} initialMessage={messageDraft?.initialMessage ?? ''} canManageTemplates /><ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
    <View style={styles.header}>
      {onBack ? <Pressable accessibilityRole="button" onPress={onBack} style={styles.back}>
        <Text style={[styles.backText, body]}>‹ Back</Text>
      </Pressable> : <Text style={[styles.subtitle, body]}>Memberships ending in the next 7 days</Text>}
      <Pressable accessibilityRole="button" accessibilityLabel="Refresh expiry alerts"
        hitSlop={10} onPress={() => { if (standalone) void loadCounts(); void loadPage(status); }} style={({ pressed }) => [styles.refresh, pressed && styles.pressed]}>
        <Icon name="refresh" size={18} color={palette.textMuted} />
      </Pressable>
    </View>
    {standalone ? <>
    <Text style={styles.eyebrow}>MEMBERSHIPS</Text><Text accessibilityRole="header" style={[styles.title, heading]}>Expiry alerts</Text><Text style={[styles.subtitle, body]}>A paged list of expired memberships and those ending in the next 7 days.</Text>
    <View style={styles.filters}>
      <Pressable accessibilityRole="tab" accessibilityState={{ selected: status === 'expiring_soon' }} onPress={() => setStatus('expiring_soon')} style={[styles.filter, status === 'expiring_soon' && styles.expiringActive]}><Text style={[styles.filterText, status === 'expiring_soon' && styles.activeText]}>Expiring · 7 days{!loadingCounts ? ` · ${counts.expiring_soon}` : ''}</Text></Pressable>
      <Pressable accessibilityRole="tab" accessibilityState={{ selected: status === 'expired' }} onPress={() => setStatus('expired')} style={[styles.filter, status === 'expired' && styles.expiredActive]}><Text style={[styles.filterText, status === 'expired' && styles.activeText]}>Expired{!loadingCounts ? ` · ${counts.expired}` : ''}</Text></Pressable>
    </View>
    </> : null}
    {error ? <View accessibilityRole="alert" style={styles.errorBox}><Text style={styles.errorTitle}>Couldn’t load membership alerts</Text><Text style={styles.errorText}>{error}</Text><Pressable accessibilityRole="button" onPress={() => void loadPage(status)}><Text style={styles.retry}>Retry</Text></Pressable></View> : null}
    {loading && rows.length === 0 ? <ActivityIndicator color={palette.primary} style={styles.loading} /> : rows.length === 0 && !loading && !error ? <View style={styles.empty}>
      <View style={styles.emptyIcon}><Icon name="hourglass" size={22} color={palette.primary} /></View>
      <Text style={[styles.emptyText, heading]}>{status === 'expired' ? 'No expired memberships to show.' : 'No memberships expire within the next 7 days.'}</Text>
    </View> : rows.map((row) => {
      const phone = row.phone || row.secondary_phone;
      const expired = status === 'expired';
      const urgent = !expired && row.days_remaining <= 2;
      const dotColor = expired ? palette.crimson : urgent ? (palette.mode === 'dark' ? palette.accentYellow : palette.primary) : palette.textMuted;
      return <View key={row.child_id} style={styles.row}>
        <View style={styles.rowCopy}>
          <View style={styles.identity}>
            <Text style={[styles.child, heading]} numberOfLines={1}>{row.child_name}</Text>
            <Text style={[styles.meta, body]} numberOfLines={1}>{row.plan_name}</Text>
          </View>
          <Text style={[styles.meta, body]} numberOfLines={1}>Parent: {row.parent_name}{phone ? ` · ${phone}` : ' · No phone number'}</Text>
        </View>
        <View style={styles.rowSide}>
          <View style={styles.dateGroup}>
            <View style={[styles.dot, { backgroundColor: dotColor }]} />
            <Text style={[styles.dateText, { color: expired ? palette.crimson : urgent ? palette.text : palette.textMuted }, body]} numberOfLines={1}>
              {dateLabel(row.expires_on).replace(/ \d{4}$/, '')} · {expired ? 'Expired' : row.days_remaining === 0 ? 'Today' : `${row.days_remaining}d left`}
            </Text>
          </View>
          {phone ? <View style={styles.actions}>
            <Pressable accessibilityRole="link" accessibilityLabel={`Call ${row.parent_name}`} hitSlop={10}
              onPress={() => void Linking.openURL(`tel:${phone}`)} style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
              <Icon name="phone" size={18} color={palette.primary} />
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={`Send a renewal reminder to ${row.parent_name}`} hitSlop={10}
              onPress={() => openMessageDraft(row)} style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
              <Icon name="message" size={18} color={palette.primary} />
            </Pressable>
          </View> : null}
        </View>
      </View>;
    })}
    {hasMore ? <Pressable accessibilityRole="button" disabled={loading} onPress={() => void loadPage(status, offset, true)} style={styles.more}><Text style={[styles.moreText, body]}>{loading ? 'Loading…' : 'Load more'}</Text></Pressable> : null}
  </ScrollView></View>;
}
const makeStyles = (palette: StitchPalette, standalone: boolean) => StyleSheet.create({
  lexend: { fontFamily: 'LexendBold', fontWeight: 'normal' },
  instrument: { fontFamily: 'InstrumentMedium', fontWeight: 'normal' },
  root: { flex: 1, backgroundColor: palette.bg },
  scroll: { flexGrow: 1, width: '100%', maxWidth: 600, alignSelf: 'center', paddingHorizontal: standalone ? 18 : 0, paddingTop: 8, paddingBottom: 36 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 16 },
  back: { minHeight: 40, justifyContent: 'center' },
  backText: { color: palette.primary, fontSize: 12, fontWeight: '800' },
  refresh: { width: 32, height: 32, justifyContent: 'center', alignItems: 'flex-end' },
  eyebrow: { color: palette.primary, fontSize: 9, fontWeight: '900', letterSpacing: 1.1 },
  title: { color: palette.text, fontSize: 21, fontWeight: '800', marginTop: 4 },
  subtitle: { flexShrink: 1, color: palette.textMuted, fontSize: 13, lineHeight: 19 },
  filters: { flexDirection: 'row', backgroundColor: palette.surfaceLow, borderRadius: 13, padding: 4, gap: 5, marginVertical: 12 },
  filter: { flex: 1, minHeight: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 10, paddingHorizontal: 4 },
  expiringActive: { backgroundColor: palette.amberBg },
  expiredActive: { backgroundColor: palette.crimsonBg },
  filterText: { color: palette.textMuted, fontSize: 12, fontWeight: '700', textAlign: 'center' },
  activeText: { color: palette.text },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingVertical: 12, minHeight: 62, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.outline },
  rowCopy: { flex: 1, minWidth: 0, gap: 4 },
  identity: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: 6 },
  child: { color: palette.text, fontSize: 15, fontWeight: '700', flexShrink: 1 },
  meta: { color: palette.textMuted, fontSize: 13, flexShrink: 1 },
  rowSide: { maxWidth: '44%', alignItems: 'flex-end', gap: 10, paddingTop: 2 },
  dateGroup: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  dateText: { flexShrink: 1, fontSize: 12, fontWeight: '700' },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 20 },
  action: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.7 },
  loading: { paddingVertical: 20 },
  empty: { paddingVertical: 32, alignItems: 'center' },
  emptyIcon: { width: 44, height: 44, borderRadius: 14, backgroundColor: palette.purpleBg, alignItems: 'center', justifyContent: 'center', marginBottom: 10 },
  emptyText: { textAlign: 'center', color: palette.text, fontSize: 14, fontWeight: '800' },
  errorBox: { backgroundColor: palette.crimsonBg, borderWidth: 1, borderColor: palette.outline, borderRadius: 14, padding: 12, marginBottom: 12 },
  errorTitle: { color: palette.crimson, fontSize: 12, fontWeight: '800' },
  errorText: { color: palette.crimson, fontSize: 11, marginTop: 4 },
  retry: { color: palette.primary, fontWeight: '800', fontSize: 12, marginTop: 7 },
  more: { minHeight: 44, alignItems: 'center', justifyContent: 'center', marginTop: 4 },
  moreText: { color: palette.primary, fontSize: 12, fontWeight: '800' },
});
