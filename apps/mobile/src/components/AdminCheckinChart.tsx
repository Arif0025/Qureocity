import Svg, { Path, Rect, Text as SvgText } from 'react-native-svg';
import { useFonts } from 'expo-font';
import { Fragment, memo, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { Animated, Easing, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { PopIn } from './Motion';
import Icon from './Icon';
import { supabase } from '../lib/supabase';
import { useAppTheme, type StitchPalette } from '../theme/ThemeContext';

function dayBefore(day: string, offset: number) {
  return new Date(Date.parse(day) - offset * 86_400_000).toISOString().slice(0, 10);
}

const dateLabelFormat = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const weekdayFormat = new Intl.DateTimeFormat('en-IN', { weekday: 'short', timeZone: 'UTC' });
const dayLabel = (day: string) => dateLabelFormat.format(new Date(day));

function monthsForDays(today: string, days: number) {
  return [...new Set(Array.from({ length: days }, (_, index) => dayBefore(today, index).slice(0, 7)))];
}

/** Every day from start to end inclusive ('YYYY-MM-DD'). */
function daysBetween(start: string, end: string) {
  const count = Math.max(0, Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1);
  return Array.from({ length: count }, (_, index) => dayBefore(start, -index));
}

const shortMonthFormat = new Intl.DateTimeFormat('en-IN', { month: 'short', timeZone: 'UTC' });
const longMonthFormat = new Intl.DateTimeFormat('en-IN', { month: 'long', timeZone: 'UTC' });

function useHistoryMonths(monthKeys: string[], refresh: number) {
  const [months, setMonths] = useState<Record<string, Record<string, number>>>({});
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!monthKeys.length) return;
    const controller = new AbortController();
    setFailed(false);
    for (const month of monthKeys) {
      void supabase.rpc('admin_checkin_calendar_counts', { p_month: month + '-01' }).abortSignal(controller.signal)
        .then(({ data, error }) => {
          if (controller.signal.aborted) return;
          if (error) {
            setFailed(true);
            return;
          }
          const counts = Object.fromEntries(((data ?? []) as { day: string; cnt: number }[]).map(row => [row.day, Number(row.cnt)]));
          setMonths(previous => ({ ...previous, [month]: counts }));
        });
    }
    return () => controller.abort();
  }, [refresh, monthKeys]);

  return { months, failed };
}

