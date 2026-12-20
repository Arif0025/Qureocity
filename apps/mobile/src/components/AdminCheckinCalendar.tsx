import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import { supabase } from '../lib/supabase';
import { useAppTheme } from '../theme/ThemeContext';
import Icon from './Icon';

type CalendarCount = { day: string; cnt: number | string };
const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const monthLabel = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });

function shiftMonth(month: string, delta: number) {
  const [year, monthNumber] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, monthNumber - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

export default function AdminCheckinCalendar({ today, selectedDay, onSelectDay, fontsLoaded = false }: {
  today: string;
  selectedDay: string;
  onSelectDay: (day: string) => void;
  fontsLoaded?: boolean;
}) {
  const { palette } = useAppTheme();
  const [month, setMonth] = useState(selectedDay.slice(0, 7));
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [loadedMonth, setLoadedMonth] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const monthProgress = useRef(new Animated.Value(1)).current;
  const heatProgress = useRef(new Animated.Value(0)).current;
  const monthDirection = useRef(1);
  const firstMonthRender = useRef(true);

  useEffect(() => { setMonth(selectedDay.slice(0, 7)); }, [selectedDay]);

  useEffect(() => {
    if (firstMonthRender.current) { firstMonthRender.current = false; return; }
    const animation = Animated.timing(monthProgress, {
      toValue: 1,
      duration: 240,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [month, monthProgress]);

  useEffect(() => {
    let live = true;
    const controller = new AbortController();
    setFailed(false);
    void (async () => {
      try {
        const { data, error } = await supabase.rpc('admin_checkin_calendar_counts', { p_month: `${month}-01` }).abortSignal(controller.signal);
        if (!live) return;
        if (error) { setFailed(true); return; }
        setCounts(Object.fromEntries(((data ?? []) as CalendarCount[]).map(row => [String(row.day).slice(0, 10), Number(row.cnt)])));
        setLoadedMonth(month);
      } catch {
        if (!live) return;
        setFailed(true);
      }
    })();
    return () => { live = false; controller.abort(); };
  }, [month, attempt]);

  const cells = useMemo(() => {
    const [year, monthNumber] = month.split('-').map(Number);
    const daysInMonth = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
    const sundayFirst = new Date(Date.UTC(year, monthNumber - 1, 1)).getUTCDay();
    const mondayOffset = (sundayFirst + 6) % 7;
    return [
      ...Array.from({ length: mondayOffset }, (_, index) => `blank-${index}`),
      ...Array.from({ length: daysInMonth }, (_, index) => index + 1),
    ];
  }, [month]);

  const ready = loadedMonth === month;
  useEffect(() => {
    if (!ready) {
      heatProgress.stopAnimation();
      heatProgress.setValue(0);
      return;
    }
    const animation = Animated.timing(heatProgress, {
      toValue: 1,
      duration: 320,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [heatProgress, month, ready]);
  const maximumCount = ready ? Math.max(0, ...Object.values(counts)) : 0;
  const monthTotal = ready ? Object.values(counts).reduce((total, value) => total + value, 0) : null;
  const previousMonth = shiftMonth(month, -1);
  const nextMonth = shiftMonth(month, 1);
  const nextDisabled = nextMonth > today.slice(0, 7);
  const changeMonth = (direction: -1 | 1) => {
    if (direction > 0 && nextDisabled) return;
    const target = direction < 0 ? previousMonth : nextMonth;
    monthDirection.current = direction;
    monthProgress.setValue(0);
    setMonth(target);
    onSelectDay(`${target}-01`);
  };
  const bodyFont = fontsLoaded ? styles.instrument : null;
  const headingFont = fontsLoaded ? styles.lexend : null;

  return (
    <View style={styles.section}>
      <View style={styles.calendar}>
        <View style={styles.weekHeader}>
          {weekdays.map(day => <Text key={day} style={[styles.weekday, bodyFont, { color: palette.textMuted }]}>{day}</Text>)}
        </View>
        <Animated.View style={[styles.calendarGrid, {
          opacity: monthProgress,
          transform: [{ translateX: monthProgress.interpolate({ inputRange: [0, 1], outputRange: [monthDirection.current * 12, 0] }) }],
        }]}>
          {cells.map((cell, index) => {
            if (typeof cell !== 'number') return <View key={cell} style={styles.dayCell} />;
            const day = `${month}-${String(cell).padStart(2, '0')}`;
            const count = ready ? counts[day] ?? 0 : null;
            const isSelected = selectedDay === day;
            const isToday = today === day;
            const isFuture = day > today;
            const weekday = weekdays[index % 7];
            const level = count === null || count === 0 || maximumCount === 0 ? 0
              : Math.min(4, Math.max(1, Math.ceil(count / maximumCount * 4)));
            const heat = palette.mode === 'dark'
              ? ['transparent', '#33263A', '#50345D', '#754E87', '#A26EB8'][level]
              : ['transparent', '#F0E7F4', '#E1D0E9', '#C9ADD8', '#A97DBD'][level];
            return (
              <Pressable key={day} accessibilityRole="button" accessibilityState={{ selected: isSelected, disabled: isFuture }}
                accessibilityLabel={`${weekday}, ${day}${isToday ? ', today' : ''}`} disabled={isFuture}
                onPress={() => onSelectDay(day)} style={styles.dayCell}>
                <View style={[styles.dateCircle, { backgroundColor: isSelected && level === 0 ? palette.dockActiveBg : 'transparent' },
                  isSelected && { borderColor: palette.primary, borderWidth: 2 }, isToday && !isSelected && { borderColor: palette.accentYellow, borderWidth: 1.5 }]}>
                  {level > 0 ? <Animated.View pointerEvents="none" style={[styles.heatFill, { backgroundColor: heat, opacity: heatProgress }]} /> : null}
                  <Text style={[styles.dayNumber, bodyFont, { color: isFuture ? palette.textMuted : level >= 3 ? '#FFFFFF' : palette.text }, isToday && styles.today]}>{cell}</Text>
                </View>
              </Pressable>
            );
          })}
        </Animated.View>
        {failed ? <Pressable accessibilityRole="button" onPress={() => setAttempt(value => value + 1)} style={styles.status}>
          <Text style={[styles.statusText, bodyFont, { color: palette.crimson }]}>Couldn’t load counts. Tap to retry.</Text>
        </Pressable> : null}
        <View style={styles.monthNavigation}>
          <Pressable accessibilityRole="button" accessibilityLabel="Previous month" onPress={() => changeMonth(-1)} style={styles.monthArrow}>
            <Icon name="chevronLeft" size={20} color={palette.text} />
          </Pressable>
          <Animated.View style={[styles.monthTitleBlock, {
            opacity: monthProgress,
            transform: [{ translateX: monthProgress.interpolate({ inputRange: [0, 1], outputRange: [monthDirection.current * 12, 0] }) }],
          }]}>
            <Text accessibilityRole="header" style={[styles.monthLabel, headingFont, { color: palette.text }]}>
              {monthLabel.format(new Date(`${month}-01T00:00:00Z`))}
            </Text>
            <Text style={[styles.monthTotal, bodyFont, { color: palette.textMuted }]}>
              {monthTotal === null ? 'Loading monthly total…' : `${monthTotal.toLocaleString('en-IN')} check-ins this month`}
            </Text>
          </Animated.View>
          <Pressable accessibilityRole="button" accessibilityLabel="Next month" disabled={nextDisabled} onPress={() => changeMonth(1)}
            style={[styles.monthArrow, nextDisabled && { opacity: 0.45 }]}>
            <Icon name="chevronRight" size={20} color={nextDisabled ? palette.textMuted : palette.text} />
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 10, marginBottom: 0 },
  calendar: { gap: 5 },
  monthArrow: { width: 36, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  monthTitleBlock: { flex: 1, alignItems: 'center', gap: 2 },
  monthLabel: { fontSize: 16, fontWeight: '700' },
  monthTotal: { fontSize: 11, fontVariant: ['tabular-nums'] },
  monthNavigation: { minHeight: 44, flexDirection: 'row', alignItems: 'center', marginTop: 2 },
  calendarGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  weekHeader: { flexDirection: 'row', marginBottom: 1 },
  weekday: { width: '14.2857%', minHeight: 20, textAlign: 'center', textAlignVertical: 'center', fontSize: 10, fontWeight: '600' },
  dayCell: { width: '14.2857%', height: 40, alignItems: 'center', justifyContent: 'center' },
  dateCircle: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: 'transparent', overflow: 'hidden' },
  heatFill: { position: 'absolute', top: 1, right: 1, bottom: 1, left: 1, borderRadius: 15 },
  dayNumber: { fontSize: 13, fontWeight: '600' },
  today: { fontWeight: '900' },
  status: { minHeight: 28, marginTop: 4, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  statusText: { fontSize: 11 },
  lexend: { fontFamily: 'LexendBold', fontWeight: 'normal' },
  instrument: { fontFamily: 'InstrumentMedium' },
});
