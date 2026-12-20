import { useEffect, useRef } from 'react';
import { Animated, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { colors, radius, shadows } from '../theme/tokens';
import Icon from './Icon';

export function SkeletonBlock({ height = 76, style }: { height?: number; style?: ViewStyle }) {
  const pulse = useRef(new Animated.Value(0.45)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 0.9, duration: 700, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0.45, duration: 700, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  return <Animated.View style={[styles.skeleton, { height, opacity: pulse }, style]} />;
}

export function ToastBanner({
  message,
  tone = 'success',
}: {
  message: string | null;
  tone?: 'success' | 'info' | 'error';
}) {
  if (!message) return null;
  const bg = tone === 'error' ? colors.dangerSurface : tone === 'info' ? colors.plumTint : colors.mintBg;
  const fg = tone === 'error' ? colors.coral : tone === 'info' ? colors.plumDark : colors.mint;
  const icon = tone === 'error' ? 'close' : 'check';

  return (
    <View accessibilityLiveRegion="polite" style={[styles.toast, { backgroundColor: bg, borderColor: `${fg}33` }, shadows.card]}>
      <Icon name={icon} size={14} color={fg} strokeWidth={2.2} />
      <Text style={[styles.toastText, { color: fg }]} numberOfLines={2}>{message}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  skeleton: {
    borderRadius: radius.lg,
    backgroundColor: colors.line,
    marginBottom: 10,
    opacity: 0.5,
  },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: radius.md,
    borderWidth: 1,
    marginBottom: 12,
  },
  toastText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '700',
  },
});
