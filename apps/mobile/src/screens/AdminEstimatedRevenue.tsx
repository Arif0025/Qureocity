import { useEffect, useRef, useState } from 'react';
import { FadeSwap, PopOverlay, usePresence, useTweenedNumbers } from '../components/Motion';
import { ActivityIndicator, Animated, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Icon from '../components/Icon';
import {
  estimateProfit, estimatedRevenue, formatRevenue, isRevenueRangeAllowed, MAX_REVENUE_RANGE_DAYS,
  missingRevenuePrices, revenueDayCount, revenueMonthRange, shiftRevenueDay, type RevenueEstimate,
} from '../lib/revenue';
import { supabase } from '../lib/supabase';
import { useAppTheme } from '../theme/ThemeContext';

type DateRange = { start: string; end: string };
type RevenueResult = { key: string; estimate: RevenueEstimate | null };
type RevenueCategory = (typeof revenueSources)[number]['key'];
type RevenueLineItem = {
  item_id: string;
  category: RevenueCategory;
  occurred_at: string;
  title: string;
  subtitle: string;
  amount: number | null;
  has_override: boolean;
  included: boolean;
  is_deduction?: boolean;
  draftPrice: string;
};

const monthFormat = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const dateFormat = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const weekdayLabels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const revenueSources = [
  { key: 'membership', label: 'Member Passes', detail: 'Memberships & renewals', color: '#FEC700' },
  { key: 'walk_in', label: 'Day Passes', detail: 'Walk-ins & extended play', color: '#818CF8' },
  { key: 'party', label: 'Party Bookings', detail: 'Private rooms & packages', color: '#34D399' },
  { key: 'special', label: 'Special Events', detail: 'Special-day passes', color: '#C084FC' },
] as const;
async function loadEstimate(start: string, end: string) {
  if (!isRevenueRangeAllowed(start, end)) return null;
  const { data, error } = await supabase.rpc('admin_revenue_estimate_range', { p_start: start, p_end: end });
  return error ? null : data as RevenueEstimate | null;
}

export default function AdminEstimatedRevenue({ today, fontLoaded, onClose, visible = true }: {
  visible?: boolean;
  today: string;
  fontLoaded: boolean;
  onClose: () => void;
}) {
  const { palette } = useAppTheme();
  const currentMonth = today.slice(0, 7) + '-01';
  const [range, setRange] = useState<DateRange>(() => revenueMonthRange(currentMonth, today));
  const [month, setMonth] = useState(currentMonth);
  const [customDates, setCustomDates] = useState(false);
  const [customRange, setCustomRange] = useState(false);
  const [draftRange, setDraftRange] = useState<DateRange | null>(null);
  const [rangeAnchor, setRangeAnchor] = useState<string | null>(null);
  const [profitOpen, setProfitOpen] = useState(false);
  const [swapDirection, setSwapDirection] = useState(0);
  const [detailCategory, setDetailCategory] = useState<RevenueCategory | null>(null);
  const [detailItems, setDetailItems] = useState<RevenueLineItem[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [detailRefresh, setDetailRefresh] = useState(0);
  const [savingItemId, setSavingItemId] = useState<string | null>(null);
  const [result, setResult] = useState<RevenueResult | null>(null);
  const [historyResult, setHistoryResult] = useState<RevenueResult | null>(null);
  const [attempt, retry] = useState(0);
  const { start, end } = range;
  const rangeKey = start + '/' + end;

  useEffect(() => {
    let live = true;
    void loadEstimate(start, end).catch(() => null).then(estimate => {
      if (live) setResult({ key: rangeKey, estimate });
    });
    return () => { live = false; };
  }, [start, end, rangeKey, attempt]);

  useEffect(() => {
    if (!detailCategory) return;
    let live = true;
    setDetailLoading(true);
    setDetailError('');
    void Promise.resolve(supabase.rpc('admin_revenue_items', { p_start: start, p_end: end, p_category: detailCategory }))
      .then(({ data, error: loadError }) => {
        if (!live) return;
        if (loadError) {
          setDetailError(loadError.message);
          setDetailItems([]);
        } else {
          setDetailItems(((data ?? []) as Omit<RevenueLineItem, 'draftPrice'>[]).map(item => ({
            ...item,
            amount: item.amount == null ? null : Number(item.amount),
            draftPrice: item.amount == null ? '' : String(item.amount),
          })));
        }
        setDetailLoading(false);
      }).catch(() => {
        if (!live) return;
        setDetailError('Revenue items could not be loaded. Try again.');
        setDetailLoading(false);
      });
    return () => { live = false; };
  }, [detailCategory, start, end, detailRefresh]);

  useEffect(() => {
    let live = true;
    void loadEstimate(shiftRevenueDay(start, -30), shiftRevenueDay(start, -1)).catch(() => null).then(estimate => {
      if (live) setHistoryResult({ key: start, estimate });
    });
    return () => { live = false; };
  }, [start]);

  const current = result?.key === rangeKey ? result : null;
  const estimate = current?.estimate;
  const total = estimatedRevenue(estimate);
  const history = historyResult?.key === start ? historyResult.estimate : null;
  const historyTotal = estimatedRevenue(history);
  const selectedDays = revenueDayCount(start, end);
  const comparison = total != null && historyTotal != null && historyTotal > 0 && !missingRevenuePrices(history) && !missingRevenuePrices(estimate)
    ? Math.round((total / selectedDays / (historyTotal / 30) - 1) * 100)
    : null;

  const monthStart = new Date(month);
  const monthOffset = (monthStart.getUTCDay() + 6) % 7;
  const daysInMonth = new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1, 0)).getUTCDate();
  const dateCells = customDates ? Array.from({ length: Math.ceil((monthOffset + daysInMonth) / 7) * 7 },
    (_, index) => shiftRevenueDay(month, index - monthOffset)) : [];
  const atLatestMonth = month >= currentMonth;
  const heading = fontLoaded ? styles.headline : null;
  const body = fontLoaded ? styles.instrument : null;
  const ink = { color: palette.text };
  const muted = { color: palette.textMuted };
  const surface = { backgroundColor: palette.surface };

  const moveMonth = (direction: number) => {
    setSwapDirection(direction);
    const next = new Date(month);
    next.setUTCMonth(next.getUTCMonth() + direction);
    const nextMonth = next.toISOString().slice(0, 10);
    setMonth(nextMonth);
    if (!customDates) {
      setRange(revenueMonthRange(nextMonth, today));
      setCustomRange(false);
    }
  };

  const closeCustomDates = () => {
    setMonth(end.slice(0, 7) + '-01');
    setDraftRange(null);
    setRangeAnchor(null);
    setCustomDates(false);
  };

  const showMonth = (date: string) => {
    setSwapDirection(date < month ? -1 : date > month ? 1 : 0);
    setMonth(date);
    setRange(revenueMonthRange(date, today));
    setCustomRange(false);
    setCustomDates(false);
    setDraftRange(null);
    setRangeAnchor(null);
  };

  const selectDate = (date: string) => {
    if (date > today) return;
    if (!rangeAnchor) {
      setRangeAnchor(date);
      setDraftRange({ start: date, end: date });
      return;
    }
    const [first, last] = [rangeAnchor, date].sort();
    if (!isRevenueRangeAllowed(first, last)) return;
    setDraftRange({ start: first, end: last });
    setRangeAnchor(null);
  };

  const canApplyDates = !!draftRange && draftRange.end <= today && isRevenueRangeAllowed(draftRange.start, draftRange.end);
  const applyDates = () => {
    if (!draftRange || !canApplyDates) return;
    closeCustomDates();
    setMonth(draftRange.end.slice(0, 7) + '-01');
    setRange(draftRange);
    setCustomRange(true);
  };
  const updateRevenueItem = async (item: RevenueLineItem, excluded = !item.included) => {
    if (savingItemId) return;
    const rawPrice = item.draftPrice.trim();
    const price = rawPrice === '' ? null : Number(rawPrice);
    if (price !== null && (!Number.isFinite(price) || price < 0 || price > 10_000_000 || !/^\d+(?:\.\d{1,2})?$/.test(rawPrice))) {
      setDetailError('Enter a non-negative price with up to two decimal places.');
      return;
    }
    setSavingItemId(item.item_id);
    setDetailError('');
    try {
      const { error: updateError } = await supabase.rpc('admin_update_revenue_item', {
        p_item_id: item.item_id,
        p_category: item.category,
        p_price: price,
        p_excluded: excluded,
      });
      if (updateError) {
        setDetailError(updateError.message);
        return;
      }
      retry(value => value + 1);
      setDetailRefresh(value => value + 1);
    } catch {
      setDetailError('The revenue item could not be saved. Try again.');
    } finally {
      setSavingItemId(null);
    }
  };
  const closeScreen = () => {
    if (detailCategory) { if (!savingItemId) setDetailCategory(null); }
    else if (profitOpen) setProfitOpen(false);
    else if (customDates) closeCustomDates();
    else onClose();
  };

  const [shownTotal] = useTweenedNumbers([total ?? 0], 600);
  const shownCategory = useRef<RevenueCategory | null>(null);
  if (detailCategory) shownCategory.current = detailCategory;
  const dialogCategory = detailCategory ?? shownCategory.current;

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={closeScreen}>
      <SafeAreaView style={[styles.screen, { backgroundColor: palette.bg }]}>
        <View style={styles.header} importantForAccessibility={profitOpen || detailCategory ? 'no-hide-descendants' : 'auto'} accessibilityElementsHidden={profitOpen || !!detailCategory}>
          <Pressable accessibilityRole="button" accessibilityLabel="Back to Analytics" onPress={closeScreen} style={[styles.back, surface]}>
            <Icon name="chevronLeft" size={20} color={palette.text} />
          </Pressable>
          <Text accessibilityRole="header" numberOfLines={1} adjustsFontSizeToFit style={[styles.title, heading, ink]}>Estimated Revenue</Text>
          <Text style={[styles.rangeBadge, body, muted, surface]}>
            {!customRange && start === currentMonth ? 'MTD' : `${selectedDays} ${selectedDays === 1 ? 'day' : 'days'}`}
          </Text>
        </View>

        <ScrollView contentContainerStyle={styles.content}
          importantForAccessibility={profitOpen || detailCategory ? 'no-hide-descendants' : 'auto'} accessibilityElementsHidden={profitOpen || !!detailCategory}>
          <FadeSwap swapKey={rangeKey} direction={swapDirection} style={styles.hero}>
            <Text style={[styles.label, body, muted]}>
              {customRange ? 'Total for selected dates' : start === currentMonth ? 'This month through today' : 'Total for the month'}
            </Text>
            <View style={styles.amountSlot}>
              {!current ? <ActivityIndicator color={palette.primary} /> : (
                <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.amount, heading, ink]}>
                  {total == null ? '—' : formatRevenue(Math.round(shownTotal))}
                </Text>
              )}
            </View>
            {comparison != null ? (
                <Text accessibilityLabel={`${comparison}% compared with the preceding 30-day daily average`}
                  style={[styles.rangeBadge, body, {
                    color: comparison >= 0 ? palette.emerald : palette.crimson,
                    backgroundColor: comparison >= 0 ? palette.emeraldBg : palette.crimsonBg,
                  }]}>
                  {comparison > 0 ? '+' : ''}{comparison}% vs 30-day avg
                </Text>
            ) : null}
          </FadeSwap>

          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <Text accessibilityRole="header" style={[styles.sectionTitle, heading, ink]}>{monthFormat.format(monthStart)}</Text>
              <View style={styles.calendarControls}>
                <Pressable accessibilityRole="button" accessibilityLabel="Previous month" onPress={() => moveMonth(-1)} style={styles.monthButton}>
                  <Icon name="chevronLeft" size={16} color={palette.text} />
                </Pressable>
                <Pressable accessibilityRole="button" accessibilityLabel="Next month" disabled={atLatestMonth}
                  onPress={() => moveMonth(1)} style={[styles.monthButton, atLatestMonth && styles.disabled]}>
                  <Icon name="chevronRight" size={16} color={palette.text} />
                </Pressable>
              </View>
            </View>
            <View style={styles.dateActions}>
              {customDates ? (
                <>
                  <Pressable accessibilityRole="button" disabled={!canApplyDates} onPress={applyDates}
                    style={[styles.dateButton, { backgroundColor: palette.accentYellow }, !canApplyDates && styles.disabled]}>
                    <Text style={[styles.label, body, { color: palette.onAccentYellow }]}>Apply dates</Text>
                  </Pressable>
                  <Pressable accessibilityRole="button" onPress={closeCustomDates} style={[styles.dateButton, surface]}>
                    <Text style={[styles.label, body, ink]}>Cancel</Text>
                  </Pressable>
                </>
              ) : (
                <Pressable accessibilityRole="button" accessibilityState={{ expanded: false }}
                  onPress={() => setCustomDates(true)} style={[styles.dateButton, surface]}>
                  <Icon name="calendar" size={16} color={palette.text} />
                  <Text style={[styles.label, body, ink]}>Custom dates</Text>
                </Pressable>
              )}
              {!customDates && customRange ? (
                <Pressable accessibilityRole="button" onPress={() => showMonth(month)} style={[styles.dateButton, surface]}>
                  <Text style={[styles.label, body, ink]}>Use month</Text>
                </Pressable>
              ) : !customDates && start !== currentMonth ? (
                <Pressable accessibilityRole="button" onPress={() => showMonth(currentMonth)} style={[styles.dateButton, surface]}>
                  <Text style={[styles.label, body, ink]}>This month</Text>
                </Pressable>
              ) : null}
            </View>
            {customDates ? <View style={styles.calendarGrid}>
              {weekdayLabels.map(label => <View key={label} style={styles.dateSlot}><Text style={[styles.weekday, body, muted]}>{label}</Text></View>)}
              {dateCells.map(date => {
                const inMonth = date.slice(0, 7) === month.slice(0, 7);
                const selected = inMonth && date >= (draftRange?.start ?? start) && date <= (draftRange?.end ?? end);
                const outOfRange = rangeAnchor != null && Math.abs(revenueDayCount(rangeAnchor, date) - 1) >= MAX_REVENUE_RANGE_DAYS;
                const disabled = !inMonth || date > today || outOfRange;
                return (
                  <View key={date} style={styles.dateSlot}>
                    <Pressable accessibilityRole="button" accessibilityLabel={dateFormat.format(new Date(date))}
                      accessibilityState={{ selected, disabled }} disabled={disabled} onPress={() => selectDate(date)}
                      style={[styles.dateCell, { backgroundColor: selected ? palette.accentYellow : inMonth ? palette.surface : 'transparent' },
                        disabled && styles.disabled]}>
                      <Text style={[styles.label, body, { color: selected ? palette.onAccentYellow : palette.textMuted },
                        selected && styles.selectedDay]}>{Number(date.slice(8))}</Text>
                    </Pressable>
                  </View>
                );
              })}
            </View> : null}
            {customDates ? (
              <Text accessibilityLiveRegion="polite" style={[styles.label, body, muted]}>
                {rangeAnchor ? `Choose another date within the ${MAX_REVENUE_RANGE_DAYS}-day limit, or apply this day.`
                  : `Choose dates up to ${MAX_REVENUE_RANGE_DAYS} days, then tap Apply dates.`}
              </Text>
            ) : null}
          </View>

          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <Text accessibilityRole="header" style={[styles.sectionTitle, heading, ink]}>Revenue Breakdown</Text>
              <Text style={[styles.label, body, muted]}>
                {dateFormat.format(new Date(start)) + (start === end ? '' : ' – ' + dateFormat.format(new Date(end)))}
              </Text>
            </View>
            {current && !estimate ? (
              <Pressable accessibilityRole="button" onPress={() => { setResult(null); retry(value => value + 1); }}>
                <Text style={[styles.label, body, { color: palette.primary }]}>Revenue couldn’t load. Retry</Text>
              </Pressable>
            ) : null}
            {estimate ? <FadeSwap swapKey={rangeKey} direction={swapDirection}>
              {revenueSources.map((source, index) => {
                const value = estimate[source.key] ?? 0;
                return (
                  <Pressable key={source.key} accessibilityRole="button" accessibilityHint={`Shows the ${source.label.toLowerCase()} included in this amount`}
                    onPress={() => { setDetailCategory(source.key); setDetailError(''); }}
                    style={[styles.row, index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: palette.outline }]}>
                    <View style={[styles.dot, { backgroundColor: source.color }]} />
                    <View style={styles.rowLabel}>
                      <Text style={[styles.rowTitle, body, ink]}>{source.label}</Text>
                      <Text style={[styles.caption, body, muted]}>{source.detail}</Text>
                    </View>
                    <Text style={[styles.rowAmount, body, ink]}>
                      {total == null ? '—' : formatRevenue(value)}
                      {total != null && total > 0 ? <Text style={muted}> · {Math.round(value / total * 100)}%</Text> : null}
                    </Text>
                    <Icon name="chevronRight" size={15} color={palette.textMuted} />
                  </Pressable>
                );
              })}
            </FadeSwap> : null}
            {missingRevenuePrices(estimate) > 0 ? (
              <Text style={[styles.label, body, muted]}>
                {missingRevenuePrices(estimate)} {missingRevenuePrices(estimate) === 1 ? 'transaction has' : 'transactions have'} no recorded price.
              </Text>
            ) : null}
          </View>
          <Pressable accessibilityRole="button" disabled={total == null} onPress={() => setProfitOpen(true)}
            style={[styles.profitButton, { backgroundColor: palette.accentYellow }, total == null && styles.disabled]}>
            <Text style={[styles.rowTitle, body, { color: palette.onAccentYellow }]}>Estimate Profit</Text>
          </Pressable>
        </ScrollView>
        {total != null ? (
          <ProfitEstimator open={profitOpen} revenue={total} incomplete={missingRevenuePrices(estimate) > 0}
            fontLoaded={fontLoaded} onClose={() => setProfitOpen(false)} />
        ) : null}
        <PopOverlay open={!!detailCategory} onDismiss={() => setDetailCategory(null)} dismissDisabled={!!savingItemId}
          backdropColor="#0008" style={styles.detailOverlay}>
            <View accessibilityViewIsModal style={[styles.detailDialog, { backgroundColor: palette.surface, borderColor: palette.outline }]}>
              <View style={styles.sectionHeader}>
                <View style={styles.detailHeading}>
                  <Text accessibilityRole="header" style={[styles.sectionTitle, heading, ink]}>
                    {revenueSources.find(source => source.key === dialogCategory)?.label ?? 'Revenue items'}
                  </Text>
                  <Text style={[styles.label, body, muted]}>{dateFormat.format(new Date(start))}{start === end ? '' : ` – ${dateFormat.format(new Date(end))}`}</Text>
                </View>
                <Pressable accessibilityRole="button" accessibilityLabel="Close revenue items" disabled={!!savingItemId}
                  onPress={() => setDetailCategory(null)} style={styles.monthButton}>
                  <Icon name="close" size={18} color={palette.text} />
                </Pressable>
              </View>
              <Text style={[styles.label, body, muted]}>Edit an item’s estimate or remove it from the total.</Text>
              {detailError ? <Text accessibilityRole="alert" style={[styles.label, body, { color: palette.crimson }]}>{detailError}</Text> : null}
              {detailLoading ? <ActivityIndicator color={palette.primary} style={styles.detailLoading} /> : detailItems.length === 0 ? (
                <Text style={[styles.label, body, muted, styles.detailEmpty]}>{detailError ? 'Tap close and reopen to retry.' : 'No items in this category for these dates.'}</Text>
              ) : (
                <ScrollView style={styles.detailList} contentContainerStyle={styles.detailItems} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
                  {detailItems.map((item, index) => <View key={`${item.item_id}${item.is_deduction ? ':deduction' : ''}`} style={[styles.detailItem, { borderColor: palette.outline, opacity: item.included ? 1 : 0.62 }]}>
                    <View style={styles.detailItemHeader}>
                      <View style={[styles.dot, { backgroundColor: revenueSources.find(source => source.key === item.category)?.color ?? palette.primary }]} />
                      <View style={styles.detailItemCopy}>
                        <Text numberOfLines={2} style={[styles.rowTitle, body, ink]}>{item.title || `Revenue item ${index + 1}`}</Text>
                        <Text numberOfLines={2} style={[styles.caption, body, muted]}>
                          {item.subtitle ? `${item.subtitle} · ` : ''}{new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(item.occurred_at))}
                        </Text>
                      </View>
                      {!item.included ? <Text style={[styles.caption, body, { color: palette.crimson }]}>Removed</Text> : null}
                    </View>
                    {item.is_deduction ? <Text style={[styles.caption, body, { color: palette.crimson }]}>
                      −₹{Math.abs(Number(item.amount ?? 0)).toLocaleString('en-IN')} deducted when the party was cancelled
                    </Text> : <View style={styles.detailItemActions}>
                      <View style={styles.priceField}>
                        <Text style={[styles.caption, body, muted]}>Price (₹)</Text>
                        <TextInput accessibilityLabel={`Price for ${item.title}`} value={item.draftPrice}
                          onChangeText={value => setDetailItems(current => current.map(row => row.item_id === item.item_id ? { ...row, draftPrice: value } : row))}
                          placeholder="No price" placeholderTextColor={palette.textMuted} keyboardType="decimal-pad" maxLength={12}
                          style={[styles.priceInput, body, { color: palette.text, backgroundColor: palette.surfaceLow, borderColor: palette.outline }]} />
                      </View>
                      <Pressable accessibilityRole="button" disabled={!!savingItemId}
                        onPress={() => void updateRevenueItem(item, !item.included)}
                        style={[styles.itemAction, { backgroundColor: palette.surfaceLow, borderColor: palette.outline }, savingItemId === item.item_id && styles.disabled]}>
                        <Text style={[styles.caption, body, ink]}>{savingItemId === item.item_id ? 'Saving…' : 'Save price'}</Text>
                      </Pressable>
                      <Pressable accessibilityRole="button" disabled={!!savingItemId}
                        onPress={() => void updateRevenueItem(item, item.included)}
                        style={[styles.itemAction, { backgroundColor: item.included ? palette.crimsonBg : palette.emeraldBg, borderColor: palette.outline }]}>
                        <Text style={[styles.caption, body, { color: item.included ? palette.crimson : palette.emerald }]}>{item.included ? 'Remove' : 'Restore'}</Text>
                      </Pressable>
                    </View>}
                  </View>)}
                </ScrollView>
              )}
            </View>
        </PopOverlay>
      </SafeAreaView>
    </Modal>
  );
}

