import { useConfirmation } from './ThemedConfirmation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ActivityIndicator, Alert, Animated, Easing, LayoutAnimation, Platform, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import ThemedSwitch from './ThemedSwitch';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { supabase } from '../lib/supabase';
import Icon from './Icon';
import { useAppTheme, type StitchPalette } from '../theme/ThemeContext';
import { MESSAGE_CHANNEL_KEY, type MessageChannel } from '../lib/notificationActions';
import { PUSH_OPT_OUT_KEY, registerThisDeviceForPush } from '../lib/pushRegistration';

const TOKEN_KEY = 'qureocity.mobile-push-token';
type EventPreference = { event_type: string; enabled: boolean };
type SettingsResponse = { role: string; device_registered: boolean; events: EventPreference[] };
type Rule = { event_type: string; enabled: boolean; employee_scope: 'none' | 'on_duty' | 'all'; show_child_name: boolean; params: Record<string, unknown> };
const EVENT_LABELS: Record<string, string> = {
  child_checkin: 'Child checked in', child_checkout: 'Child checked out',
  session_ending: "Child's time nearly up", session_overdue: 'Child session overdue',
  staff_punch_in: 'Staff punched in', staff_punch_out: 'Staff punched out',
  new_registration: 'New registration request', party_registration: 'New party request',
  employee_leave: 'Staff leave request',
};
const EVENT_CHIP_LABELS: Record<string, string> = {
  child_checkin: 'Child check-in', child_checkout: 'Child check-out',
  session_ending: 'Ending soon', session_overdue: 'Overdue',
  staff_punch_in: 'Shift start', staff_punch_out: 'Shift end',
  new_registration: 'New member', party_registration: 'Party request', employee_leave: 'Leave request',
};
const EVENT_CHIP_HELP: Record<string, string> = {
  child_checkin: 'Alert when a child arrives', child_checkout: 'Alert when a child leaves',
  session_ending: 'Alert before a visit ends', session_overdue: 'Alert when visit time expires',
  staff_punch_in: 'Alert when staff start a shift', staff_punch_out: 'Alert when staff end a shift',
  new_registration: 'New membership request', party_registration: 'New party request', employee_leave: 'Staff leave request',
};
const RECIPIENT_OPTIONS = [
  { scope: 'none', label: 'Admins only', detail: 'Send to admin accounts' },
  { scope: 'on_duty', label: 'On-duty staff', detail: 'Admins and staff currently on shift' },
  { scope: 'all', label: 'All staff', detail: 'Admins and every staff account' },
] as const;

function DropdownReveal({ children, style }: { children: ReactNode; style: StyleProp<ViewStyle> }) {
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const animation = Animated.timing(progress, { toValue: 1, duration: 200, easing: Easing.out(Easing.cubic), useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [progress]);
  return <Animated.View style={[style, { opacity: progress, transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [-6, 0] }) }] }]}>{children}</Animated.View>;
}

