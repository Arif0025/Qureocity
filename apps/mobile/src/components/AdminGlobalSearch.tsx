import { useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentRef, RefObject } from 'react';
import { ActivityIndicator, Animated, Easing, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { supabase } from '../lib/supabase';
import { useAppTheme } from '../theme/ThemeContext';
import Icon, { type IconName } from './Icon';

type Person = { customer_id: string; parent_name: string; phone: string; children: { id: string; name: string }[] | null };
type Employee = { id: string; name: string; role: string };
export type CustomerSearchTarget = { customerId: string; phone: string; childId?: string };
/** A child who is checked in right now, from dashboard_list_checked_in_kids. */
export type ActiveSearchKid = { session_id: string; child_id: string; child_name: string };
type Destination = { key: string; label: string; icon: IconName; keywords?: string; open: () => void };
type Result = { key: string; label: string; detail?: string } & (
  { kind: 'customer'; target: CustomerSearchTarget } |
  { kind: 'employee'; id: string } |
  { kind: 'destination'; icon: IconName; open: () => void }
);

const normalize = (value: string) => value.toLowerCase().trim().replace(/\s+/g, ' ');
const includesTerms = (value: string, query: string) => query.split(' ').every(term => normalize(value).includes(term));

export default function AdminGlobalSearch({ visible, anchor, logo, container, destinations, fontsLoaded, onClose, onOpenCustomer, onCheckInCustomer, onCheckOutKid, onOpenEmployee, includeStaff = true }: {
  visible: boolean;
  anchor: RefObject<ComponentRef<typeof View> | null>;
  logo: RefObject<ComponentRef<typeof View> | null>;
  container: RefObject<ComponentRef<typeof View> | null>;
  destinations: Destination[];
  fontsLoaded: boolean;
  onClose: () => void;
  onOpenCustomer: (target: CustomerSearchTarget) => void;
  onCheckInCustomer: (target: CustomerSearchTarget) => void;
  /** Children already checked in get Check out instead of Check in. */
  onCheckOutKid: (kid: ActiveSearchKid) => void;
  onOpenEmployee: (id: string) => void;
  /** Staff phones skip the team lookup: they can only see their own employee row. */
  includeStaff?: boolean;
}) {
  const { palette } = useAppTheme();
  const [query, setQuery] = useState('');
  const term = normalize(query);
  const [matches, setMatches] = useState<{ query: string; people: Person[]; staff: Employee[]; active: Record<string, ActiveSearchKid>; failed: boolean } | null>(null);
  const [position, setPosition] = useState<{ right: number; top: number; width: number; resultsHeight: number } | null>(null);
  const progress = useRef(new Animated.Value(0)).current;
  const { height, width } = useWindowDimensions();

  useEffect(() => {
    if (!visible) return;
    let live = true;
    const measure = (keyboardTop?: number) => {
      container.current?.measureInWindow((rootX, rootY, rootWidth, rootHeight) => {
        anchor.current?.measureInWindow((x, y, anchorWidth, anchorHeight) => {
          logo.current?.measureInWindow((logoX, _, logoWidth) => {
            if (!live || !anchorWidth || !rootWidth || !logoWidth) return;
            const top = Math.max(0, y - rootY + (anchorHeight - fieldHeight) / 2);
            const right = Math.max(12, rootX + rootWidth - x - anchorWidth);
            const bottom = Math.min(rootY + rootHeight, keyboardTop ?? Infinity) - rootY;
            const available = rootX + rootWidth - right - (logoX + logoWidth + 16);
            setPosition({
              right, top, width: Math.min(260, available),
              resultsHeight: Math.max(0, Math.min(320, bottom - top - fieldHeight - 14)),
            });
          });
        });
      });
    };
    measure(Keyboard.metrics()?.screenY);
    const shown = Keyboard.addListener('keyboardDidShow', event => measure(event.endCoordinates.screenY));
    const hidden = Keyboard.addListener('keyboardDidHide', () => measure());
    return () => { live = false; shown.remove(); hidden.remove(); };
  }, [anchor, logo, container, height, width, visible]);

  const positioned = position !== null;
  useEffect(() => {
    if (!positioned) return;
    if (!visible) Keyboard.dismiss();
    const animation = Animated.timing(progress, {
      toValue: visible ? 1 : 0,
      duration: visible ? 260 : 200,
      easing: visible ? Easing.out(Easing.cubic) : Easing.inOut(Easing.cubic),
      useNativeDriver: false,
    });
    animation.start(({ finished }) => {
      if (finished && !visible) {
        setPosition(null);
        setQuery('');
        setMatches(null);
      }
    });
    return () => animation.stop();
  }, [visible, positioned, progress]);

  const waiting = visible && term.length >= 2 && matches?.query !== term;

  useEffect(() => {
    if (!visible || term.length < 2) return;
    let live = true;
    const timer = setTimeout(async () => {
      const numeric = /^[+\d().\s-]+$/.test(term);
      const digits = term.replace(/\D/g, '');
      const phoneQuery = digits.startsWith('91') && digits.length === 12 ? digits.slice(2) : digits;
      // The directory search treats percent and underscore as wildcards.
      const customerQuery = numeric && digits.length >= 2 ? phoneQuery : term.replace(/[%_\\]/g, '');
      try {
        // Who is on site is fetched with every search, so a child checked in a moment ago shows Check out.
        const [people, staff, onSite] = await Promise.all([
          customerQuery.length >= 2 ? supabase.rpc('directory_browse_customers_with_plans', { p_query: customerQuery, p_limit: 12, p_offset: 0 }) : Promise.resolve(null),
          !numeric && includeStaff ? supabase.from('employees').select('id,name,role').order('name') : Promise.resolve(null),
          customerQuery.length >= 2 ? supabase.rpc('dashboard_list_checked_in_kids') : Promise.resolve(null),
        ]);
        const active: Record<string, ActiveSearchKid> = {};
        for (const kid of (onSite?.data ?? []) as ActiveSearchKid[]) if (kid.child_id && kid.session_id) active[kid.child_id] = kid;
        if (live) setMatches({
          query: term,
          people: (people?.data ?? []) as Person[],
          staff: (staff?.data ?? []) as Employee[],
          active,
          failed: Boolean(people?.error || staff?.error || onSite?.error),
        });
      } catch {
        if (live) setMatches({ query: term, people: [], staff: [], active: {}, failed: true });
      }
    }, 220);
    return () => { live = false; clearTimeout(timer); };
  }, [term, visible, includeStaff]);

  const results = useMemo(() => {
    if (term.length < 2) return [];
    const rows: Result[] = destinations
      .filter(item => includesTerms([item.label, item.key, item.keywords].filter(Boolean).join(' '), term))
      .map(item => ({ kind: 'destination', key: 'destination:' + item.key, label: item.label, icon: item.icon, open: item.open }));
    if (matches?.query === term) {
      let childResultCount = 0;
      for (const family of matches.people) {
        const children = (family.children ?? []).filter(child => includesTerms(child.name, term));
        if (children.length) {
          for (const child of children) {
            if (childResultCount >= 12) break;
            childResultCount += 1;
            rows.push({
            key: 'child:' + child.id,
            label: child.name,
            detail: [family.parent_name, family.phone].filter(Boolean).join(' · '),
            kind: 'customer',
            target: { customerId: family.customer_id, phone: family.phone, childId: child.id },
            });
          }
        } else {
          rows.push({
            key: 'family:' + family.customer_id,
            label: family.parent_name,
            detail: [family.phone, (family.children ?? []).map(child => child.name).join(', ')].filter(Boolean).join(' · '),
            kind: 'customer',
            target: { customerId: family.customer_id, phone: family.phone },
          });
          for (const child of (family.children ?? []).slice(0, 4)) {
            if (childResultCount >= 12) break;
            childResultCount += 1;
            rows.push({
              key: 'child:' + child.id,
              label: child.name,
              detail: `Child · ${family.parent_name}${family.phone ? ' · ' + family.phone : ''}`,
              kind: 'customer',
              target: { customerId: family.customer_id, phone: family.phone, childId: child.id },
            });
          }
        }
      }
      for (const employee of matches.staff.filter(row => includesTerms(row.name, term)).slice(0, 12)) {
        rows.push({ key: 'employee:' + employee.id, label: employee.name, detail: employee.role === 'admin' ? 'Admin' : 'Staff', kind: 'employee', id: employee.id });
      }
    }
    return rows;
  }, [destinations, matches, term]);

  const select = (item: Result) => {
    Keyboard.dismiss();
    onClose();
    if (item.kind === 'customer') onOpenCustomer(item.target);
    else if (item.kind === 'employee') onOpenEmployee(item.id);
    else item.open();
  };

  const checkIn = (target: CustomerSearchTarget) => {
    Keyboard.dismiss();
    onClose();
    onCheckInCustomer(target);
  };

  const checkOut = (kid: ActiveSearchKid) => {
    Keyboard.dismiss();
    onClose();
    onCheckOutKid(kid);
  };

  if (!position) return null;

  const close = () => {
    Keyboard.dismiss();
    onClose();
  };
  const panelWidth = progress.interpolate({ inputRange: [0, 1], outputRange: [fieldHeight, position.width] });

  return (
    <View pointerEvents={visible ? 'box-none' : 'none'} accessibilityElementsHidden={!visible}
      importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'} style={styles.overlay}>
      <Pressable style={StyleSheet.absoluteFill} onPress={close} accessible={false} />
      <Animated.View style={[styles.panel, { right: position.right, top: position.top, width: panelWidth }]}>
        <View style={[styles.searchRow, { backgroundColor: palette.bg }]}>
          <Animated.View pointerEvents="none" style={[styles.underline, { backgroundColor: '#FFFFFF', opacity: progress }]} />
          <TextInput accessibilityLabel="Global search" value={query} onChangeText={setQuery} autoFocus editable={visible}
            placeholder="Search" placeholderTextColor={palette.textMuted}
            autoCapitalize="none" autoCorrect={false} returnKeyType="search" submitBehavior="submit"
            style={[styles.input, fontsLoaded && styles.instrument, { color: palette.text }]} />
          <Pressable accessibilityRole="button" accessibilityLabel="Close search" onPress={close} style={styles.trigger}>
            <Icon name="search" size={24} color={palette.text} />
          </Pressable>
        </View>
        {visible && term.length >= 2 && position.resultsHeight > 0 ? <View style={[styles.dropdown, {
          maxHeight: position.resultsHeight, backgroundColor: palette.dockBg, borderColor: palette.dockBorder,
        }]}>
          <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled" contentContainerStyle={styles.results}>
            {waiting ? <ActivityIndicator style={styles.progress} color={palette.primary} />
              : matches?.query === term && matches.failed ? <Text accessibilityRole="alert" style={[styles.message, { color: palette.crimson }]}>Some results couldn’t load. Edit your search to retry.</Text> : null}
            {!waiting && !results.length ? <Text style={[styles.message, { color: palette.textMuted }]}>
              No matches found.
            </Text> : null}
            {results.map(item => (
              <View key={item.key} style={styles.result}>
                <Pressable accessibilityRole="button" onPress={() => select(item)}
                  style={({ pressed }) => [styles.resultMain, pressed && { backgroundColor: palette.dockActiveBg }]}>
                  <Icon name={item.kind === 'destination' ? item.icon : item.kind === 'customer' ? 'customers' : 'staff'} size={18} color={palette.textMuted} />
                  <View style={styles.resultCopy}>
                    <Text numberOfLines={1} style={[styles.resultTitle, fontsLoaded && styles.instrument, { color: palette.text }]}>{item.label}</Text>
                    {item.detail ? <Text numberOfLines={1} style={[styles.resultDetail, fontsLoaded && styles.instrument, { color: palette.textMuted }]}>{item.detail}</Text> : null}
                  </View>
                </Pressable>
                {item.kind === 'customer' && item.target.childId ? (() => {
                  const activeKid = matches?.active[item.target.childId];
                  return activeKid ? <Pressable accessibilityRole="button"
                    accessibilityLabel={`Check out ${item.label}`} onPress={() => checkOut(activeKid)}
                    style={[styles.resultCheckIn, { backgroundColor: palette.crimsonBg }]}>
                    <Text style={[styles.resultCheckInText, fontsLoaded && styles.instrument, { color: palette.crimson }]}>Check out</Text>
                  </Pressable> : <Pressable accessibilityRole="button"
                    accessibilityLabel={`Check in ${item.label}`} onPress={() => checkIn(item.target)}
                    style={[styles.resultCheckIn, { backgroundColor: palette.mode === 'dark' ? palette.accentYellow : palette.primary }]}>
                    <Text style={[styles.resultCheckInText, fontsLoaded && styles.instrument, { color: palette.mode === 'dark' ? palette.onAccentYellow : palette.onPrimary }]}>Check in</Text>
                  </Pressable>;
                })() : null}
              </View>
            ))}
          </ScrollView>
        </View> : null}
      </Animated.View>
    </View>
  );
}

const fieldHeight = 42;
const styles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFill, zIndex: 30, elevation: 16 },
  panel: { position: 'absolute' },
  trigger: { width: fieldHeight, height: fieldHeight, alignItems: 'center', justifyContent: 'center' },
  searchRow: { height: fieldHeight, flexDirection: 'row', alignItems: 'center', overflow: 'hidden' },
  underline: { position: 'absolute', left: 0, right: 28, bottom: 4, height: StyleSheet.hairlineWidth },

  dropdown: { marginTop: 6, width: '100%', borderRadius: 20, borderWidth: 1, elevation: 6, overflow: 'hidden' },
  input: { flex: 1, minWidth: 0, fontSize: 16, paddingVertical: 8, paddingHorizontal: 6 },
  instrument: { fontFamily: 'InstrumentMedium' },
  results: { padding: 5 },
  progress: { marginTop: 16 },
  message: { fontSize: 14, padding: 12 },
  result: { minHeight: 48, paddingHorizontal: 5, borderRadius: 14, alignItems: 'center', flexDirection: 'row', gap: 4 },
  resultMain: { flex: 1, minWidth: 0, minHeight: 48, paddingHorizontal: 5, paddingVertical: 6, borderRadius: 12, alignItems: 'center', flexDirection: 'row', gap: 8 },
  resultCheckIn: { minHeight: 34, borderRadius: 10, paddingHorizontal: 8, justifyContent: 'center', alignItems: 'center', backgroundColor: '#F9D453' },
  resultCheckInText: { color: '#241D12', fontSize: 10, fontWeight: '700' },
  resultCopy: { flex: 1, minWidth: 0, gap: 3 },
  resultTitle: { fontSize: 14, fontWeight: '600' },
  resultDetail: { fontSize: 12 },
});