function ProfitEstimator({ open, ...props }: {
  open: boolean;
  revenue: number;
  incomplete: boolean;
  fontLoaded: boolean;
  onClose: () => void;
}) {
  const { mounted, progress } = usePresence(open);
  if (!mounted) return null;
  return <Animated.View pointerEvents={open ? 'auto' : 'none'} style={[StyleSheet.absoluteFill, { opacity: progress }]}>
    <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ scale: progress.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] }) }] }]}>
      <ProfitEstimatorBody {...props} />
    </Animated.View>
  </Animated.View>;
}

function ProfitEstimatorBody({ revenue, incomplete, fontLoaded, onClose }: {
  revenue: number;
  incomplete: boolean;
  fontLoaded: boolean;
  onClose: () => void;
}) {
  const { palette } = useAppTheme();
  const [entries, setEntries] = useState([{ id: 0, name: '', amount: '' }]);
  const nextId = useRef(1);
  const estimate = estimateProfit(revenue, entries.map(entry => entry.amount));
  const body = fontLoaded ? styles.instrument : null;
  const heading = fontLoaded ? styles.headline : null;
  const ink = { color: palette.text };
  const muted = { color: palette.textMuted };
  const inputColors = { color: palette.text, borderColor: palette.outline, backgroundColor: palette.surfaceLow };
  const updateEntry = (id: number, field: 'name' | 'amount', value: string) => {
    setEntries(previous => previous.map(entry => entry.id === id ? { ...entry, [field]: value } : entry));
  };

  return (
    <KeyboardAvoidingView style={[StyleSheet.absoluteFill, styles.profitOverlay]} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <Pressable accessible={false} importantForAccessibility="no" onPress={onClose} style={StyleSheet.absoluteFill} />
      <View accessibilityViewIsModal style={[styles.profitDialog, { backgroundColor: palette.surface, borderColor: palette.outline }]}>
        <View style={styles.sectionHeader}>
          <Text accessibilityRole="header" style={[styles.sectionTitle, heading, ink]}>Estimate Profit</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Close profit estimate" onPress={onClose} style={styles.monthButton}>
            <Icon name="close" size={18} color={palette.text} />
          </Pressable>
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.profitInputs} bounces={false}>
          <Text style={[styles.label, body, muted]}>Enter expenses for the selected dates. Entries clear when you close this popup.</Text>
          {entries.map((entry, index) => (
            <View key={entry.id} style={styles.expenseRow}>
              <TextInput accessibilityLabel={`Expense ${index + 1} name`} placeholder="Expense name"
                placeholderTextColor={palette.textMuted} maxLength={60} value={entry.name}
                onChangeText={value => updateEntry(entry.id, 'name', value)}
                style={[styles.expenseInput, styles.expenseName, body, inputColors]} />
              <TextInput accessibilityLabel={`Expense ${index + 1} amount in rupees`} placeholder="₹ Amount"
                placeholderTextColor={palette.textMuted} maxLength={12} keyboardType="decimal-pad" value={entry.amount}
                onChangeText={value => updateEntry(entry.id, 'amount', value)}
                style={[styles.expenseInput, styles.expenseAmount, body, inputColors]} />
              {entries.length > 1 ? (
                <Pressable accessibilityRole="button" accessibilityLabel={`Remove expense ${index + 1}`}
                  onPress={() => setEntries(previous => previous.filter(item => item.id !== entry.id))} style={styles.monthButton}>
                  <Icon name="close" size={14} color={palette.textMuted} />
                </Pressable>
              ) : null}
            </View>
          ))}
          <Pressable accessibilityRole="button" onPress={() => {
            const id = nextId.current++;
            setEntries(previous => [...previous, { id, name: '', amount: '' }]);
          }} style={[styles.dateButton, styles.addExpense, { backgroundColor: palette.surfaceLow }]}>
            <Icon name="plus" size={16} color={palette.text} />
            <Text style={[styles.label, body, ink]}>Add expense</Text>
          </Pressable>
          {!estimate ? (
            <Text accessibilityLiveRegion="polite" style={[styles.label, body, { color: palette.crimson }]}>
              Enter expense amounts with up to two decimal places.
            </Text>
          ) : null}
          {incomplete ? <Text style={[styles.label, body, muted]}>Some transactions have no recorded price. The profit estimate uses the available revenue.</Text> : null}
        </ScrollView>
        <View style={[styles.profitSummary, { borderColor: palette.outline }]}>
          <View style={styles.sectionHeader}>
            <Text style={[styles.rowTitle, body, muted]}>Estimated revenue</Text>
            <Text style={[styles.rowAmount, body, ink]}>{formatRevenue(revenue)}</Text>
          </View>
          <View style={styles.sectionHeader}>
            <Text style={[styles.rowTitle, body, muted]}>Total expenses</Text>
            <Text style={[styles.rowAmount, body, ink]}>{estimate ? formatRevenue(estimate.expenses) : '—'}</Text>
          </View>
          <View style={styles.sectionHeader}>
            <Text style={[styles.rowTitle, heading, ink]}>Estimated profit</Text>
            <Text style={[styles.rowAmount, heading, { color: estimate && estimate.profit < 0 ? palette.crimson : palette.emerald }]}>
              {estimate ? formatRevenue(estimate.profit) : '—'}
            </Text>
          </View>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: { alignSelf: 'center', width: '100%', maxWidth: 448, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 8 },
  back: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, fontSize: 20, lineHeight: 24, fontWeight: '700' },
  rangeBadge: { fontSize: 12, lineHeight: 16, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6, fontVariant: ['tabular-nums'] },
  content: { alignSelf: 'center', width: '100%', maxWidth: 448, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 24, gap: 16 },
  hero: { gap: 8, paddingTop: 8, alignItems: 'center', justifyContent: 'center' },
  amountSlot: { width: '100%', minHeight: 68, justifyContent: 'center', alignItems: 'center' },
  amount: { width: '100%', textAlign: 'center', fontSize: 64, lineHeight: 70, fontWeight: '800', letterSpacing: -2, fontVariant: ['tabular-nums'] },
  headline: { fontFamily: 'LexendBold', fontWeight: 'normal' },
  instrument: { fontFamily: 'InstrumentMedium' },
  label: { fontSize: 12, lineHeight: 16, letterSpacing: 0.3 },
  section: { gap: 8 },
  sectionTitle: { fontSize: 20, lineHeight: 26, letterSpacing: -0.3, fontWeight: '700', flexShrink: 1 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  calendarControls: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  monthButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  dateActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  dateButton: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40, paddingHorizontal: 12, borderRadius: 999 },
  calendarGrid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -3 },
  dateSlot: { width: '14.285%', padding: 3 },
  weekday: { fontSize: 12, textAlign: 'center', lineHeight: 16 },
  dateCell: { height: 44, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  selectedDay: { fontWeight: '700' },
  disabled: { opacity: 0.55 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 14 },
  rowLabel: { flex: 1, minWidth: 0 },
  rowTitle: { fontSize: 14, lineHeight: 20 },
  caption: { fontSize: 12, lineHeight: 16 },
  rowAmount: { fontSize: 14, lineHeight: 20, fontVariant: ['tabular-nums'] },
  profitButton: { minHeight: 44, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  profitOverlay: { backgroundColor: 'rgba(0,0,0,0.65)', justifyContent: 'center', alignItems: 'center', padding: 18 },
  profitDialog: { width: '100%', maxWidth: 420, maxHeight: '90%', borderRadius: 24, borderWidth: 1, padding: 16, gap: 10 },
  detailOverlay: { justifyContent: 'center', padding: 16 },
  detailDialog: { width: '100%', maxWidth: 448, maxHeight: '88%', alignSelf: 'center', borderWidth: 1, borderRadius: 20, padding: 16, gap: 10 },
  detailHeading: { flex: 1, gap: 2 },
  detailLoading: { marginVertical: 20 },
  detailEmpty: { paddingVertical: 20, textAlign: 'center' },
  detailList: { flexShrink: 1 },
  detailItems: { gap: 9, paddingBottom: 4 },
  detailItem: { borderWidth: 1, borderRadius: 14, padding: 11, gap: 10 },
  detailItemHeader: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  detailItemCopy: { flex: 1, minWidth: 0, gap: 3 },
  detailItemActions: { flexDirection: 'row', alignItems: 'flex-end', gap: 6 },
  priceField: { flex: 1, gap: 4 },
  priceInput: { minHeight: 40, borderWidth: 1, borderRadius: 9, paddingHorizontal: 9, fontSize: 13 },
  itemAction: { minHeight: 40, borderWidth: 1, borderRadius: 9, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center' },
  profitInputs: { gap: 10, paddingBottom: 4 },
  expenseRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  expenseInput: { minHeight: 44, minWidth: 0, borderRadius: 10, borderWidth: 1, paddingHorizontal: 8, fontSize: 14 },
  expenseName: { flex: 1 },
  expenseAmount: { flex: 0.7 },
  addExpense: { alignSelf: 'flex-start' },
  profitSummary: { gap: 8, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12 },
});