/** Loads the overview's last 15 days, plus any extra months ('YYYY-MM') the analytics view asks for. */
export function useCheckinHistory(today: string, refresh: number, extraMonths: string[]) {
  const overviewMonths = useMemo(() => monthsForDays(today, 15), [today]);
  const extraKey = extraMonths.join('|');
  const olderMonths = useMemo(() => [...new Set(extraMonths)].filter(month => !overviewMonths.includes(month)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [extraKey, overviewMonths]);
  const overview = useHistoryMonths(overviewMonths, refresh);
  const older = useHistoryMonths(olderMonths, refresh);
  return useMemo(() => ({
    months: { ...overview.months, ...older.months },
    failed: overview.failed || (olderMonths.length > 0 && older.failed),
  }), [overview.months, overview.failed, older.months, older.failed, olderMonths.length]);
}

export default memo(function AdminCheckinChart({ today, todayCount, history, analytics = false, showBars = true, period, periodLabel, onOpenAnalytics, onOpenDailyLog }: {
  today: string;
  todayCount: number | null;
  history: ReturnType<typeof useCheckinHistory>;
  analytics?: boolean;
  showBars?: boolean;
  /** The analytics month: its first day to its last day (or today for the current month). */
  period: { start: string; end: string };
  periodLabel: string;
  onOpenAnalytics: () => void;
  onOpenDailyLog: (day: string) => void;
}) {
  const { palette } = useAppTheme();
  const [fontLoaded] = useFonts({ ArchivoBlack: require('../../assets/Archivo-Black.ttf'), InstrumentMedium: require('../../assets/InstrumentSans-Medium.ttf') });
  const { width } = useWindowDimensions();
  const columnWidth = Math.floor((width - (width < 370 ? 42 : 48)) / 7);
  const [selected, setSelected] = useState(today);
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const positioned = useRef(false);

  useEffect(() => { if (analytics) positioned.current = false; }, [analytics]);
  const countMotion = useRef(new Animated.Value(1)).current;
  const [display, setDisplay] = useState<number | null>(todayCount);
  const latestTarget = useRef<number | null>(todayCount);
  const countInitialized = useRef(todayCount !== null);
  const days = analytics
    ? daysBetween(period.start, period.end)
    : Array.from({ length: 15 }, (_, index) => dayBefore(today, 14 - index));
  const count = (day: string) => day === today && todayCount !== null ? todayCount :
    history.months[day.slice(0, 7)] ? history.months[day.slice(0, 7)][day] ?? 0 : null;
  const values = days.map(count);
  const target = analytics
    ? values.some(value => value === null) ? null : values.reduce<number>((total, value) => total + (value ?? 0), 0)
    : count(selected);
  // Compare with the same days of the previous month (1st to the same date), or all of it for a full month.
  const previousStart = new Date(period.start);
  previousStart.setUTCMonth(previousStart.getUTCMonth() - 1);
  const previousStartKey = previousStart.toISOString().slice(0, 10);
  const previousMonthEnd = dayBefore(period.start, 1);
  const previousMonthLength = daysBetween(previousStartKey, previousMonthEnd).length;
  const periodIsFullMonth = dayBefore(period.end, -1).slice(0, 7) !== period.start.slice(0, 7);
  const previousLength = periodIsFullMonth ? previousMonthLength : Math.min(days.length, previousMonthLength);
  const previousValues = analytics ? daysBetween(previousStartKey, dayBefore(previousStartKey, 1 - previousLength)).map(count) : [];
  const previousTotal = previousValues.some(value => value === null)
    ? null
    : previousValues.reduce<number>((total, value) => total + (value ?? 0), 0);
  const growth = target === null || !previousTotal ? null : Math.round((target - previousTotal) / previousTotal * 100);
  const comparisonLabel = periodIsFullMonth
    ? longMonthFormat.format(previousStart)
    : '1–' + previousLength + ' ' + shortMonthFormat.format(previousStart);
  const max = Math.max(1, ...values.map(value => value ?? 0));
  const overviewHeight = 88;
  const analyticsHeight = 132;
  const expansion = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const transition = Animated.timing(expansion, { toValue: analytics ? 1 : 0, duration: 720, easing: Easing.inOut(Easing.cubic), useNativeDriver: false });
    transition.start();
    return () => transition.stop();
  }, [analytics, expansion]);

  useEffect(() => {
    if (target === null) return;
    latestTarget.current = target;
    if (!countInitialized.current) {
      countInitialized.current = true;
      setDisplay(target);
      return;
    }
    if (target === display) return;
    const transition = Animated.timing(countMotion, {
      toValue: 0, duration: 140, easing: Easing.out(Easing.quad), useNativeDriver: true,
    });
    transition.start(({ finished }) => {
      if (!finished) return;
      setDisplay(latestTarget.current);
      Animated.timing(countMotion, {
        toValue: 1, duration: 360, easing: Easing.out(Easing.cubic), useNativeDriver: true,
      }).start();
    });
    return () => { countMotion.stopAnimation(); };
  }, [target, countMotion]);

  const bar = (day: string, fixed = false) => {
    const value = count(day);
    const active = !analytics && selected === day;
    const ratio = (value ?? 0) / max;
    return (
      <Pressable key={day} disabled={analytics || value === null} accessibilityRole="button"
        accessibilityState={{ selected: active }} accessibilityLabel={dayLabel(day) + ', ' + (value ?? 'unavailable') + ' check-ins'}
        onPress={() => setSelected(day)} style={[chartStyles.column, { width: columnWidth }]}>
        <Animated.View style={{ height: expansion.interpolate({ inputRange: [0, 1], outputRange: [overviewHeight, analyticsHeight] }), justifyContent: 'flex-end', alignSelf: 'stretch' }}>
          <Animated.View style={[chartStyles.bar, {
            height: expansion.interpolate({ inputRange: [0, 1], outputRange: [Math.max(3, ratio * overviewHeight), Math.max(3, ratio * analyticsHeight)] }),
            backgroundColor: fixed && palette.mode === 'dark' ? palette.accentYellow : fixed || active ? palette.primary : palette.surfaceHighest,
          }]} />
        </Animated.View>
        <Text numberOfLines={1} style={{ color: active ? palette.text : palette.textMuted, fontSize: 10 }}>
          {analytics ? dayLabel(day) : weekdayFormat.format(new Date(day))}
        </Text>
      </Pressable>
    );
  };

  return (
    <View style={chartStyles.section}>
      {!analytics ? <View style={chartStyles.header}>
          {/* Today's count is the button that opens the Daily Log, small and beside the date. */}
          <Text numberOfLines={1} style={[chartStyles.date, chartStyles.dateLine, fontLoaded && chartStyles.instrument, { color: palette.textMuted }]}>
            {new Date(selected).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })}
          </Text>
          <Pressable accessibilityRole="button" accessibilityLabel={(display ?? 0) + (display === 1 ? ' check-in' : ' check-ins') + ' today, open Daily Log'}
            onPress={() => onOpenDailyLog(selected)} hitSlop={8}
            style={({ pressed }) => [chartStyles.viewAll, { backgroundColor: palette.surfaceHigh }, pressed && { opacity: 0.6 }]}>
            <Animated.Text numberOfLines={1} style={[chartStyles.viewAllText, fontLoaded && chartStyles.instrument, { color: palette.text,
              opacity: countMotion.interpolate({ inputRange: [0, 1], outputRange: [0.15, 1] }),
              transform: [{ translateY: countMotion.interpolate({ inputRange: [0, 1], outputRange: [4, 0] }) }],
            }]}>{display === null ? '—' : display.toLocaleString('en-IN')} {display === 1 ? 'check-in' : 'check-ins'}</Animated.Text>
            <Icon name="chevronRight" size={14} color={palette.textMuted} />
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="View analytics"
            onPress={onOpenAnalytics} hitSlop={10}>
            <Svg width={24} height={24} viewBox="0 0 24 24">
              <Path d="M 4 19 H 21 M 7 16 V 11 M 12 16 V 7 M 17 16 V 4"
                fill="none" stroke={palette.text} strokeWidth={2} strokeLinecap="round" />
            </Svg>
          </Pressable>
      </View> : null}
      {analytics ? <PopIn style={chartStyles.analyticsTotal}>
        <Pressable accessibilityRole="button" accessibilityLabel={(display ?? 0) + ' check-ins in ' + periodLabel + '. Open Daily Log'}
          onPress={() => onOpenDailyLog(period.end)}>
          <Animated.Text style={[chartStyles.hero, chartStyles.centerCount, fontLoaded && chartStyles.archivo, { color: palette.text,
            fontSize: 72,
            lineHeight: 70,
            opacity: countMotion.interpolate({ inputRange: [0, 1], outputRange: [0.15, 1] }),
            transform: [{ translateY: countMotion.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) }],
          }]}>{display === null ? '—' : display.toLocaleString('en-IN')}</Animated.Text>
        </Pressable>
        <Text style={[chartStyles.growth, fontLoaded && chartStyles.instrument, {
          color: growth === null ? palette.textMuted : growth < 0 ? palette.crimson : palette.emerald,
          backgroundColor: growth === null ? palette.surfaceLow : growth < 0 ? palette.crimsonBg : palette.emeraldBg,
        }]}>{growth === null ? 'Growth comparison unavailable' : (growth > 0 ? '+' : '') + growth + '% vs ' + comparisonLabel}</Text>
      </PopIn> : null}
      {analytics ? (
        <View style={[chartStyles.chartSurface, { backgroundColor: palette.surfaceLow, borderColor: palette.outline }]}>
          <Text style={[chartStyles.chartCaption, fontLoaded && chartStyles.instrument, { color: palette.textMuted }]}>
            Daily check-ins · {periodLabel}
          </Text>
          <AnalyticsHistory key={period.start} days={days} values={values} palette={palette} height={analyticsHeight} expansion={expansion}
            label={periodLabel} highlight={period.end === today ? today : null} />
        </View>
      ) : showBars ? <View style={chartStyles.row}>
          <ScrollView horizontal ref={scroller} showsHorizontalScrollIndicator={false}
            onContentSizeChange={() => {
              if (!positioned.current) {
                positioned.current = true;
                scroller.current?.scrollToEnd({ animated: false });
              }
            }} style={{ flex: 1 }}>
            {days.slice(0, -1).map(day => bar(day))}
          </ScrollView>
          {bar(today, true)}
      </View> : null}
      {history.failed ? <Text style={{ color: palette.textMuted }}>History couldn’t load.</Text> : null}
    </View>
  );
});

