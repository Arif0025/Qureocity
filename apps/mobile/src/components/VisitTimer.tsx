import { memo } from 'react';
import { overdueTime } from '../lib/visitTime';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { useAppTheme } from '../theme/ThemeContext';

const SIZE = 42;
const STROKE = 3.75;
const RADIUS = (SIZE - STROKE) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
// A three-quarter gauge: 270° of arc with the gap at the bottom.
const ARC = CIRCUMFERENCE * 0.75;
// SVG strokes start at 3 o'clock; turning 135° starts the arc at the bottom-left.
const ARC_ROTATION = `rotate(135 ${SIZE / 2} ${SIZE / 2})`;

function compact(minutes: number) {
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
}

function spoken(minutes: number) {
  return minutes >= 60 ? `${Math.floor(minutes / 60)} hours ${minutes % 60} minutes` : `${minutes} minutes`;
}

/**
 * A three-quarter ring that starts full at check-in and drains as the visit's time is used,
 * with the time left inside it. Emerald with plenty of time, amber in the last 15 minutes,
 * crimson once overdue. `now` comes from the screen's own clock tick, so every row updates together.
 */
export default memo(function VisitTimer({ start, end, now, fontLoaded = true }: {
  start: string | null;
  end: string | null;
  now: number;
  fontLoaded?: boolean;
}) {
  const { palette } = useAppTheme();
  const amber = palette.mode === 'dark' ? palette.accentYellow : '#B7791F';
  const endAt = end ? Date.parse(end) : NaN;
  const startAt = start ? Date.parse(start) : NaN;
  const unlimited = !Number.isFinite(endAt);
  const remainingMs = unlimited ? 0 : endAt - now;
  const overdue = !unlimited && remainingMs <= 0;
  const minutesLeft = Math.max(0, Math.ceil(remainingMs / 60_000));
  const total = !unlimited && Number.isFinite(startAt) && endAt > startAt ? endAt - startAt : 0;
  // Filled share of the arc = share of the visit still left, so it drains like a countdown.
  const left = unlimited || overdue ? 0 : total ? Math.min(1, Math.max(0, remainingMs / total)) : 1;
  const color = unlimited ? palette.textMuted : overdue ? palette.crimson : minutesLeft <= 15 ? amber : palette.emerald;
  const over = overdue ? overdueTime(-remainingMs) : null;
  const label = unlimited ? '∞' : over ? over.label : compact(minutesLeft);
  const a11y = unlimited ? 'No time limit' : over ? over.spoken : `${spoken(minutesLeft)} left`;
  return <View accessible accessibilityLabel={a11y} style={styles.gauge}>
    <Svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} style={StyleSheet.absoluteFill}>
      <Circle cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} fill="none" strokeWidth={STROKE} strokeLinecap="round"
        stroke={overdue ? palette.crimson : palette.outline} strokeOpacity={overdue ? 0.45 : 1}
        strokeDasharray={`${ARC} ${CIRCUMFERENCE}`} transform={ARC_ROTATION} />
      {left > 0 ? <Circle cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} fill="none" strokeWidth={STROKE} strokeLinecap="round"
        stroke={color} strokeDasharray={`${ARC * left} ${CIRCUMFERENCE}`} transform={ARC_ROTATION} /> : null}
    </Svg>
    <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}
      style={[styles.label, { color }, label.length > 4 && styles.labelLong, fontLoaded && styles.instrument]}>{label}</Text>
    {over ? <Text style={{color, fontSize: 9, lineHeight: 10, includeFontPadding: false}}>over</Text> : null}
  </View>;
});

const styles = StyleSheet.create({
  gauge: { width: SIZE, height: SIZE, alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: 12, maxWidth: SIZE - STROKE * 2 - 3, textAlign: 'center', fontVariant: ['tabular-nums'], includeFontPadding: false },
  labelLong: { fontSize: 10 },
  instrument: { fontFamily: 'InstrumentMedium' },
});
