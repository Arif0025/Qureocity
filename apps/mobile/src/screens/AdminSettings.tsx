import { useConfirmation } from '../components/ThemedConfirmation';
import { FunctionsHttpError } from '@supabase/supabase-js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ActivityIndicator, Alert, Animated, Easing, LayoutAnimation, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, UIManager, View } from 'react-native';
import { supabase } from '../lib/supabase';
import { useFonts } from 'expo-font';
import Icon, { type IconName } from '../components/Icon';
import { useAppTheme, type StitchPalette } from '../theme/ThemeContext';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import MobileNotifications from '../components/MobileNotifications';
import MessageTemplateSettings from '../components/MessageTemplateSettings';
import AdminTermsSettings from '../components/AdminTermsSettings';
import { Collapsible, TurningChevron } from '../components/Motion';

type KioskSession = { id: string; name: string; created_at: string; last_seen_at: string };
type SectionKey = 'frontDesk' | 'notifications' | 'terms' | 'account' | 'export';

async function kioskErrorMessage(error: Error, fallback: string) {
  if (!(error instanceof FunctionsHttpError)) return fallback;
  if (error.context.status === 404) return 'Kiosk management is unavailable on the server.';
  const body = await error.context.json().catch(() => null);
  if (typeof body?.error === 'string') return body.error;
  if (error.context.status === 401) return 'Sign in again to manage kiosk access.';
  if (error.context.status === 403) return 'Only admins can manage kiosk access.';
  return fallback;
}

const exportGroups = [
  { id: 'customers', label: 'Customers & children' },
  { id: 'memberships', label: 'Memberships & plans' },
  { id: 'checkins', label: 'Check-ins' },
  { id: 'registrations', label: 'Registration & parties' },
  { id: 'staff', label: 'Staff & attendance' },
  { id: 'settings', label: 'Settings & notification records' },
] as const;

function Disclosure({
  title,
  icon,
  styles,
  palette,
  fontsLoaded,
  description,
  opened,
  onPress,
  children,
}: {
  title: string;
  icon: IconName;
  styles: ReturnType<typeof makeStyles>;
  palette: StitchPalette;
  fontsLoaded: boolean;
  description: string;
  opened: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <View style={styles.disclosure}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: opened }}
        onPress={onPress}
        style={styles.disclosureHeader}
      >
        <View style={styles.sectionIcon}><Icon name={icon} size={18} color={palette.primary} /></View>
        <View style={styles.disclosureCopy}>
          <Text style={[styles.cardTitle, fontsLoaded && styles.lexend]}>{title}</Text>
          <Text style={[styles.disclosureDescription, fontsLoaded && styles.instrument]}>{description}</Text>
        </View>
        <TurningChevron open={opened} closedDeg={90} openDeg={-90}>
          <Icon name="chevronRight" size={16} color={palette.textMuted} />
        </TurningChevron>
      </Pressable>
      <Collapsible open={opened} duration={280}>
        <View style={styles.disclosureBody}>{children}</View>
      </Collapsible>
    </View>
  );
}

