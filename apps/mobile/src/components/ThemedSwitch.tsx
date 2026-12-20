import { useEffect, useRef } from 'react';
import { Animated, Easing, Pressable, StyleSheet, View } from 'react-native';
import { useAppTheme } from '../theme/ThemeContext';

/**
 * A compact, theme-matched on/off switch that looks the same on Android and iOS.
 * Purple when on in light mode, yellow when on in dark mode. The thumb slides on the native driver.
 */
export default function ThemedSwitch({ value, onValueChange, disabled = false, accessibilityLabel, size = 'regular' }: {
  value: boolean;
  onValueChange: (next: boolean) => void;
  disabled?: boolean;
  accessibilityLabel?: string;
  size?: 'regular' | 'small';
}) {
  const { palette } = useAppTheme();
  const width = size === 'small' ? 36 : 44;
  const height = size === 'small' ? 22 : 26;
  const thumb = height - 6;
  const travel = width - thumb - 6;
  const progress = useRef(new Animated.Value(value ? 1 : 0)).current;
  useEffect(() => {
    const animation = Animated.timing(progress, { toValue: value ? 1 : 0, duration: 180, easing: Easing.out(Easing.cubic), useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [progress, value]);
  const onColor = palette.mode === 'dark' ? palette.accentYellow : palette.primary;
  const thumbOn = palette.mode === 'dark' ? palette.onAccentYellow : '#FFFFFF';
  return <Pressable accessibilityRole="switch" accessibilityLabel={accessibilityLabel} accessibilityState={{ checked: value, disabled }}
    disabled={disabled} hitSlop={8} onPress={() => onValueChange(!value)} style={disabled && styles.disabled}>
    <View style={{ width, height, borderRadius: height / 2, justifyContent: 'center', backgroundColor: palette.surfaceHighest }}>
      <Animated.View style={[StyleSheet.absoluteFill, { borderRadius: height / 2, backgroundColor: onColor, opacity: progress }]} />
      <Animated.View style={{
        width: thumb, height: thumb, borderRadius: thumb / 2, marginLeft: 3,
        backgroundColor: value ? thumbOn : palette.surface,
        transform: [{ translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [0, travel] }) }],
        shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 2, shadowOffset: { width: 0, height: 1 }, elevation: 2,
      }} />
    </View>
  </Pressable>;
}

const styles = StyleSheet.create({ disabled: { opacity: 0.4 } });