function AnalyticsHistory({ days, values, palette, height, expansion, label, highlight }: {
  days: string[];
  values: (number | null)[];
  palette: StitchPalette;
  height: number;
  expansion: Animated.Value;
  label: string;
  /** Today, when the month includes it: highlighted and scrolled into view. */
  highlight: string | null;
}) {
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const positioned = useRef(false);
  const [growth, setGrowth] = useState(0);
  useEffect(() => {
    const value = new Animated.Value(0);
    const listener = value.addListener(({ value }) => setGrowth(value));
    const animation = Animated.timing(value, { toValue: 1, duration: 850, easing: Easing.out(Easing.cubic), useNativeDriver: false });
    animation.start();
    return () => { animation.stop(); value.removeListener(listener); };
  }, []);
  const dayWidth = 52;
  const headroom = 22;
  const baseline = height + headroom;
  const maximum = Math.max(1, ...values.map(value => value ?? 0));
  const points = values.map((value, index) => ({
    value,
    x: (index + 0.5) * dayWidth,
    y: baseline - (value ?? 0) / maximum * height * growth,
  }));
  return (
    <ScrollView horizontal ref={scroll} showsHorizontalScrollIndicator={false} removeClippedSubviews={false}
      style={{ height: baseline + 25 }}
      onContentSizeChange={() => {
        if (positioned.current) return;
        positioned.current = true;
        if (highlight) scroll.current?.scrollToEnd({ animated: false });
      }}>
      <Animated.View style={{ opacity: expansion, width: days.length * dayWidth, height: baseline + 25 }}>
        <Svg width={days.length * dayWidth} height={baseline + 25}
          accessibilityLabel={'Bar chart of daily check-ins in ' + label}>

          {points.map(({ value, x, y }, index) => (
            <Fragment key={days[index]}>
              {value !== null ? <Rect x={x - 20} y={Math.min(y, baseline - 2)} width={40} height={Math.max(2, baseline - y)} rx={5}
                fill={days[index] === highlight ? (palette.mode === 'dark' ? palette.accentYellow : palette.primary) : palette.surfaceHighest} /> : null}
              <SvgText x={x} y={y - 8} fill={days[index] === highlight ? (palette.mode === 'dark' ? palette.accentYellow : palette.primary) : palette.textMuted} fontSize={11} fontWeight="600" textAnchor="middle">
                {value?.toLocaleString('en-IN') ?? '—'}
              </SvgText>
              <SvgText x={x} y={baseline + 18} fill={palette.textMuted} fontSize={10} textAnchor="middle">
                {weekdayFormat.format(new Date(days[index])) + ' ' + Number(days[index].slice(8))}
              </SvgText>
            </Fragment>
          ))}
        </Svg>
      </Animated.View>
    </ScrollView>
  );
}
const chartStyles = StyleSheet.create({
  section: { gap: 12, marginBottom: 24 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 36 },
  analyticsTitle: { fontSize: 20, fontWeight: '800' },
  date: { fontSize: 14 },
  dateLine: { flex: 1, minWidth: 0, marginRight: 10 },
  viewAll: { flexDirection: 'row', alignItems: 'center', gap: 2, borderRadius: 999, paddingLeft: 11, paddingRight: 7, paddingVertical: 4, marginRight: 12 },
  viewAllText: { fontSize: 14, fontVariant: ['tabular-nums'] },
  analyticsTotal: { gap: 12 },
  archivo: { fontFamily: 'ArchivoBlack', fontWeight: 'normal' },
  hero: { paddingLeft: 12, letterSpacing: -3.84, fontWeight: '900', fontVariant: ['tabular-nums'], includeFontPadding: false },
  total: { fontSize: 48, fontWeight: '800' },
  centerCount: { textAlign: 'center', paddingLeft: 0 },
  row: { flexDirection: 'row', alignItems: 'flex-end' },
  column: { alignItems: 'center', gap: 6, paddingHorizontal: 3 },
  instrument: { fontFamily: 'InstrumentMedium' },
  growth: { alignSelf: 'center', fontSize: 12, paddingHorizontal: 12, paddingVertical: 5, borderRadius: 999 },
  chartSurface: { borderWidth: 1, borderRadius: 24, padding: 12, gap: 5 },
  chartCaption: { fontSize: 12 },
  bar: { width: '100%', borderRadius: 4 },
  tab: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 16 },
});
