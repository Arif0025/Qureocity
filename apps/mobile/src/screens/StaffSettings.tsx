import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Alert, Animated, Easing, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { supabase } from '../lib/supabase';
import Icon, { type IconName } from '../components/Icon';
import { useAppTheme, type StitchPalette } from '../theme/ThemeContext';
import { useConfirmation } from '../components/ThemedConfirmation';
import MobileNotifications from '../components/MobileNotifications';
import { Collapsible, TurningChevron } from '../components/Motion';
import { EmployeeRegistrationCard } from '../components/StaffRegistration';

type SectionKey = 'notifications' | 'account';
type Styles = ReturnType<typeof makeStyles>;

function Disclosure({ title, icon, description, opened, onPress, children, styles, palette, fontsLoaded }: {
  title: string; icon: IconName; description: string; opened: boolean; onPress: () => void; children: ReactNode;
  styles: Styles; palette: StitchPalette; fontsLoaded: boolean;
}) {
  return (
    <View style={styles.disclosure}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: opened }} onPress={onPress} style={styles.disclosureHeader}>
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

function LinkRow({ title, icon, description, onPress, styles, palette, fontsLoaded }: {
  title: string; icon: IconName; description: string; onPress: () => void;
  styles: Styles; palette: StitchPalette; fontsLoaded: boolean;
}) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.disclosure, styles.disclosureHeader, pressed && styles.pressed]}>
      <View style={styles.sectionIcon}><Icon name={icon} size={18} color={palette.primary} /></View>
      <View style={styles.disclosureCopy}>
        <Text style={[styles.cardTitle, fontsLoaded && styles.lexend]}>{title}</Text>
        <Text style={[styles.disclosureDescription, fontsLoaded && styles.instrument]}>{description}</Text>
      </View>
      <Icon name="chevronRight" size={16} color={palette.textMuted} />
    </Pressable>
  );
}

