import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { supabase } from '../lib/supabase';
import { useAppTheme, type StitchPalette } from '../theme/ThemeContext';
import NativeMessageComposer from '../components/NativeMessageComposer';
import Icon from '../components/Icon';

type BirthdayRow = {
  child_id: string;
  child_name: string;
  date_of_birth: string;
  birthday_on: string;
  days_until: number;
  parent_name: string;
  phone: string | null;
  secondary_phone: string | null;
};

const PAGE_SIZE = 30;
const birthdayLabel = (value: string) =>
  new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

export default function AdminBirthdays({ onBack, fontsLoaded = false }: { onBack?: () => void; fontsLoaded?: boolean }) {
  const { palette } = useAppTheme();
  const styles = useMemo(() => makeStyles(palette, Boolean(onBack)), [palette, onBack]);
  const heading = fontsLoaded && styles.lexend;
  const body = fontsLoaded && styles.instrument;
  const [count, setCount] = useState<number | null>(null);
  const [rows, setRows] = useState<BirthdayRow[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [messageTo, setMessageTo] = useState<BirthdayRow | null>(null);

  const loadCount = useCallback(async () => {
    const { data, error: countError } = await supabase.rpc('admin_upcoming_child_birthday_count');
    if (!countError && typeof data === 'number') setCount(data);
  }, []);

  const loadPage = useCallback(async (offset = 0, append = false, manual = false) => {
    if (append) setLoadingMore(true);
    else if (manual) setRefreshing(true);
    else setLoading(true);
    setError(null);

    const { data, error: queryError } = await supabase.rpc('admin_upcoming_child_birthdays', {
      p_limit: PAGE_SIZE,
      p_offset: offset,
    });
    if (queryError) {
      setError(`${queryError.message}${queryError.code ? ` (${queryError.code})` : ''}`);
    } else {
      const page = (data as BirthdayRow[] | null) ?? [];
      setRows((current) => (append ? [...current, ...page] : page));
      setHasMore(page.length === PAGE_SIZE);
    }
    setLoading(false);
    setRefreshing(false);
    setLoadingMore(false);
  }, []);

  useEffect(() => {
    void loadCount();
    void loadPage(0);
  }, [loadCount, loadPage]);

  const visibleRows = rows;

  const activePhone = messageTo ? (messageTo.phone || messageTo.secondary_phone || '') : '';
  const defaultTemplate =
    "Hi {{parent_name}}, {{child_name}}'s birthday is coming up on {{birthday_date}}. We'd love to help you plan a fun celebration at {{business_name}}. Reply here if you'd like to hear about our party options!";

  return (
    <View style={styles.root}>
      <NativeMessageComposer
        open={Boolean(messageTo && activePhone)}
        onClose={() => setMessageTo(null)}
        title={messageTo ? `Birthday message for ${messageTo.child_name}` : 'Birthday outreach'}
        phone={activePhone}
        event="birthday_outreach"
        values={
          messageTo
            ? {
                parent_name: messageTo.parent_name,
                child_name: messageTo.child_name,
                date_of_birth: messageTo.date_of_birth,
                birthday_date: birthdayLabel(messageTo.birthday_on),
                business_name: 'QureoCity',
              }
            : {}
        }
        initialMessage={defaultTemplate}
        canManageTemplates
      />

      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              void loadCount();
              void loadPage(0, false, true);
            }}
            tintColor={palette.primary}
            colors={[palette.primary]}
          />
        }
      >
        <View style={styles.header}>
          {onBack ? <Pressable accessibilityRole="button" onPress={onBack} style={styles.back}>
            <Icon name="chevronLeft" size={14} color={palette.primary} />
            <Text style={styles.backText}>Overview</Text>
          </Pressable> : <Text style={[styles.subtitle, body]}>Next 30 days · no party booked</Text>}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Refresh upcoming birthdays"
            onPress={() => {
              void loadCount();
              void loadPage(0, false, true);
            }}
            hitSlop={10}
            style={({ pressed }) => [styles.refresh, pressed && styles.pressed]}
          >
            <Icon name="refresh" size={18} color={palette.textMuted} />
          </Pressable>
        </View>

        {onBack ? <View style={styles.titleRow}>
          <View style={styles.titleCopy}>
            <Text style={styles.eyebrow}>PARTY OUTREACH · NEXT 30 DAYS</Text>
            <Text accessibilityRole="header" style={[styles.title, heading]}>Upcoming birthdays</Text>
            <Text style={styles.subtitle}>Children with birthdays in the next 30 days who don’t have a party booked yet.</Text>
          </View>
          {count !== null ? (
            <View style={styles.countPill}>
              <Text style={styles.countText}>{count}</Text>
            </View>
          ) : null}
        </View> : null}

        {error ? (
          <View accessibilityRole="alert" style={styles.errorBox}>
            <Text style={styles.errorTitle}>Couldn’t load upcoming birthdays</Text>
            <Text style={styles.errorText}>{error}</Text>
            <Pressable accessibilityRole="button" onPress={() => void loadPage(0)}>
              <Text style={styles.retry}>Tap to retry</Text>
            </Pressable>
          </View>
        ) : null}

        {loading && rows.length === 0 ? (
          <ActivityIndicator color={palette.primary} style={styles.loading} />
        ) : visibleRows.length === 0 && !loading ? (
          <View style={styles.empty}>
            <View style={styles.emptyIcon}>
              <Icon name="cake" size={22} color={palette.primary} />
            </View>
            <Text style={[styles.emptyTitle, heading]}>
              No upcoming birthdays
            </Text>
            <Text style={[styles.emptyText, body]}>
              No unregistered birthdays coming up in the next 30 days.
            </Text>
          </View>
        ) : (
          visibleRows.map((row) => {
            const phone = row.phone || row.secondary_phone;
            const daysText = row.days_until === 0 ? 'Today' : `${row.days_until}d away`;
            const soon = row.days_until <= 3;
            const dateColor = soon ? (palette.mode === 'dark' ? palette.accentYellow : palette.primary) : palette.textMuted;
            const age = Math.max(0, Number(row.birthday_on.slice(0, 4)) - Number(row.date_of_birth.slice(0, 4)));
            return (
              <View key={row.child_id} style={styles.row}>
                <View style={styles.rowCopy}>
                  <View style={styles.identity}>
                    <Text style={[styles.childName, heading]} numberOfLines={1}>{row.child_name}</Text>
                    <Text style={[styles.meta, body]}>Turns {age}</Text>
                  </View>
                  <Text style={[styles.meta, body]} numberOfLines={1}>
                    Parent: {row.parent_name}{phone ? ` · ${phone}` : ' · No phone number'}
                  </Text>
                </View>
                <View style={styles.rowSide}>
                  <View style={styles.dateGroup}>
                    <View style={[styles.dateDot, { backgroundColor: dateColor }]} />
                    <Text style={[styles.dateText, { color: soon ? palette.text : palette.textMuted }, body]} numberOfLines={1}>
                      {birthdayLabel(row.birthday_on)} · {daysText}
                    </Text>
                  </View>
                  {phone ? (
                    <View style={styles.actions}>
                      <Pressable
                        accessibilityRole="link"
                        accessibilityLabel={`Call ${row.parent_name}`}
                        hitSlop={10}
                        onPress={() => void Linking.openURL(`tel:${phone}`)}
                        style={({ pressed }) => [styles.action, pressed && styles.pressed]}
                      >
                        <Icon name="phone" size={18} color={palette.primary} />
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Send a party invite to ${row.parent_name}`}
                        hitSlop={10}
                        onPress={() => setMessageTo(row)}
                        style={({ pressed }) => [styles.action, pressed && styles.pressed]}
                      >
                        <Icon name="message" size={18} color={palette.primary} />
                      </Pressable>
                    </View>
                  ) : null}
                </View>
              </View>
            );
          })
        )}

        {hasMore ? (
          <Pressable
            accessibilityRole="button"
            disabled={loadingMore}
            onPress={() => void loadPage(rows.length, true)}
            style={({ pressed }) => [styles.more, pressed && styles.pressed]}
          >
            {loadingMore ? (
              <ActivityIndicator color={palette.primary} size="small" />
            ) : (
              <Text style={styles.moreText}>Load more birthdays</Text>
            )}
          </Pressable>
        ) : null}
      </ScrollView>
    </View>
  );
}

const makeStyles = (palette: StitchPalette, standalone: boolean) => StyleSheet.create({
  lexend: { fontFamily: 'LexendBold', fontWeight: 'normal' },
  instrument: { fontFamily: 'InstrumentMedium', fontWeight: 'normal' },
  root: { flex: 1, backgroundColor: palette.bg },
  scroll: { flexGrow: 1, width: '100%', maxWidth: 600, alignSelf: 'center', paddingHorizontal: standalone ? 18 : 0, paddingTop: 8, paddingBottom: 36 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 },
  back: { minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: 4 },
  backText: { color: palette.primary, fontSize: 12, fontWeight: '800' },
  refresh: { width: 32, height: 32, justifyContent: 'center', alignItems: 'flex-end' },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, marginBottom: 14 },
  titleCopy: { flex: 1 },
  eyebrow: { color: palette.primary, fontSize: 9, fontWeight: '900', letterSpacing: 1.1 },
  title: { color: palette.text, fontSize: 21, fontWeight: '900', letterSpacing: -0.4, marginTop: 4 },
  subtitle: { flexShrink: 1, color: palette.textMuted, fontSize: 13, lineHeight: 19 },
  countPill: { minWidth: 38, height: 32, borderRadius: 999, backgroundColor: palette.amberBg, borderWidth: 1, borderColor: palette.outline, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10 },
  countText: { color: palette.primary, fontSize: 13, fontWeight: '900' },
  errorBox: { backgroundColor: palette.crimsonBg, borderWidth: 1, borderColor: palette.outline, borderRadius: 14, padding: 12, marginBottom: 12 },
  errorTitle: { color: palette.crimson, fontSize: 11, fontWeight: '900' },
  errorText: { color: palette.crimson, fontSize: 10, marginTop: 4 },
  retry: { color: palette.primary, fontWeight: '900', fontSize: 11, marginTop: 7 },
  empty: { paddingVertical: 32, alignItems: 'center' },
  emptyIcon: { width: 44, height: 44, borderRadius: 14, backgroundColor: palette.purpleBg, alignItems: 'center', justifyContent: 'center', marginBottom: 10 },
  emptyTitle: { color: palette.text, fontSize: 14, fontWeight: '800' },
  emptyText: { color: palette.textMuted, fontSize: 11, textAlign: 'center', marginTop: 4, lineHeight: 16 },
  loading: { paddingVertical: 20 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingVertical: 12, minHeight: 62, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.outline },
  rowCopy: { flex: 1, minWidth: 0, gap: 4 },
  identity: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: 6 },
  childName: { color: palette.text, fontSize: 15, fontWeight: '700', flexShrink: 1 },
  meta: { color: palette.textMuted, fontSize: 13 },
  rowSide: { maxWidth: '44%', alignItems: 'flex-end', gap: 10, paddingTop: 2 },
  dateGroup: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dateDot: { width: 8, height: 8, borderRadius: 4 },
  dateText: { flexShrink: 1, fontSize: 12, fontWeight: '700' },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 20 },
  action: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  more: { minHeight: 44, alignItems: 'center', justifyContent: 'center', marginTop: 4 },
  moreText: { color: palette.primary, fontSize: 11, fontWeight: '900' },
  pressed: { opacity: 0.82 },
});
