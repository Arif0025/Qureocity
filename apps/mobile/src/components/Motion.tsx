import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, Easing, Pressable, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';

/** Keeps something mounted while it animates out. progress runs 0 → 1 on open and back on close (native driver). */
export function usePresence(open: boolean, { enter = 220, exit = 160 }: { enter?: number; exit?: number } = {}) {
  const [mounted, setMounted] = useState(open);
  const progress = useRef(new Animated.Value(open ? 1 : 0)).current;
  useEffect(() => {
    if (open) setMounted(true);
    const animation = Animated.timing(progress, {
      toValue: open ? 1 : 0, duration: open ? enter : exit,
      easing: open ? Easing.out(Easing.cubic) : Easing.in(Easing.quad), useNativeDriver: true,
    });
    animation.start(({ finished }) => { if (finished && !open) setMounted(false); });
    return () => animation.stop();
  }, [enter, exit, open, progress]);
  return { mounted, progress };
}

/** A pop-up over a dimmed backdrop that fades and scales in and out. style lays out the content (centre it, pad it). */
export function PopOverlay({ open, onDismiss, dismissDisabled = false, backdropColor = 'rgba(0,0,0,0.55)', style, children }: {
  open: boolean;
  onDismiss: () => void;
  dismissDisabled?: boolean;
  backdropColor?: string;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const { mounted, progress } = usePresence(open);
  if (!mounted) return null;
  return <Animated.View pointerEvents={open ? 'auto' : 'none'} style={[StyleSheet.absoluteFill, { opacity: progress }]}>
    <Pressable accessible={false} importantForAccessibility="no" disabled={dismissDisabled} onPress={onDismiss}
      style={[StyleSheet.absoluteFill, { backgroundColor: backdropColor }]} />
    <Animated.View pointerEvents="box-none" style={[StyleSheet.absoluteFill, style, {
      transform: [
        { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [0.95, 1] }) },
        { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) },
      ],
    }]}>{children}</Animated.View>
  </Animated.View>;
}

/** Fades and slides its children whenever swapKey changes (direction -1 slides from the left, 1 from the right, 0 from below). */
export function FadeSwap({ swapKey, direction = 0, style, children }: {
  swapKey: string | number;
  direction?: number;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const progress = useRef(new Animated.Value(1)).current;
  const first = useRef(true);
  const fromX = useRef(0);
  fromX.current = direction * 18;
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    progress.setValue(0);
    const animation = Animated.timing(progress, { toValue: 1, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [progress, swapKey]);
  return <Animated.View style={[style, {
    opacity: progress,
    transform: direction
      ? [{ translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [fromX.current, 0] }) }]
      : [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) }],
  }]}>{children}</Animated.View>;
}