/** Staff Settings, laid out like the admin one: rows on the background that open in place. */
export default function StaffSettings({ employeeId, employeeName, fontsLoaded = false, onOpenHelp, onOpenTerms, onSignOut }: {
  employeeId?: string;
  employeeName: string;
  fontsLoaded?: boolean;
  onOpenHelp: () => void;
  onOpenTerms: () => void;
  onSignOut: () => Promise<void>;
}) {
  const { confirm } = useConfirmation();
  const { palette, mode: themeMode, setTheme } = useAppTheme();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const body = fontsLoaded && styles.instrument;
  const theme = { styles, palette, fontsLoaded };
  const [sections, setSections] = useState<Record<SectionKey, boolean>>({ notifications: false, account: false });
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [saving, setSaving] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState('');
  const entry = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const animation = Animated.timing(entry, { toValue: 1, duration: 300, easing: Easing.out(Easing.cubic), useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [entry]);

  const toggle = (key: SectionKey) => setSections(current => ({ ...current, [key]: !current[key] }));

  const updatePassword = async () => {
    setError('');
    if (password.length < 8) { setError('Use at least 8 characters.'); return; }
    if (password !== confirmation) { setError('The passwords do not match.'); return; }
    setSaving(true);
    const { error: updateError } = await supabase.auth.updateUser({ password });
    setSaving(false);
    if (updateError) { setError(updateError.message); return; }
    setPassword(''); setConfirmation('');
    Alert.alert('Password updated', 'Your sign-in password has been changed.');
  };

  const signOut = () => confirm('Log out?', 'You will need your credentials to log in again.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Log out', style: 'destructive', onPress: () => {
      setSigningOut(true);
      void onSignOut().finally(() => setSigningOut(false));
    } },
  ]);

  return (
    <Animated.View style={[styles.root, { opacity: entry, transform: [{ translateY: entry.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) }] }]}>
      <View style={styles.pageHeader}>
        <Text accessibilityRole="header" style={[styles.pageTitle, fontsLoaded && styles.lexend]}>Settings</Text>
        <Text style={[styles.pageSubtitle, body]} numberOfLines={1}>Signed in as {employeeName}</Text>
      </View>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <Disclosure {...theme} icon="bell" title="Notifications"
          description="Set up this phone for floor alerts and reminders."
          opened={sections.notifications} onPress={() => toggle('notifications')}>
          <MobileNotifications fontsLoaded={fontsLoaded} embedded />
        </Disclosure>

        <View style={[styles.disclosure, styles.appearanceRow]}>
          <View style={styles.sectionIcon}><Icon name={themeMode === 'dark' ? 'moon' : 'sun'} size={18} color={palette.primary} /></View>
          <View style={styles.disclosureCopy}>
            <Text style={[styles.cardTitle, fontsLoaded && styles.lexend]}>Appearance</Text>
            <Text style={[styles.disclosureDescription, fontsLoaded && styles.instrument]}>Applies to this phone only.</Text>
          </View>
          <View accessibilityRole="radiogroup" style={styles.appearanceControl}>
            {(['light', 'dark'] as const).map(option => {
              const on = themeMode === option;
              return <Pressable key={option} accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={() => setTheme(option)}
                style={[styles.appearanceOption, on && styles.appearanceOptionOn]}>
                <Text style={[styles.appearanceText, on && styles.appearanceTextOn, body]}>{option === 'dark' ? 'Dark' : 'Light'}</Text>
              </Pressable>;
            })}
          </View>
        </View>

        <LinkRow {...theme} icon="help" title="Help & guides"
          description="Floor check-in, extensions, and attendance tips." onPress={onOpenHelp} />

        <LinkRow {...theme} icon="document" title="Terms & conditions"
          description="Read the terms you accepted." onPress={onOpenTerms} />

        <Disclosure {...theme} icon="settings" title="Password & account"
          description="Registration details, password and log out."
          opened={sections.account} onPress={() => toggle('account')}>
          {employeeId ? <EmployeeRegistrationCard employeeId={employeeId} employeeName={employeeName} fontsLoaded={fontsLoaded}
            renderTrigger={({ statusLabel, attention, status, onPress }) => (
              <Pressable accessibilityRole="button" accessibilityLabel={'Registration details, ' + statusLabel} onPress={onPress}
                style={({ pressed }) => [styles.accountRow, pressed && styles.pressed]}>
                <View style={styles.disclosureCopy}>
                  <Text style={[styles.sectionTitle, body]}>Registration details</Text>
                  <Text style={[styles.description, body, { marginBottom: 0 }]}>
                    {status === 'approved' || status === 'submitted' ? 'View your registration and download a copy.' : 'Open your employee registration form.'}
                  </Text>
                </View>
                <Text style={[styles.statusText, body, { color: status === 'approved' ? palette.emerald : status === 'changes_requested' ? palette.crimson : attention ? palette.primary : palette.textMuted }]}>{statusLabel}</Text>
                <Icon name="chevronRight" size={16} color={palette.textMuted} />
              </Pressable>
            )} /> : null}
          <View>
            <Text style={[styles.sectionTitle, body]}>Change password</Text>
            <Text style={[styles.description, body]}>Use a unique password with at least 8 characters.</Text>
            <TextInput style={[styles.input, body]} value={password} onChangeText={setPassword} secureTextEntry keyboardAppearance={themeMode}
              autoCapitalize="none" placeholder="New password" placeholderTextColor={palette.textMuted} accessibilityLabel="New password" />
            <TextInput style={[styles.input, body]} value={confirmation} onChangeText={setConfirmation} secureTextEntry keyboardAppearance={themeMode}
              autoCapitalize="none" placeholder="Confirm password" placeholderTextColor={palette.textMuted} accessibilityLabel="Confirm password" />
            {error ? <Text accessibilityRole="alert" style={[styles.errorText, body]}>{error}</Text> : null}
            <Pressable accessibilityRole="button" disabled={saving} onPress={() => void updatePassword()} style={[styles.primary, saving && styles.disabled]}>
              <Text style={[styles.primaryText, body]}>{saving ? 'Updating…' : 'Update password'}</Text>
            </Pressable>
          </View>
          <Pressable accessibilityRole="button" disabled={signingOut} onPress={signOut} style={[styles.signOut, signingOut && styles.disabled]}>
            {signingOut ? <ActivityIndicator color={palette.crimson} size="small" /> : <Text style={[styles.signOutText, body]}>Log out</Text>}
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
  pageHeader: { width: '100%', maxWidth: 760, alignSelf: 'center', marginTop: 8, marginBottom: 8 },
  pageTitle: { color: palette.text, fontSize: 24, fontWeight: '800', letterSpacing: -0.25 },
  pageSubtitle: { color: palette.textMuted, fontSize: 12, marginTop: 3 },
  sectionIcon: { width: 28, alignItems: 'center', justifyContent: 'center' },
  disclosure: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.outline },
  disclosureHeader: { minHeight: 72, paddingVertical: 14, flexDirection: 'row', alignItems: 'center', gap: 12 },
  disclosureCopy: { flex: 1 },
  disclosureDescription: { color: palette.textMuted, fontSize: 12, lineHeight: 17, marginTop: 3 },
  disclosureBody: { paddingTop: 4, paddingBottom: 20, gap: 18 },
  cardTitle: { color: palette.text, fontSize: 14, fontWeight: '800' },
  sectionTitle: { color: palette.text, fontSize: 13, fontWeight: '700' },
  description: { color: palette.textMuted, fontSize: 12, lineHeight: 18, marginTop: 5, marginBottom: 2 },
  input: { borderWidth: 1, borderColor: palette.outline, borderRadius: 10, backgroundColor: palette.surface, paddingHorizontal: 12, paddingVertical: 10, color: palette.text, fontSize: 13, marginTop: 8 },
  primary: { minHeight: 44, borderRadius: 22, backgroundColor: palette.primary, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12, marginTop: 9 },
  primaryText: { color: palette.onPrimary, fontSize: 12, fontWeight: '700' },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.7 },
  errorText: { color: palette.crimson, fontSize: 12, lineHeight: 18, marginTop: 8 },
  signOut: { minHeight: 40, borderWidth: 1, borderColor: palette.crimson, borderRadius: 10, padding: 10, alignItems: 'center', justifyContent: 'center', marginTop: 5 },
  appearanceRow: { minHeight: 72, paddingVertical: 14, flexDirection: 'row', alignItems: 'center', gap: 12 },
  appearanceControl: { flexDirection: 'row', borderRadius: 999, padding: 3, backgroundColor: palette.surfaceLow },
  appearanceOption: { minHeight: 32, minWidth: 56, borderRadius: 999, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10 },
  appearanceOptionOn: { backgroundColor: palette.surfaceHighest },
  appearanceText: { color: palette.textMuted, fontSize: 12, fontWeight: '600' },
  appearanceTextOn: { color: palette.text },
  accountRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingBottom: 18, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.outline },
  statusText: { fontSize: 12, maxWidth: 130, textAlign: 'right' },
  signOutText: { color: palette.crimson, fontSize: 12, fontWeight: '700' },
});