export default function MobileNotifications({ fontsLoaded = false, embedded = false }: { fontsLoaded?: boolean; embedded?: boolean } = {}) {
  const { palette } = useAppTheme();
  const styles = useMemo(() => makeStyles(palette, fontsLoaded), [palette, fontsLoaded]);
  const { confirm } = useConfirmation();
  const [settings, setSettings] = useState<SettingsResponse | null>(null);
  const [rules, setRules] = useState<Rule[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [messageChannel, setMessageChannel] = useState<MessageChannel>('whatsapp');
  const [openRuleEvent, setOpenRuleEvent] = useState<string | null>(null);
  // null = migration 0147 not applied yet, so the switch stays hidden.
  const [partyStaffReminders, setPartyStaffReminders] = useState<boolean | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    const token = await SecureStore.getItemAsync(TOKEN_KEY).catch(() => null);
    const { data, error: loadError } = await supabase.rpc('mobile_push_my_settings', { p_token: token });
    if (loadError) setError(loadError.message);
    else {
      const next = data as SettingsResponse;
      setSettings(next);
      const savedChannel = await SecureStore.getItemAsync(MESSAGE_CHANNEL_KEY).catch(() => null);
      setMessageChannel(savedChannel === 'sms' ? 'sms' : 'whatsapp');
      if (next.role === 'admin') {
        const { data: overview, error: overviewError } = await supabase.rpc('admin_notification_overview');
        if (overviewError) setError(overviewError.message);
        else setRules(((overview as { rules?: Rule[] } | null)?.rules ?? []).filter(rule => !['session_ending','session_overdue'].includes(rule.event_type)));
        const { data: venue, error: venueError } = await supabase.from('app_settings').select('party_staff_reminders_enabled').eq('id', true).maybeSingle();
        setPartyStaffReminders(venueError || !venue ? null : Boolean((venue as { party_staff_reminders_enabled?: boolean }).party_staff_reminders_enabled));
      }
    }
    setLoading(false);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const registerDevice = async () => {
    setBusy(true); setError('');
    try {
      await registerThisDeviceForPush();
      await load();
      Alert.alert('Notifications enabled', 'This phone is registered. Turn on the event switches you want to receive.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not enable notifications.');
    } finally { setBusy(false); }
  };

  const unregisterDevice = () => confirm('Turn off this device?', 'This phone will stop receiving QureoCity push notifications.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Turn off', style: 'destructive', onPress: () => { void (async () => {
      setBusy(true); setError('');
      try {
        const token = await SecureStore.getItemAsync(TOKEN_KEY);
        if (token) {
          const { error: removeError } = await supabase.rpc('mobile_push_unregister_device', { p_token: token });
          if (removeError) throw removeError;
          await SecureStore.deleteItemAsync(TOKEN_KEY);
        }
        await SecureStore.setItemAsync(PUSH_OPT_OUT_KEY, '1').catch(() => undefined);
        await load();
      } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not turn off notifications.'); }
      finally { setBusy(false); }
    })(); } },
  ]);

  const setPreference = async (event: string, enabled: boolean) => {
    setSettings(current => current ? { ...current, events: current.events.map(item => item.event_type === event ? { ...item, enabled } : item) } : current);
    const { error: saveError } = await supabase.rpc('push_set_preference', { p_event: event, p_enabled: enabled });
    if (saveError) { setError(saveError.message); await load(); }
  };

  const setMessageChannelPreference = async (channel: MessageChannel) => {
    setMessageChannel(channel);
    try { await SecureStore.setItemAsync(MESSAGE_CHANNEL_KEY, channel); }
    catch { setError('Could not save the notification message app preference.'); }
  };

  const saveRule = async (rule: Rule, patch: Partial<Rule>) => {
    const next = { ...rule, ...patch };
    setRules(current => current.map(item => item.event_type === rule.event_type ? next : item));
    const { error: saveError } = await supabase.rpc('admin_save_notification_rule', {
      p_event: rule.event_type, p_enabled: next.enabled, p_employee_scope: next.employee_scope,
      p_show_child_name: next.show_child_name, p_params: next.params ?? {},
    });
    if (saveError) { setError(saveError.message); await load(); }
  };

  const sendTest = async () => {
    setBusy(true); setError('');
    try {
      const token = await SecureStore.getItemAsync(TOKEN_KEY);
      if (!token) throw new Error('Enable notifications on this phone first.');
      const { data, error: testError } = await supabase.functions.invoke('mobile-notification-test', { body: { token } });
      if (testError) {
        const context = (testError as { context?: Response }).context;
        const responseBody = context ? await context.clone().text().catch(() => '') : '';
        let serverMessage = '';
        if (responseBody) {
          try {
            const body = JSON.parse(responseBody) as { error?: string; message?: string };
            serverMessage = body.error ?? body.message ?? '';
          } catch {
            serverMessage = responseBody.trim().slice(0, 240);
          }
        }
        const status = context ? `HTTP ${context.status}` : '';
        throw new Error([serverMessage || testError.message, status].filter(Boolean).join(' · '));
      }
      if (data?.error) throw new Error(data.error);
      Alert.alert('Test sent', 'A push notification was sent to this phone. Delivery may take a few seconds.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not send a test notification.'); }
    finally { setBusy(false); }
  };

  const notificationEvents = settings?.events ?? [];

  return <View style={embedded ? undefined : styles.card}>
    <View style={styles.header}><View style={{ flex: 1 }}><Text style={styles.title}>Mobile notifications</Text><Text style={styles.copy}>Choose which team events can alert you on this phone.</Text></View><Pressable onPress={() => void load()}><Text style={styles.refresh}>Refresh</Text></Pressable></View>
    {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    {loading ? <ActivityIndicator color={palette.primary} /> : <>
    <View style={styles.deviceRow}><View style={{ flex: 1 }}><Text style={styles.deviceTitle}>{settings?.device_registered ? 'This phone is connected' : 'This phone is not connected'}</Text><Text style={styles.copy}>{settings?.device_registered ? 'Turn on the event switches you want below.' : 'Enable this phone, then choose event switches below. Staff delivery also depends on admin rules.'}</Text></View><Pressable disabled={busy} onPress={settings?.device_registered ? unregisterDevice : () => void registerDevice()} style={[styles.button, busy && styles.disabled]}><Text style={styles.buttonText}>{busy ? 'Please wait…' : settings?.device_registered ? 'Turn off' : 'Enable'}</Text></Pressable></View>
      <View style={styles.eventList}>
        <Text style={styles.listHeading}>Alert me on this phone</Text>
        {notificationEvents.map((event, index) => {
          const eventLabel = EVENT_LABELS[event.event_type] ?? event.event_type.replaceAll('_', ' ');
          return <View key={event.event_type} style={[styles.listRow, index > 0 && styles.listDivider]}>
            <View style={styles.listCopy}>
              <Text style={styles.listTitle}>{EVENT_CHIP_LABELS[event.event_type] ?? eventLabel}</Text>
              <Text style={styles.listHelp}>{EVENT_CHIP_HELP[event.event_type] ?? `Alert for ${eventLabel.toLocaleLowerCase()}`}</Text>
            </View>
            <ThemedSwitch value={event.enabled} onValueChange={value => void setPreference(event.event_type, value)}
              accessibilityLabel={`Notify me: ${eventLabel}`} />
          </View>;
        })}
      </View>
      {settings?.role === 'admin' ? <View style={styles.messagePreference}><Text style={styles.eventTitle}>Checkout message button opens</Text><View style={styles.scopeRow}>{([['whatsapp', 'WhatsApp'], ['sms', 'SMS']] as const).map(([channel, label]) => <Pressable key={channel} accessibilityRole="radio" accessibilityState={{ selected: messageChannel === channel }} onPress={() => void setMessageChannelPreference(channel)} style={[styles.scopeOption, messageChannel === channel && styles.scopeOptionOn]}><Text style={[styles.scopeText, messageChannel === channel && styles.scopeTextOn]}>{label}</Text></Pressable>)}</View><Text style={styles.copy}>Tap Message on a checkout alert to open the selected app with the draft ready.</Text></View> : null}
      {settings?.device_registered ? <Pressable disabled={busy} onPress={() => void sendTest()} style={[styles.testButton, busy && styles.disabled]}><Text style={styles.testText}>{busy ? 'Sending…' : 'Send test notification'}</Text></Pressable> : null}
      {settings?.role === 'admin' ? <View style={styles.adminRules}>
        <Text style={styles.adminTitle}>Venue-wide event rules</Text>
        <Text style={styles.copy}>Turn an event on for the whole venue and choose who it goes to. Admins always get enabled events.</Text>
        {rules.map(rule => {
          const eventLabel = EVENT_LABELS[rule.event_type] ?? rule.event_type.replaceAll('_', ' ');
          const isOpen = openRuleEvent === rule.event_type;
          const supportsRecipients = rule.event_type !== 'employee_leave';
          const selectedRecipient = RECIPIENT_OPTIONS.find(option => option.scope === rule.employee_scope);
          const namesApply = ['child_checkin', 'child_checkout', 'session_ending', 'session_overdue', 'new_registration', 'party_registration'].includes(rule.event_type);
          return <View key={rule.event_type} style={[styles.ruleRow, rules[0]?.event_type !== rule.event_type && styles.listDivider]}>
            <View style={styles.listRow}>
              <View style={styles.listCopy}>
                <Text style={styles.listTitle}>{eventLabel}</Text>
                {supportsRecipients ? <Pressable accessibilityRole="button" hitSlop={6}
                  accessibilityLabel={`Recipients: ${selectedRecipient?.label ?? 'Admins only'}`}
                  accessibilityState={{ expanded: isOpen, disabled: !rule.enabled }} disabled={!rule.enabled}
                  onPress={() => {
                    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                    setOpenRuleEvent(current => current === rule.event_type ? null : rule.event_type);
                  }} style={[styles.recipientTrigger, !rule.enabled && styles.disabled]}>
                  <Text style={styles.listHelp}>Sends to </Text>
                  <Text style={styles.recipientValue}>{selectedRecipient?.label ?? 'Admins only'}</Text>
                  <View style={{ transform: [{ rotate: isOpen ? '-90deg' : '90deg' }], marginLeft: 3 }}>
                    <Icon name="chevronRight" size={11} color={palette.primary} />
                  </View>
                </Pressable> : <Text style={styles.listHelp}>Sends to admins only</Text>}
              </View>
              <ThemedSwitch value={rule.enabled} onValueChange={value => void saveRule(rule, { enabled: value })}
                accessibilityLabel={`Enable venue event: ${eventLabel}`} />
            </View>
            {supportsRecipients && isOpen && rule.enabled ? <DropdownReveal style={styles.recipientOptions}>
              {RECIPIENT_OPTIONS.map((option, index) => {
                const selected = option.scope === rule.employee_scope;
                return <Pressable key={option.scope} accessibilityRole="radio" accessibilityState={{ selected }}
                  onPress={() => {
                    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                    setOpenRuleEvent(null);
                    void saveRule(rule, { employee_scope: option.scope });
                  }} style={[styles.recipientOption, index === RECIPIENT_OPTIONS.length - 1 && styles.recipientOptionLast]}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={[styles.recipientOptionTitle, selected && styles.scopeTextOn]}>{option.label}</Text>
                    <Text style={styles.recipientOptionDetail}>{option.detail}</Text>
                  </View>
                  {selected ? <Icon name="check" size={16} color={palette.primary} /> : null}
                </Pressable>;
              })}
            </DropdownReveal> : null}
            {namesApply ? <View style={[styles.subRow, !rule.enabled && styles.disabled]}>
              <Text style={styles.listHelp}>Show the child's name</Text>
              <ThemedSwitch size="small" disabled={!rule.enabled} value={rule.show_child_name}
                onValueChange={value => void saveRule(rule, { show_child_name: value })}
                accessibilityLabel={`Show child's name: ${eventLabel}`} />
            </View> : null}
          </View>;
        })}
        {partyStaffReminders !== null ? <View style={[styles.ruleRow, rules.length > 0 && styles.listDivider]}>
          <View style={styles.listRow}>
            <View style={styles.listCopy}>
              <Text style={styles.listTitle}>Party reminders for staff</Text>
              <Text style={styles.listHelp}>2 days before and on the day, to active staff. Paused staff never get them.</Text>
            </View>
            <ThemedSwitch value={partyStaffReminders} accessibilityLabel="Party reminders for staff"
              onValueChange={value => {
                setPartyStaffReminders(value);
                void (async () => {
                  const { error: saveError } = await supabase.from('app_settings').update({ party_staff_reminders_enabled: value }).eq('id', true);
                  if (saveError) { setPartyStaffReminders(!value); setError(saveError.message); }
                })();
              }} />
          </View>
        </View> : null}
      </View> : null}
    </>}
  </View>;
}

