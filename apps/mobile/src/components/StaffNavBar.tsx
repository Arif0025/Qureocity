import { useEffect, useRef, type ReactNode } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useAppTheme } from '../theme/ThemeContext';
import SlidingTabIndicator from './SlidingTabIndicator';
import Icon from './Icon';

const destinations = [
  { key: 'home', title: 'Home', path: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z' },
  { key: 'directory', title: 'Customers', path: 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2Z' },
  { key: 'attendance', title: 'Attendance' },
  { key: 'settings', title: 'Settings' },
] as const;

export type StaffDestination = typeof destinations[number]['key'];

/** Staff bottom dock, matching the admin one: a sliding highlight and a small lift on the chosen icon. */
export default function StaffNavBar({ selected, onNavigate }: {
  selected?: StaffDestination;
  onNavigate: (destination: StaffDestination) => void;
}) {
  const { palette } = useAppTheme();
  return (
    <View accessibilityRole="tablist" style={[styles.dock, { backgroundColor: palette.dockBg, borderColor: palette.dockBorder }]}>
      <SlidingTabIndicator index={destinations.findIndex(item => item.key === selected)} count={destinations.length}
        inset={5 + StyleSheet.hairlineWidth} gap={3} color={palette.dockActiveBg} />
      {destinations.map(item => {
        const active = item.key === selected;
        const color = active ? palette.text : palette.textMuted;
        return (
          <Pressable key={item.key} accessibilityRole="tab" accessibilityLabel={item.title}
            accessibilityState={{ selected: active }} onPress={() => onNavigate(item.key)}
            style={styles.tab}>
            <Lift active={active}>
              {item.key === 'attendance' ? <Icon name="calendarMonth" size={21} color={color} strokeWidth={1.7} />
                : item.key === 'settings' ? <Icon name="settings" size={21} color={color} strokeWidth={1.7} />
                : (
                  <Svg width={21} height={21} viewBox="0 0 24 24">
                    <Path d={item.path} fill="none" stroke={color} strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" />
                  </Svg>
                )}
            </Lift>
            <Text numberOfLines={1} style={[styles.label, { color }]}>{item.title}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function Lift({ active, children }: { active: boolean; children: ReactNode }) {
  const progress = useRef(new Animated.Value(active ? 1 : 0)).current;
  useEffect(() => {
    const animation = active
      ? Animated.sequence([
        Animated.timing(progress, { toValue: 1.25, duration: 140, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
        Animated.spring(progress, { toValue: 1, damping: 9, stiffness: 220, mass: 0.6, useNativeDriver: true }),
      ])
      : Animated.timing(progress, { toValue: 0, duration: 160, easing: Easing.out(Easing.cubic), useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [active, progress]);
  return (
    <Animated.View style={{
      transform: [
        { translateY: progress.interpolate({ inputRange: [0, 1, 1.25], outputRange: [0, -1, -2.5], extrapolate: 'clamp' }) },
        { scale: progress.interpolate({ inputRange: [0, 1, 1.25], outputRange: [1, 1.06, 1.14], extrapolate: 'clamp' }) },
      ],
    }}>{children}</Animated.View>
  );
}

const styles = StyleSheet.create({
  dock: { position: 'absolute', zIndex: 12, alignSelf: 'center', bottom: 20, width: '92%', maxWidth: 358, borderWidth: 1, borderRadius: 999, padding: 5, gap: 3, flexDirection: 'row' },
  tab: { flex: 1, minHeight: 47, borderRadius: 999, alignItems: 'center', justifyContent: 'center', gap: 2 },
  label: { fontSize: 11, fontWeight: '600' },
});