export default function AdminSettings({ onBack, onSignOut }: { onBack: () => void; onSignOut: () => Promise<void> }) {
  const { confirm } = useConfirmation();
  const { mode: themeMode, palette, setTheme } = useAppTheme();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const [fontsLoaded] = useFonts({ LexendBold: require("../../assets/Lexend-Bold.ttf"), InstrumentMedium: require("../../assets/InstrumentSans-Medium.ttf") });
  const body = fontsLoaded && styles.instrument;
  const disclosureTheme = { styles, palette, fontsLoaded };
  const [mode, setMode] = useState<'static' | 'dynamic'>('static');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [kioskPassword, setKioskPassword] = useState('');
  const [kioskSessions, setKioskSessions] = useState<KioskSession[]>([]);
  const [kioskLoading, setKioskLoading] = useState(false);
  const [kioskSaving, setKioskSaving] = useState(false);
  const [kioskError, setKioskError] = useState('');
  const [selectedExportGroups, setSelectedExportGroups] = useState<string[]>(['customers', 'memberships', 'checkins', 'registrations', 'staff', 'settings']);
  const [exporting, setExporting] = useState(false);
  const [sections, setSections] = useState<Record<SectionKey, boolean>>({ frontDesk: false, notifications: false, terms: false, account: false, export: false });
  const entryProgress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (Platform.OS === 'android') UIManager.setLayoutAnimationEnabledExperimental?.(true);
    const animation = Animated.timing(entryProgress, { toValue: 1, duration: 300, easing: Easing.out(Easing.cubic), useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [entryProgress]);

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error: loadError } = await supabase.from('app_settings').select('qr_mode').eq('id', true).single();
    if (loadError) setError(loadError.message);
    else if (data?.qr_mode === 'static' || data?.qr_mode === 'dynamic') setMode(data.qr_mode);
    setLoading(false);
  }, []);

  const loadKioskSessions = useCallback(async () => {
    setKioskLoading(true);
    setKioskError('');
    const { data, error: loadError } = await supabase.functions.invoke('admin-manage-kiosk', { body: { action: 'list_sessions' } });
    if (loadError) setKioskError(await kioskErrorMessage(loadError, 'Could not load kiosk sessions. Tap Refresh to try again.'));
    else if (data?.error) setKioskError(data.error);
    else setKioskSessions((data?.sessions ?? []) as KioskSession[]);
    setKioskLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const toggleSection = (section: SectionKey) => {
    const opening = !sections[section];
    setSections((current) => ({ ...current, [section]: !current[section] }));
    if (section === 'frontDesk' && opening) void loadKioskSessions();
  };

  const setQrMode = async (next: 'static' | 'dynamic') => {
    if (next === mode) return;
    setSaving(true); setError('');
    const { error: saveError } = await supabase.from('app_settings').update({ qr_mode: next }).eq('id', true);
    setSaving(false);
    if (saveError) setError(saveError.message); else setMode(next);
  };

  const updatePassword = async () => {
    setError('');
    if (newPassword.length < 8) { setError('Use at least 8 characters.'); return; }
    if (newPassword !== confirmPassword) { setError('Passwords do not match.'); return; }
    setSaving(true);
    const { error: passwordError } = await supabase.auth.updateUser({ password: newPassword });
    setSaving(false);
    if (passwordError) setError(passwordError.message);
    else { setNewPassword(''); setConfirmPassword(''); Alert.alert('Password updated', 'Your sign-in password has been changed.'); }
  };

  const updateKioskPassword = () => {
    if (kioskPassword.length < 8 || kioskPassword.length > 128) { setError('Use a kiosk password from 8 to 128 characters.'); return; }
    confirm('Change kiosk password?', 'All active desk browsers will be signed out and must sign in with the new password.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Change password', style: 'destructive', onPress: () => {
        void (async () => {
          setKioskSaving(true); setKioskError('');
          const { data, error: saveError } = await supabase.functions.invoke('admin-manage-kiosk', { body: { action: 'set_password', password: kioskPassword } });
          if (saveError) setKioskError(await kioskErrorMessage(saveError, 'Could not update the kiosk password.'));
          else if (data?.error) setKioskError(data.error);
          else { setKioskPassword(''); setKioskSessions([]); Alert.alert('Kiosk password changed', 'Active kiosk sessions were revoked.'); }
          setKioskSaving(false);
        })();
      } },
    ]);
  };

  const revokeKioskSession = (session: KioskSession) => confirm('Remove kiosk access?', `${session.name} will be signed out of the desk.`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Remove', style: 'destructive', onPress: () => {
      void (async () => {
        const { data, error: revokeError } = await supabase.functions.invoke('admin-manage-kiosk', { body: { action: 'revoke_session', sessionId: session.id } });
        if (revokeError) setKioskError(await kioskErrorMessage(revokeError, 'Could not revoke this kiosk session.'));
        else if (data?.error) setKioskError(data.error);
        else await loadKioskSessions();
      })();
    } },
  ]);

  const exportData = async () => {
    if (!selectedExportGroups.length) { setError('Select at least one export group.'); return; }
    setExporting(true); setError('');
    try {
      const { data, error: exportError } = await supabase.functions.invoke('admin-export-data', { body: { groups: selectedExportGroups } });
      if (exportError) throw exportError;
      if (data?.error) throw new Error(data.error);
      const file = new File(Paths.cache, `qureocity-export-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
      await file.write(JSON.stringify(data, null, 2));
      if (!(await Sharing.isAvailableAsync())) throw new Error('File sharing is not available on this device.');
      await Sharing.shareAsync(file.uri, { mimeType: 'application/json', dialogTitle: 'Share QureoCity data export' });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not create the data export.');
    } finally { setExporting(false); }
  };

  return (
    <Animated.View style={[styles.root, { opacity: entryProgress, transform: [{ translateY: entryProgress.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) }] }]}>
      <View style={styles.pageHeader}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={onBack} style={styles.homeButton}>
          <Icon name="chevronLeft" size={22} color={palette.text} />
        </Pressable>
        <Text accessibilityRole="header" style={[styles.pageTitle, fontsLoaded && styles.lexend]}>Settings</Text>
      </View>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        {error ? <View accessibilityRole="alert" style={styles.error}><Text style={[styles.errorText, body]}>{error}</Text></View> : null}

        <Disclosure {...disclosureTheme}
          icon="qr" title="Front desk & kiosk"
          description="QR display, kiosk access, and registered desk devices."
          opened={sections.frontDesk}
          onPress={() => toggleSection('frontDesk')}
        >
          <View style={styles.settingBlock}>
            <Text style={[styles.sectionTitle, body]}>Front-desk QR</Text>
            <Text style={[styles.description, body]}>Dynamic QR codes rotate frequently and are safer against copied screenshots. Static mode keeps one fixed code.</Text>
            {loading ? <ActivityIndicator color={palette.primary} /> : (
              <View style={styles.row}>{(['static', 'dynamic'] as const).map((value) => (
                <Pressable key={value} disabled={saving} onPress={() => void setQrMode(value)} style={[styles.option, mode === value && styles.optionOn]}>
                  <Text style={[styles.optionText, mode === value && styles.optionTextOn]}>{value === 'static' ? 'Static' : 'Dynamic'}</Text>
                  <Text style={[styles.optionSub, body]}>{value === 'static' ? 'Fixed code' : 'Rotating code'}</Text>
                </Pressable>
              ))}</View>
            )}
            {saving ? <Text style={[styles.hint, body]}>Saving…</Text> : null}
          </View>

          <View style={styles.settingBlock}>
            <View style={styles.cardHeader}>
              <View style={styles.disclosureCopy}><Text style={[styles.sectionTitle, body]}>Kiosk access</Text><Text style={[styles.description, body]}>Set the password for /desk and revoke individual registered desk browsers.</Text></View>
              <Pressable accessibilityRole="button" disabled={kioskLoading} onPress={() => void loadKioskSessions()}><Text style={[styles.actionLink, body]}>Refresh</Text></Pressable>
            </View>
            <TextInput style={[styles.input, body]} value={kioskPassword} onChangeText={setKioskPassword} secureTextEntry keyboardAppearance={themeMode} autoCapitalize="none" placeholder="New kiosk password · 8+ characters" placeholderTextColor={palette.textMuted} />
            <Pressable disabled={kioskSaving || kioskPassword.length < 8} onPress={updateKioskPassword} style={[styles.primary, (kioskSaving || kioskPassword.length < 8) && styles.disabled]}>
              <Text style={[styles.primaryText, body]}>{kioskSaving ? 'Updating…' : 'Set password and sign out kiosks'}</Text>
            </Pressable>
            <Text style={[styles.hint, body]}>Password updates revoke all active kiosk sessions.</Text>
            <View style={styles.kioskListHeader}><Text style={[styles.sectionTitle, body]}>Active kiosk sessions</Text>{kioskLoading ? <ActivityIndicator color={palette.primary} size="small" /> : null}</View>
            {kioskError ? <Text accessibilityRole="alert" style={[styles.errorText, body]}>{kioskError}</Text> : null}
            {!kioskLoading && !kioskError && !kioskSessions.length ? <Text style={[styles.description, body]}>No active kiosk sessions.</Text> : null}
            {kioskSessions.map((session) => (
              <View key={session.id} style={styles.kioskRow}>
                <View style={styles.disclosureCopy}><Text style={[styles.sessionName, body]}>{session.name}</Text><Text style={[styles.hint, body]}>Last active · {new Date(session.last_seen_at).toLocaleString('en-IN')}</Text></View>
                <Pressable accessibilityRole="button" onPress={() => revokeKioskSession(session)} style={styles.revokeButton}><Text style={[styles.revokeText, body]}>Remove</Text></Pressable>
              </View>
            ))}
          </View>
        </Disclosure>

        <Disclosure {...disclosureTheme}
          icon="bell" title="Notifications"
          description="Device setup and the venue’s notification rules."
          opened={sections.notifications}
          onPress={() => toggleSection('notifications')}
        >
          <MobileNotifications fontsLoaded={fontsLoaded} embedded />
          <MessageTemplateSettings fontsLoaded={fontsLoaded} />
        </Disclosure>

        <Disclosure {...disclosureTheme}
          icon="document" title="Terms & conditions"
          description="Edit the staff terms and see who has accepted them."
          opened={sections.terms}
          onPress={() => toggleSection('terms')}
        >
          <AdminTermsSettings fontsLoaded={fontsLoaded} />
        </Disclosure>

        <Disclosure {...disclosureTheme}
          icon="requests" title="Export data"
          description="Choose the records to include in a JSON export."
          opened={sections.export}
          onPress={() => toggleSection('export')}
        >
          <View style={styles.exportOptions}>{exportGroups.map((group) => {
            const checked = selectedExportGroups.includes(group.id);
            return (
              <Pressable key={group.id} accessibilityRole="checkbox" accessibilityState={{ checked }} onPress={() => setSelectedExportGroups((current) => checked ? current.filter((id) => id !== group.id) : [...current, group.id])} style={styles.exportRow}>
                <View style={[styles.checkbox, checked && styles.checkboxOn]}>{checked ? <Text style={styles.checkboxMark}>✓</Text> : null}</View>
                <Text style={[styles.optionText, checked && styles.optionTextOn]}>{group.label}</Text>
              </Pressable>
            );
          })}</View>
          <Pressable disabled={exporting || !selectedExportGroups.length} onPress={() => void exportData()} style={[styles.primary, (exporting || !selectedExportGroups.length) && styles.disabled]}>
            <Text style={[styles.primaryText, body]}>{exporting ? 'Preparing export…' : 'Create and share JSON export'}</Text>
          </Pressable>
        </Disclosure>

        <Disclosure {...disclosureTheme}
          icon="settings" title="Password & account"
          description="Change your password, appearance, or log out."
          opened={sections.account}
          onPress={() => toggleSection('account')}
        >
          <View style={styles.settingBlock}>
            <Text style={[styles.sectionTitle, body]}>Change password</Text>
            <Text style={[styles.description, body]}>Use a unique password with at least 8 characters.</Text>
            <TextInput style={[styles.input, body]} value={newPassword} onChangeText={setNewPassword} secureTextEntry keyboardAppearance={themeMode} autoCapitalize="none" placeholder="New password" placeholderTextColor={palette.textMuted} />
            <TextInput style={[styles.input, body]} value={confirmPassword} onChangeText={setConfirmPassword} secureTextEntry keyboardAppearance={themeMode} autoCapitalize="none" placeholder="Confirm password" placeholderTextColor={palette.textMuted} />
            <Pressable disabled={saving} onPress={() => void updatePassword()} style={[styles.primary, saving && styles.disabled]}><Text style={[styles.primaryText, body]}>{saving ? 'Updating…' : 'Update password'}</Text></Pressable>
          </View>
          <View style={styles.settingBlock}>
            <Text style={[styles.sectionTitle, body]}>Appearance</Text>
            <View style={styles.appearanceOptions}>
              {(['dark', 'light'] as const).map(option => (
                <Pressable key={option} accessibilityRole="button" accessibilityState={{ selected: themeMode === option }}
                  onPress={() => setTheme(option)} style={[styles.exportOption, styles.appearanceOption, themeMode === option && styles.exportOptionOn]}>
                  <Text style={[styles.optionText, themeMode === option && styles.optionTextOn]}>{option === 'dark' ? 'Dark' : 'Light'}</Text>
                </Pressable>
              ))}
            </View>
          </View>
          <Pressable accessibilityRole="button" onPress={() => confirm('Log out?', 'You will need your credentials to log in again.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Log out', style: 'destructive', onPress: () => void onSignOut() }])} style={styles.signOut}>
            <Text style={[styles.signOutText, body]}>Log out</Text>
          </Pressable>
        </Disclosure>
      </ScrollView>
    </Animated.View>
  );
}

const makeStyles = (palette: StitchPalette) => StyleSheet.create({
  lexend: { fontFamily: 'LexendBold', fontWeight: 'normal' },
  instrument: { fontFamily: 'InstrumentMedium', fontWeight: 'normal' },
  root: { flex: 1, backgroundColor: palette.bg },
  content: { width: '100%', maxWidth: 760, alignSelf: 'center', paddingBottom: 24 },
  pageHeader: { width: '100%', maxWidth: 760, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 },
  pageTitle: { color: palette.text, fontSize: 24, fontWeight: '800', letterSpacing: -0.25 },
  homeButton: { width: 44, height: 44, alignItems: 'flex-start', justifyContent: 'center' },
  sectionIcon: { width: 28, alignItems: 'center', justifyContent: 'center' },
  disclosure: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.outline },
  disclosureHeader: { minHeight: 72, paddingVertical: 14, flexDirection: 'row', alignItems: 'center', gap: 12 },
  disclosureCopy: { flex: 1 },
  disclosureDescription: { color: palette.textMuted, fontSize: 12, lineHeight: 17, marginTop: 3 },
  disclosureBody: { paddingTop: 4, paddingBottom: 20, gap: 18 },
  settingBlock: { paddingBottom: 4 },
  cardHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  cardTitle: { color: palette.text, fontSize: 14, fontWeight: '800' },
  sectionTitle: { color: palette.text, fontSize: 13, fontWeight: '700' },
  description: { color: palette.textMuted, fontSize: 12, lineHeight: 18, marginTop: 5, marginBottom: 10 },
  actionLink: { color: palette.primary, fontSize: 12, fontWeight: '700' },
  row: { flexDirection: 'row', gap: 8 },
  option: { flex: 1, borderRadius: 11, borderColor: palette.outline, borderWidth: 1, padding: 11, backgroundColor: palette.surface },
  optionOn: { borderColor: palette.primary, backgroundColor: palette.purpleBg },
  optionText: { color: palette.text, fontSize: 12, fontWeight: '700' },
  optionTextOn: { color: palette.primary },
  optionSub: { color: palette.textMuted, fontSize: 10, marginTop: 3 },
  hint: { color: palette.textMuted, fontSize: 10, lineHeight: 15, marginTop: 7 },
  input: { borderWidth: 1, borderColor: palette.outline, borderRadius: 10, backgroundColor: palette.surface, paddingHorizontal: 12, paddingVertical: 10, color: palette.text, fontSize: 13, marginTop: 8 },
  primary: { minHeight: 44, borderRadius: 22, backgroundColor: palette.primary, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12, marginTop: 9 },
  primaryText: { color: palette.onPrimary, fontSize: 12, fontWeight: '700' },
  disabled: { opacity: 0.45 },
  kioskListHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 14, marginBottom: 4 },
  kioskRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderTopWidth: 1, borderColor: palette.outline },
  sessionName: { color: palette.text, fontSize: 12, fontWeight: '700' },
  revokeButton: { minHeight: 34, justifyContent: 'center', paddingHorizontal: 11, borderRadius: 9, backgroundColor: palette.crimsonBg },
  revokeText: { color: palette.crimson, fontSize: 11, fontWeight: '700' },
  exportOptions: { marginBottom: 9 },
  exportRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 9 },
  exportOption: { minHeight: 38, flexDirection: 'row', alignItems: 'center', gap: 9, borderRadius: 9, paddingVertical: 8, paddingHorizontal: 10, borderWidth: 1, borderColor: palette.outline },
  exportOptionOn: { backgroundColor: palette.purpleBg, borderColor: palette.primary },
  appearanceOptions: { flexDirection: 'row', gap: 8 },
  appearanceOption: { flex: 1, minHeight: 44, justifyContent: 'center' },
  checkbox: { width: 18, height: 18, borderRadius: 5, borderWidth: 1.5, borderColor: palette.textMuted, alignItems: 'center', justifyContent: 'center' },
  checkboxOn: { backgroundColor: palette.primary, borderColor: palette.primary },
  checkboxMark: { color: palette.onPrimary, fontSize: 12, fontWeight: '900', lineHeight: 14 },
  error: { backgroundColor: palette.crimsonBg, borderRadius: 12, padding: 12 },
  errorText: { color: palette.crimson, fontSize: 12, lineHeight: 18 },
  signOut: { minHeight: 40, borderWidth: 1, borderColor: palette.crimson, borderRadius: 10, padding: 10, alignItems: 'center', justifyContent: 'center', marginTop: 5 },
  signOutText: { color: palette.crimson, fontSize: 12, fontWeight: '700' },
});
