import { useMemo, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import type { StitchPalette } from '../theme/ThemeContext';
import Icon, { type IconName } from './Icon';
import { useDropdownAnimation } from './useDropdownAnimation';
import SlidingTabIndicator from './SlidingTabIndicator';
import { TurningChevron } from './Motion';

export type NotificationTab = 'activity' | 'history' | 'birthdays' | 'expiry';

const REMINDERS: { value: NotificationTab; label: string; icon: IconName }[] = [
  { value: 'birthdays', label: 'Upcoming birthdays', icon: 'cake' },
  { value: 'expiry', label: 'Expiring in 7 days', icon: 'hourglass' },
];

/**
 * Notifications header tabs: Today, Review history, and a Reminders menu
 * that holds upcoming birthdays and memberships expiring soon.
 */
export default function NotificationTabs({ selected, onSelect, palette, fontLoaded }: {
  selected: NotificationTab;
  onSelect: (tab: NotificationTab) => void;
  palette: StitchPalette;
  fontLoaded: boolean;
}) {
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const font = fontLoaded ? styles.instrument : null;
  const [menuOpen, setMenuOpen] = useState(false);
  const menu = useDropdownAnimation(menuOpen);
  const reminder = REMINDERS.find((item) => item.value === selected);

  const tab = (value: NotificationTab, label: string, icon?: IconName) => {
    const on = selected === value;
    return (
      <Pressable key={value} accessibilityRole="tab" accessibilityState={{ selected: on }}
        onPress={() => { setMenuOpen(false); onSelect(value); }}
        style={styles.option}>
        {icon ? <Icon name={icon} size={13} color={on ? palette.text : palette.textMuted} /> : null}
        <Text style={[styles.label, on && styles.labelOn, font]} numberOfLines={1}>{label}</Text>
      </Pressable>
    );
  };

  return (
    <View style={styles.wrap}>
      <View accessibilityRole="tablist" style={styles.control}>
        <SlidingTabIndicator index={selected === 'activity' ? 0 : selected === 'history' ? 1 : 2} count={3} inset={3} gap={0} color={palette.surfaceHighest} />
        {tab('activity', 'Today', 'clock')}
        {tab('history', 'Review history', 'check')}
        <Pressable accessibilityRole="tab" accessibilityState={{ selected: !!reminder, expanded: menuOpen }}
          onPress={() => setMenuOpen((open) => !open)}
          style={styles.option}>
          <Icon name={reminder?.icon ?? 'bell'} size={13} color={reminder ? palette.text : palette.textMuted} />
          <Text style={[styles.label, !!reminder && styles.labelOn, font]} numberOfLines={1}>{reminder ? (reminder.value === 'birthdays' ? 'Birthdays' : 'Expiring') : 'Reminders'}</Text>
          <TurningChevron open={menuOpen} closedDeg={90} openDeg={-90}>
            <Icon name="chevronRight" size={11} color={palette.textMuted} />
          </TurningChevron>
        </Pressable>
      </View>
      {menu.visible ? (
        <Animated.View style={[styles.menu, menu.style]}>
          {REMINDERS.map((item) => {
            const on = selected === item.value;
            return (
              <Pressable key={item.value} accessibilityRole="menuitem" accessibilityState={{ selected: on }}
                onPress={() => { setMenuOpen(false); onSelect(item.value); }}
                style={({ pressed }) => [styles.menuItem, on && styles.menuItemOn, pressed && styles.pressed]}>
                <Icon name={item.icon} size={16} color={on ? palette.primary : palette.text} />
                <Text style={[styles.menuText, on && styles.menuTextOn, font]}>{item.label}</Text>
                {on ? <Icon name="check" size={14} color={palette.primary} /> : null}
              </Pressable>
            );
          })}
        </Animated.View>
      ) : null}
    </View>
  );
}

const makeStyles = (palette: StitchPalette) => StyleSheet.create({
  instrument: { fontFamily: 'InstrumentMedium', fontWeight: 'normal' },
  wrap: { zIndex: 20 },
  control: { flexDirection: 'row', borderRadius: 999, padding: 3, backgroundColor: palette.surfaceLow },
  option: { flex: 1, minHeight: 40, borderRadius: 999, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, paddingHorizontal: 4 },
  optionOn: { backgroundColor: palette.surfaceHighest },
  label: { color: palette.textMuted, fontSize: 12, flexShrink: 1 },
  labelOn: { color: palette.text },
  menu: {
    position: 'absolute', top: 50, right: 0, width: 230, borderRadius: 16, padding: 6,
    backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.outline,
    shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 16, shadowOffset: { width: 0, height: 8 }, elevation: 12,
  },
  menuItem: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 10, borderRadius: 11 },
  menuItemOn: { backgroundColor: palette.purpleBg },
  menuText: { flex: 1, color: palette.text, fontSize: 13 },
  menuTextOn: { color: palette.primary, fontWeight: '700' },
  pressed: { opacity: 0.8 },
});
