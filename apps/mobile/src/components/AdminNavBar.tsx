import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useAppTheme } from '../theme/ThemeContext';
import SlidingTabIndicator from './SlidingTabIndicator';
import Icon from './Icon';

const destinations = [
  { key: 'overview', title: 'Home', path: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z' },
  { key: 'customers', title: 'Customers', path: 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2Z' },
  { key: 'plans', title: 'Plans' },
  { key: 'staff', title: 'Staff', path: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM2 20v-2a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v2M17 4.5a3.3 3.3 0 0 1 0 6.5M18.5 14a4 4 0 0 1 3.5 4v2' },
] as const;

export type AdminDestination = typeof destinations[number]['key'];

export default function AdminNavBar({ selected, onNavigate }: {
  selected?: AdminDestination;
  onNavigate: (destination: AdminDestination) => void;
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
            {item.key === 'plans' ? <Icon name="planCard" size={21} color={color} strokeWidth={1.7} /> : (
              <Svg width={21} height={21} viewBox="0 0 24 24">
                <Path d={item.path} fill="none" stroke={color} strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" />
              </Svg>
            )}
            <Text numberOfLines={1} style={[styles.label, { color }]}>{item.title}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  dock: { position: 'absolute', zIndex: 12, alignSelf: 'center', bottom: 20, width: '92%', maxWidth: 358, borderWidth: 1, borderRadius: 999, padding: 5, gap: 3, flexDirection: 'row' },
  tab: { flex: 1, minHeight: 47, borderRadius: 999, alignItems: 'center', justifyContent: 'center', gap: 2 },
  label: { fontSize: 11, fontWeight: '600' },
});