const makeStyles = (palette: StitchPalette, fontsLoaded: boolean) => StyleSheet.create({
  card: { backgroundColor: palette.surface, borderColor: palette.outline, borderWidth: 1, borderRadius: 17, padding: 15, marginBottom: 10 },
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 }, title: { ...(fontsLoaded ? { fontFamily: 'LexendBold' } : {}), color: palette.text, fontSize: 15, fontWeight: fontsLoaded ? 'normal' : '800' },
  copy: { ...(fontsLoaded ? { fontFamily: 'InstrumentMedium' } : {}), color: palette.textMuted, fontSize: 12, lineHeight: 17, marginTop: 4 }, refresh: { ...(fontsLoaded ? { fontFamily: 'InstrumentMedium' } : {}), color: palette.primary, fontSize: 12, fontWeight: fontsLoaded ? 'normal' : '700' },
  error: { ...(fontsLoaded ? { fontFamily: 'InstrumentMedium' } : {}), color: palette.crimson, backgroundColor: palette.crimsonBg, borderRadius: 9, padding: 9, fontSize: 11, marginTop: 10 },
  deviceRow: { flexDirection: 'row', alignItems: 'center', gap: 10, borderTopWidth: 1, borderColor: palette.outline, paddingTop: 12, marginTop: 12 },
  deviceTitle: { ...(fontsLoaded ? { fontFamily: 'LexendBold' } : {}), color: palette.text, fontSize: 13, fontWeight: fontsLoaded ? 'normal' : '800' }, button: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 10, backgroundColor: palette.primary },
  buttonText: { ...(fontsLoaded ? { fontFamily: 'InstrumentMedium' } : {}), color: palette.onPrimary, fontSize: 12, fontWeight: fontsLoaded ? 'normal' : '700' }, disabled: { opacity: 0.5 },
  eventList: { marginTop: 14 },
  listHeading: { ...(fontsLoaded ? { fontFamily: 'LexendBold' } : {}), color: palette.text, fontSize: 12, fontWeight: fontsLoaded ? 'normal' : '800', marginBottom: 2 },
  listRow: { minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 10 },
  listDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.outline },
  listCopy: { flex: 1, minWidth: 0 },
  listTitle: { ...(fontsLoaded ? { fontFamily: 'InstrumentMedium' } : {}), color: palette.text, fontSize: 14, fontWeight: fontsLoaded ? 'normal' : '600' },
  listHelp: { ...(fontsLoaded ? { fontFamily: 'InstrumentMedium' } : {}), color: palette.textMuted, fontSize: 12, lineHeight: 17, marginTop: 2 },
  ruleRow: { paddingBottom: 2 },
  recipientTrigger: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start' },
  recipientValue: { ...(fontsLoaded ? { fontFamily: 'InstrumentMedium' } : {}), color: palette.primary, fontSize: 12, lineHeight: 17, marginTop: 2, fontWeight: fontsLoaded ? 'normal' : '700' },
  subRow: { minHeight: 40, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingBottom: 8 },
  eventChipRow: { flexDirection: 'row', gap: 8 },
  eventChip: { flex: 1, minHeight: 76, borderWidth: 1, borderColor: palette.outline, borderRadius: 13, backgroundColor: palette.surfaceLow, paddingHorizontal: 9, paddingVertical: 7, justifyContent: 'space-between' },
  eventChipPlaceholder: { flex: 1, minHeight: 76 },
  eventChipHeading: { minHeight: 32, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 2 },
  eventChipTitle: { ...(fontsLoaded ? { fontFamily: 'LexendBold' } : {}), flex: 1, color: palette.text, fontSize: 10, fontWeight: fontsLoaded ? 'normal' : '800' },
  eventChipHelp: { ...(fontsLoaded ? { fontFamily: 'InstrumentMedium' } : {}), color: palette.textMuted, fontSize: 9, lineHeight: 11, minHeight: 22 },
  eventTitle: { ...(fontsLoaded ? { fontFamily: 'InstrumentMedium' } : {}), flex: 1, color: palette.text, fontSize: 13, fontWeight: fontsLoaded ? 'normal' : '600' }, testButton: { alignSelf: 'flex-start', marginTop: 12, paddingVertical: 9, paddingHorizontal: 12, borderRadius: 10, backgroundColor: palette.purpleBg },
  testText: { ...(fontsLoaded ? { fontFamily: 'InstrumentMedium' } : {}), color: palette.primary, fontSize: 12, fontWeight: fontsLoaded ? 'normal' : '700' },
  adminRules: { marginTop: 18, borderTopWidth: 1, borderColor: palette.outline, paddingTop: 13 }, adminTitle: { ...(fontsLoaded ? { fontFamily: 'LexendBold' } : {}), color: palette.text, fontSize: 12, fontWeight: fontsLoaded ? 'normal' : '800' },
  messagePreference: { marginTop: 13, borderTopWidth: 1, borderColor: palette.outline, paddingTop: 11 },
  ruleCard: { borderTopWidth: 1, borderColor: palette.outline, paddingTop: 8, marginTop: 9 }, ruleHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  scopeRow: { flexDirection: 'row', gap: 5, paddingVertical: 7 }, scopeOption: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 30, borderRadius: 8, borderWidth: 1, borderColor: palette.outline, paddingHorizontal: 3 },
  scopeOptionOn: { borderColor: palette.primary, backgroundColor: palette.purpleBg }, scopeText: { ...(fontsLoaded ? { fontFamily: 'InstrumentMedium' } : {}), color: palette.textMuted, fontSize: 11, fontWeight: fontsLoaded ? 'normal' : '700' }, scopeTextOn: { color: palette.primary },
  ruleMatrixRow: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 6 },
  ruleMatrixCategory: { ...(fontsLoaded ? { fontFamily: 'InstrumentMedium' } : {}), flex: 1, minWidth: 0, color: palette.text, fontSize: 10, lineHeight: 13, fontWeight: fontsLoaded ? 'normal' : '700' },
  ruleMatrixDropdown: { flex: 1.2, minWidth: 0, minHeight: 39, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 2, paddingHorizontal: 7, borderRadius: 9, borderWidth: 1, borderColor: palette.outline, backgroundColor: palette.surfaceLow },
  ruleMatrixFixedRecipient: { flex: 1.2, minWidth: 0, minHeight: 39, justifyContent: 'center', paddingHorizontal: 7, borderRadius: 9, borderWidth: 1, borderColor: palette.outline, backgroundColor: palette.surfaceLow },
  ruleMatrixRecipient: { ...(fontsLoaded ? { fontFamily: 'InstrumentMedium' } : {}), flex: 1, minWidth: 0, color: palette.text, fontSize: 9, fontWeight: fontsLoaded ? 'normal' : '800' },
  recipientOptions: { marginTop: 5, paddingHorizontal: 9, borderRadius: 11, borderWidth: 1, borderColor: palette.outline, backgroundColor: palette.surface },
  recipientOption: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: palette.outline, paddingVertical: 6 },
  recipientOptionLast: { borderBottomWidth: 0 },
  recipientOptionTitle: { ...(fontsLoaded ? { fontFamily: 'InstrumentMedium' } : {}), color: palette.text, fontSize: 11, fontWeight: fontsLoaded ? 'normal' : '800' },
  recipientOptionDetail: { ...(fontsLoaded ? { fontFamily: 'InstrumentMedium' } : {}), color: palette.textMuted, fontSize: 9, lineHeight: 12, marginTop: 2 },
});