/** Smoothly tweens a list of numbers toward new targets, for counters and charts. */
export function useTweenedNumbers(targets: number[], duration = 520) {
  const [values, setValues] = useState(() => targets.map(() => 0));
  const fromRef = useRef(values);
  const key = targets.join('|');
  useEffect(() => {
    const from = fromRef.current.length === targets.length ? fromRef.current : targets.map(() => 0);
    const driver = new Animated.Value(0);
    const id = driver.addListener(({ value }) => {
      const next = targets.map((target, index) => from[index] + (target - from[index]) * value);
      fromRef.current = next;
      setValues(next);
    });
    const animation = Animated.timing(driver, { toValue: 1, duration, easing: Easing.out(Easing.cubic), useNativeDriver: false });
    animation.start(({ finished }) => { if (finished) { fromRef.current = targets; setValues(targets); } });
    return () => { animation.stop(); driver.removeListener(id); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, duration]);
  return values.length === targets.length ? values : targets;
}

/**
 * Expands and collapses its children smoothly. The content is measured off-flow, the height eases on the JS
 * thread and the content fades and slides on the native driver, so it doesn't depend on LayoutAnimation.
 */
export function Collapsible({ open, duration = 260, children }: { open: boolean; duration?: number; children: ReactNode }) {
  const [mounted, setMounted] = useState(open);
  const [contentHeight, setContentHeight] = useState(0);
  const height = useRef(new Animated.Value(0)).current;
  const reveal = useRef(new Animated.Value(open ? 1 : 0)).current;
  useEffect(() => { if (open) setMounted(true); }, [open]);
  useEffect(() => {
    if (!mounted) return;
    if (open && !contentHeight) return; // wait for the first measurement
    const toHeight = open ? contentHeight : 0;
    const animation = Animated.parallel([
      Animated.timing(height, { toValue: toHeight, duration, easing: Easing.out(Easing.cubic), useNativeDriver: false }),
      Animated.timing(reveal, { toValue: open ? 1 : 0, duration: open ? duration : Math.round(duration * 0.6), easing: open ? Easing.out(Easing.cubic) : Easing.in(Easing.quad), useNativeDriver: true }),
    ]);
    animation.start(({ finished }) => { if (finished && !open) setMounted(false); });
    return () => animation.stop();
  }, [contentHeight, duration, height, mounted, open, reveal]);
  if (!mounted) return null;
  return <Animated.View style={{ height, overflow: 'hidden' }}>
    <Animated.View
      onLayout={({ nativeEvent }) => {
        const next = Math.round(nativeEvent.layout.height);
        if (next > 0 && Math.abs(next - contentHeight) > 1) setContentHeight(next);
      }}
      style={{ position: 'absolute', top: 0, left: 0, right: 0, opacity: reveal,
        transform: [{ translateY: reveal.interpolate({ inputRange: [0, 1], outputRange: [-8, 0] }) }] }}>
      {children}
    </Animated.View>
  </Animated.View>;
}

/** A chevron that turns smoothly between closed (pointing right, or down with closedDeg) and open. */
export function TurningChevron({ open, closedDeg = 0, openDeg = 90, children }: { open: boolean; closedDeg?: number; openDeg?: number; children: ReactNode }) {
  const turn = useRef(new Animated.Value(open ? 1 : 0)).current;
  useEffect(() => {
    const animation = Animated.timing(turn, { toValue: open ? 1 : 0, duration: 240, easing: Easing.out(Easing.cubic), useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [open, turn]);
  return <Animated.View style={{ transform: [{ rotate: turn.interpolate({ inputRange: [0, 1], outputRange: [`${closedDeg}deg`, `${openDeg}deg`] }) }] }}>{children}</Animated.View>;
}

/** Fades and scales its children in when they mount, for pop-up cards. */
export function PopIn({ style, children }: { style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const animation = Animated.timing(progress, { toValue: 1, duration: 240, easing: Easing.out(Easing.cubic), useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [progress]);
  return <Animated.View style={[style, { opacity: progress, transform: [
    { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] }) },
    { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) },
  ] }]}>{children}</Animated.View>;
}

/**
 * Follows its children's height smoothly: when content grows or shrinks (a card arrives, a row leaves), the space
 * eases to the new size so whatever sits below glides instead of jumping. The first measurement is applied at once.
 */
export function AutoHeight({ duration = 320, style, contentStyle, children }: { duration?: number; style?: StyleProp<ViewStyle>; contentStyle?: StyleProp<ViewStyle>; children: ReactNode }) {
  const height = useRef(new Animated.Value(0)).current;
  const [measured, setMeasured] = useState<number | null>(null);
  const settled = useRef(false);
  useEffect(() => {
    if (measured == null) return;
    if (!settled.current) { settled.current = true; height.setValue(measured); return; }
    const animation = Animated.timing(height, { toValue: measured, duration, easing: Easing.inOut(Easing.cubic), useNativeDriver: false });
    animation.start();
    return () => animation.stop();
  }, [duration, height, measured]);
  return <Animated.View style={[style, { height, overflow: 'hidden' }]}>
    <Animated.View
      onLayout={({ nativeEvent }) => {
        const next = Math.round(nativeEvent.layout.height);
        setMeasured(prev => (prev != null && Math.abs(prev - next) <= 1 ? prev : next));
      }}
      style={[{ position: 'absolute', top: 0, left: 0, right: 0 }, contentStyle]}>
      {children}
    </Animated.View>
  </Animated.View>;
}
