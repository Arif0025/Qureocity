import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFonts } from 'expo-font';
import { supabase } from '../lib/supabase';
import { registerThisDeviceForPush } from '../lib/pushRegistration';
import { useStaffSession, type OnboardingState, type StaffProfile } from '../auth/StaffSession';
import { useAppTheme, type StitchPalette } from '../theme/ThemeContext';
import { usePlanFormTheme } from '../theme/planFormTheme';
import { useConfirmation } from '../components/ThemedConfirmation';
import Icon, { type IconName } from '../components/Icon';
import AdminBrandLogo from '../components/AdminBrandLogo';
import StaggeredEntrance from '../components/StaggeredEntrance';
import TermsText from '../components/TermsText';

type Step = 'welcome' | 'password' | 'terms' | 'notifications' | 'done';

const FEATURES: Record<StaffProfile['role'], { icon: IconName; title: string; body: string }[]> = {
  staff: [
    { icon: 'customers', title: 'Check kids in and out', body: 'See who is on the floor, add time, and check children out from your phone.' },
    { icon: 'qr', title: 'Punch in at the desk', body: 'Scan the desk QR at the start and end of every shift.' },
    { icon: 'leaveCalendar', title: 'Shifts and leave', body: 'See your hours and request leave without paperwork.' },
  ],
  admin: [
    { icon: 'requests', title: 'Approve requests', body: 'Memberships, parties and leave arrive here for your decision.' },
    { icon: 'plans', title: 'Members and plans', body: 'Manage families, memberships, day passes and pricing.' },
    { icon: 'staff', title: 'Team and attendance', body: 'Add staff, review attendance, and keep the terms up to date.' },
  ],
};

/** Works out which steps this person still needs, once, when the flow opens. */
function planSteps(state: OnboardingState): Step[] {
  const steps: Step[] = [];
  if (!state.onboarded) steps.push('welcome');
  if (state.must_change_password) steps.push('password');
  if (!state.terms_accepted && state.terms) steps.push('terms');
  if (!state.onboarded) steps.push('notifications', 'done');
  return steps.length ? steps : ['done'];
}

function formatDate(value: string) {
  return new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
}

export default function Onboarding() {
  const { profile, onboarding, refreshOnboarding, signOut } = useStaffSession();
  const { mode, palette, toggleTheme } = useAppTheme();
  const form = usePlanFormTheme();
  const { confirm } = useConfirmation();
  const [fontsLoaded] = useFonts({
    ArchivoBlack: require('../../assets/Archivo-Black.ttf'),
    InstrumentMedium: require('../../assets/InstrumentSans-Medium.ttf'),
    LexendBold: require('../../assets/Lexend-Bold.ttf'),
  });
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const font = fontsLoaded ? styles.instrument : null;
  const display = fontsLoaded ? styles.archivo : null;

  // Freeze the plan so steps don't jump while the session refreshes in the background.
  const [steps] = useState<Step[]>(() => (onboarding ? planSteps(onboarding) : ['done']));
  const [index, setIndex] = useState(0);
  const step = steps[Math.min(index, steps.length - 1)];
  const isUpdateOnly = !!onboarding?.onboarded;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Step transition: fade and slide in from the right.
  const transition = useRef(new Animated.Value(1)).current;
  const progress = useRef(new Animated.Value(steps.length > 1 ? 1 / steps.length : 1)).current;
  useEffect(() => {
    transition.setValue(0);
    const animation = Animated.parallel([
      Animated.timing(transition, { toValue: 1, duration: 320, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
      Animated.timing(progress, { toValue: (index + 1) / steps.length, duration: 360, easing: Easing.out(Easing.cubic), useNativeDriver: false }),
    ]);
    animation.start();
    return () => animation.stop();
  }, [index, progress, steps.length, transition]);

  const next = useCallback(() => {
    setError('');
    setIndex((current) => Math.min(current + 1, steps.length - 1));
  }, [steps.length]);

  const finish = useCallback(async () => {
    setBusy(true); setError('');
    try {
      const { error: completeError } = await supabase.rpc('employee_complete_onboarding');
      if (completeError) throw new Error(completeError.message);
      await refreshOnboarding();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not finish setup. Please try again.');
      setBusy(false);
    }
  }, [refreshOnboarding]);

  const advanceOrFinish = useCallback(() => {
    if (index >= steps.length - 1) void finish();
    else next();
  }, [finish, index, next, steps.length]);

  const askSignOut = () => confirm('Log out?', 'You can finish setting up the next time you sign in.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Log out', style: 'destructive', onPress: () => void signOut().catch(() => undefined) },
  ]);

  if (!profile || !onboarding) {
    return <View style={[styles.loading, { backgroundColor: palette.bg }]}><ActivityIndicator color={form.save.backgroundColor} /></View>;
  }

  const firstName = profile.name.trim().split(/\s+/)[0] || profile.name;
  const stepNumber = Math.min(index, steps.length - 1) + 1;

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <StatusBar barStyle={mode === 'dark' ? 'light-content' : 'dark-content'} />
      <View style={styles.topBar}>
        <AdminBrandLogo />
        <View style={styles.topActions}>
          <Pressable accessibilityRole="button" accessibilityLabel={mode === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'} hitSlop={10} onPress={toggleTheme} style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}>
            <Icon name={mode === 'dark' ? 'sun' : 'moon'} size={20} color={palette.text} />
          </Pressable>
          <Pressable accessibilityRole="button" onPress={askSignOut} hitSlop={8} style={({ pressed }) => [styles.logout, pressed && styles.pressed]}>
            <Text style={[styles.logoutText, font]}>Log out</Text>
          </Pressable>
        </View>
      </View>

      {steps.length > 1 ? (
        <View style={styles.progressWrap} accessibilityLabel={`Step ${stepNumber} of ${steps.length}`}>
          <View style={styles.progressTrack}>
            <Animated.View style={[styles.progressFill, { width: progress.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }) }]} />
          </View>
          <Text style={[styles.stepCount, font]}>Step {stepNumber} of {steps.length}</Text>
        </View>
      ) : null}

      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Animated.View style={[styles.flex, { opacity: transition, transform: [{ translateX: transition.interpolate({ inputRange: [0, 1], outputRange: [28, 0] }) }] }]}>
          {step === 'welcome' ? (
            <WelcomeStep role={profile.role} firstName={firstName} styles={styles} palette={palette} font={font} display={display} form={form} onNext={advanceOrFinish} />
          ) : step === 'password' ? (
            <PasswordStep styles={styles} palette={palette} font={font} display={display} form={form} keyboard={mode} onDone={advanceOrFinish} />
          ) : step === 'terms' && onboarding.terms ? (
            <TermsStep
              key={onboarding.terms.id}
              terms={onboarding.terms}
              isUpdate={isUpdateOnly && onboarding.last_accepted_version !== null}
              styles={styles} palette={palette} font={font} display={display} form={form} fontsLoaded={fontsLoaded}
              onAccepted={advanceOrFinish}
              onStale={refreshOnboarding}
            />
          ) : step === 'notifications' ? (
            <NotificationsStep styles={styles} palette={palette} font={font} display={display} form={form} onDone={advanceOrFinish} />
          ) : (
            <DoneStep firstName={firstName} styles={styles} palette={palette} font={font} display={display} form={form} busy={busy} error={error} onFinish={() => void finish()} />
          )}
        </Animated.View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

type Styles = ReturnType<typeof makeStyles>;
type Form = ReturnType<typeof usePlanFormTheme>;
type Shared = { styles: Styles; palette: StitchPalette; font: object | null; display: object | null; form: Form };

function StepHeader({ icon, title, body, styles, palette, font, display }: { icon: IconName; title: string; body: string } & Omit<Shared, 'form'>) {
  return (
    <View>
      <View style={styles.stepIcon}><Icon name={icon} size={24} color={palette.primary} /></View>
      <Text accessibilityRole="header" style={[styles.title, display]}>{title}</Text>
      <Text style={[styles.subtitle, font]}>{body}</Text>
    </View>
  );
}

function PrimaryButton({ label, onPress, busy = false, disabled = false, form, styles, font }: { label: string; onPress: () => void; busy?: boolean; disabled?: boolean } & Pick<Shared, 'form' | 'styles' | 'font'>) {
  const off = busy || disabled;
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled: off, busy }} disabled={off} onPress={onPress}
      style={({ pressed }) => [form.save, styles.primaryButton, pressed && styles.pressed, off && styles.disabled]}>
      {busy ? <ActivityIndicator color={form.saveText.color} /> : <Text style={[form.saveText, styles.primaryText, font]}>{label}</Text>}
    </Pressable>
  );
}

function ErrorBanner({ message, styles, font }: { message: string } & Pick<Shared, 'styles' | 'font'>) {
  if (!message) return null;
  return <View accessibilityRole="alert" style={styles.errorBanner}><Text style={[styles.errorText, font]}>{message}</Text></View>;
}

function WelcomeStep({ role, firstName, onNext, ...shared }: { role: StaffProfile['role']; firstName: string; onNext: () => void } & Shared) {
  const { styles, palette, font, display, form } = shared;
  return (
    <View style={styles.flex}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <AdminBrandLogo large style={styles.heroLogo} />
        <Text accessibilityRole="header" style={[styles.heroTitle, display]}>Welcome, {firstName}</Text>
        <Text style={[styles.heroSubtitle, font]}>
          {role === 'admin' ? 'Here is what you can run from the QureoCity admin app.' : 'Here is what you will use the QureoCity staff app for.'} Setup takes about a minute.
        </Text>
        {FEATURES[role].map((feature, featureIndex) => (
          <StaggeredEntrance key={feature.title} index={featureIndex + 1}>
            <View style={styles.featureCard}>
              <View style={styles.featureIcon}><Icon name={feature.icon} size={20} color={palette.primary} /></View>
              <View style={styles.flex}>
                <Text style={[styles.featureTitle, font]}>{feature.title}</Text>
                <Text style={[styles.featureBody, font]}>{feature.body}</Text>
              </View>
            </View>
          </StaggeredEntrance>
        ))}
      </ScrollView>
      <View style={styles.footer}><PrimaryButton label="Get started" onPress={onNext} form={form} styles={styles} font={font} /></View>
    </View>
  );
}

function PasswordStep({ keyboard, onDone, ...shared }: { keyboard: 'dark' | 'light'; onDone: () => void } & Shared) {
  const { styles, palette, font, form } = shared;
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [show, setShow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const confirmRef = useRef<ComponentRef<typeof TextInput>>(null);
  const longEnough = password.length >= 8;
  const matches = password.length > 0 && password === confirmation;

  const save = async () => {
    if (!longEnough) { setError('Use at least 8 characters.'); return; }
    if (!matches) { setError('The passwords do not match.'); return; }
    setSaving(true); setError('');
    const { error: updateError } = await supabase.auth.updateUser({ password });
    if (updateError) {
      setSaving(false);
      setError(/different/i.test(updateError.message) ? 'Choose a password different from the temporary one.' : updateError.message);
      return;
    }
    const { error: flagError } = await supabase.rpc('employee_mark_password_changed');
    setSaving(false);
    if (flagError) { setError('Your password was changed, but we could not save that. Tap Save again.'); return; }
    setPassword(''); setConfirmation('');
    onDone();
  };

  const rule = (ok: boolean, label: string) => (
    <View style={styles.ruleRow}>
      <View style={[styles.ruleDot, ok && styles.ruleDotOn]}>{ok ? <Icon name="check" size={11} color={palette.onPrimary} strokeWidth={2.4} /> : null}</View>
      <Text style={[styles.ruleText, ok && styles.ruleTextOn, font]}>{label}</Text>
    </View>
  );

  return (
    <View style={styles.flex}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <StepHeader icon="resetPassword" title="Set your own password" body="Your admin gave you a temporary password. Choose a new one that only you know." {...shared} />
        <View style={styles.card}>
          <Text style={[form.label, font]}>New password</Text>
          <View style={styles.passwordRow}>
            <TextInput accessibilityLabel="New password" value={password} onChangeText={setPassword} secureTextEntry={!show}
              autoCapitalize="none" autoComplete="new-password" keyboardAppearance={keyboard} editable={!saving}
              returnKeyType="next" onSubmitEditing={() => confirmRef.current?.focus()}
              placeholder="At least 8 characters" placeholderTextColor={palette.textMuted} style={[styles.passwordInput, font]} />
            <Pressable accessibilityRole="button" accessibilityLabel={show ? 'Hide password' : 'Show password'} onPress={() => setShow((value) => !value)} style={styles.showToggle}>
              <Icon name={show ? 'eyeOff' : 'eye'} size={18} color={palette.textMuted} />
            </Pressable>
          </View>
          <Text style={[form.label, styles.labelGap, font]}>Confirm password</Text>
          <TextInput ref={confirmRef} accessibilityLabel="Confirm password" value={confirmation} onChangeText={setConfirmation} secureTextEntry={!show}
            autoCapitalize="none" autoComplete="new-password" keyboardAppearance={keyboard} editable={!saving}
            returnKeyType="done" onSubmitEditing={() => void save()}
            placeholder="Type it again" placeholderTextColor={palette.textMuted} style={[form.input, font]} />
          <View style={styles.rules}>
            {rule(longEnough, 'At least 8 characters')}
            {rule(matches, 'Both passwords match')}
          </View>
          <ErrorBanner message={error} styles={styles} font={font} />
        </View>
      </ScrollView>
      <View style={styles.footer}><PrimaryButton label="Save password" busy={saving} disabled={!longEnough || !matches} onPress={() => void save()} form={form} styles={styles} font={font} /></View>
    </View>
  );
}

function TermsStep({ terms, isUpdate, fontsLoaded, onAccepted, onStale, ...shared }: {
  terms: NonNullable<OnboardingState['terms']>;
  isUpdate: boolean;
  fontsLoaded: boolean;
  onAccepted: () => void;
  onStale: () => Promise<void>;
} & Shared) {
  const { styles, palette, font, form } = shared;
  const [reachedEnd, setReachedEnd] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const viewport = useRef(0);

  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (reachedEnd) return;
    const { layoutMeasurement, contentOffset, contentSize } = event.nativeEvent;
    if (layoutMeasurement.height + contentOffset.y >= contentSize.height - 32) setReachedEnd(true);
  };
  const onLayout = (event: LayoutChangeEvent) => { viewport.current = event.nativeEvent.layout.height; };
  const onContentSize = (_width: number, height: number) => {
    if (viewport.current && height <= viewport.current + 8) setReachedEnd(true);
  };

  const accept = async () => {
    setSaving(true); setError('');
    const { error: acceptError } = await supabase.rpc('employee_accept_terms', { p_terms_id: terms.id });
    setSaving(false);
    if (acceptError) {
      if (/updated/i.test(acceptError.message)) { await onStale().catch(() => undefined); }
      setError(acceptError.message);
      return;
    }
    onAccepted();
  };

  return (
    <View style={styles.flex}>
      <View style={styles.termsHeader}>
        <StepHeader icon="requests"
          title={isUpdate ? 'Updated terms' : 'Terms & conditions'}
          body={isUpdate ? 'The terms have changed. Please read the new version and accept it to keep using the app.' : 'Please read these terms carefully before you start.'}
          {...shared} />
        <View style={styles.versionRow}>
          <View style={styles.versionChip}><Text style={[styles.versionText, font]}>Version {terms.version}</Text></View>
          <Text style={[styles.versionDate, font]}>Published {formatDate(terms.published_at)}</Text>
        </View>
        {isUpdate && terms.change_summary ? (
          <View style={styles.changeCallout}>
            <Text style={[styles.changeLabel, font]}>What changed</Text>
            <Text style={[styles.changeText, font]}>{terms.change_summary}</Text>
          </View>
        ) : null}
      </View>
      <View style={styles.termsCard}>
        <ScrollView onScroll={onScroll} scrollEventThrottle={64} onLayout={onLayout} onContentSizeChange={onContentSize} contentContainerStyle={styles.termsContent}>
          <Text style={[styles.termsTitle, fontsLoaded && styles.lexend]}>{terms.title}</Text>
          <TermsText body={terms.body ?? ''} palette={palette} fontsLoaded={fontsLoaded} />
        </ScrollView>
      </View>
      <View style={styles.footer}>
        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: agreed, disabled: !reachedEnd }} disabled={!reachedEnd}
          onPress={() => setAgreed((value) => !value)} style={[styles.agreeRow, !reachedEnd && styles.disabled]}>
          <View style={[styles.checkbox, agreed && styles.checkboxOn]}>{agreed ? <Icon name="check" size={13} color={palette.onPrimary} strokeWidth={2.4} /> : null}</View>
          <Text style={[styles.agreeText, font]}>{reachedEnd ? 'I have read and agree to these terms' : 'Scroll to the end to continue'}</Text>
        </Pressable>
        <ErrorBanner message={error} styles={styles} font={font} />
        <PrimaryButton label="I accept" busy={saving} disabled={!agreed} onPress={() => void accept()} form={form} styles={styles} font={font} />
      </View>
    </View>
  );
}

function NotificationsStep({ onDone, ...shared }: { onDone: () => void } & Shared) {
  const { styles, palette, font, form } = shared;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const enable = async () => {
    setBusy(true); setError('');
    try {
      await registerThisDeviceForPush();
      onDone();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not turn on notifications.');
    } finally { setBusy(false); }
  };
  const items: { icon: IconName; text: string }[] = [
    { icon: 'clock', text: 'When a child’s time is nearly up' },
    { icon: 'requests', text: 'New requests and messages from your admin' },
    { icon: 'bell', text: 'When the terms or your schedule change' },
  ];
  return (
    <View style={styles.flex}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <StepHeader icon="bell" title="Stay in the loop" body="Turn on notifications so this phone can alert you while you work." {...shared} />
        <View style={styles.card}>
          {items.map((item, itemIndex) => (
            <StaggeredEntrance key={item.text} index={itemIndex + 1}>
              <View style={[styles.listRow, itemIndex > 0 && styles.listRowBorder]}>
                <Icon name={item.icon} size={18} color={palette.primary} />
                <Text style={[styles.listText, font]}>{item.text}</Text>
              </View>
            </StaggeredEntrance>
          ))}
        </View>
        <Text style={[styles.hint, font]}>You can choose which alerts you get later in Settings.</Text>
        <ErrorBanner message={error} styles={styles} font={font} />
      </ScrollView>
      <View style={styles.footer}>
        <PrimaryButton label="Turn on notifications" busy={busy} onPress={() => void enable()} form={form} styles={styles} font={font} />
        <Pressable accessibilityRole="button" disabled={busy} onPress={onDone} style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}>
          <Text style={[styles.secondaryText, font]}>Not now</Text>
        </Pressable>
      </View>
    </View>
  );
}

function DoneStep({ firstName, busy, error, onFinish, ...shared }: { firstName: string; busy: boolean; error: string; onFinish: () => void } & Shared) {
  const { styles, palette, font, display, form } = shared;
  const pop = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const animation = Animated.spring(pop, { toValue: 1, friction: 5, tension: 80, useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [pop]);
  return (
    <View style={styles.flex}>
      <View style={[styles.content, styles.doneContent]}>
        <Animated.View style={[styles.doneBadge, { opacity: pop, transform: [{ scale: pop.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }) }] }]}>
          <Icon name="check" size={38} color={palette.onPrimary} strokeWidth={2.6} />
        </Animated.View>
        <Text accessibilityRole="header" style={[styles.heroTitle, display]}>You’re all set, {firstName}</Text>
        <Text style={[styles.heroSubtitle, font]}>Your account is ready. You can read the terms again any time from Settings.</Text>
        <ErrorBanner message={error} styles={styles} font={font} />
      </View>
      <View style={styles.footer}><PrimaryButton label="Open the app" busy={busy} onPress={onFinish} form={form} styles={styles} font={font} /></View>
    </View>
  );
}

const makeStyles = (palette: StitchPalette) => StyleSheet.create({
  flex: { flex: 1 },
  root: { flex: 1, backgroundColor: palette.bg },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  archivo: { fontFamily: 'ArchivoBlack', fontWeight: 'normal' },
  instrument: { fontFamily: 'InstrumentMedium', fontWeight: 'normal' },
  lexend: { fontFamily: 'LexendBold', fontWeight: 'normal' },
  pressed: { opacity: 0.84 },
  disabled: { opacity: 0.5 },
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 22, paddingTop: 8, width: '100%', maxWidth: 560, alignSelf: 'center' },
  topActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  iconButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  logout: { minHeight: 40, justifyContent: 'center', paddingHorizontal: 8 },
  logoutText: { color: palette.textMuted, fontSize: 13, fontWeight: '600' },
  progressWrap: { paddingHorizontal: 22, marginTop: 10, width: '100%', maxWidth: 560, alignSelf: 'center' },
  progressTrack: { height: 6, borderRadius: 3, backgroundColor: palette.surfaceHigh, overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: 3, backgroundColor: palette.mode === 'dark' ? palette.accentYellow : palette.primary },
  stepCount: { color: palette.textMuted, fontSize: 11, fontWeight: '600', marginTop: 6 },
  content: { flexGrow: 1, paddingHorizontal: 22, paddingTop: 22, paddingBottom: 24, width: '100%', maxWidth: 560, alignSelf: 'center' },
  footer: { paddingHorizontal: 22, paddingTop: 10, paddingBottom: 14, gap: 4, width: '100%', maxWidth: 560, alignSelf: 'center' },
  heroLogo: { alignSelf: 'flex-start', marginBottom: 18 },
  heroTitle: { color: palette.text, fontSize: 30, lineHeight: 36, fontWeight: '900' },
  heroSubtitle: { color: palette.textMuted, fontSize: 15, lineHeight: 22, marginTop: 8, marginBottom: 18 },
  featureCard: { flexDirection: 'row', alignItems: 'flex-start', gap: 14, padding: 16, borderRadius: 20, borderWidth: 1, borderColor: palette.outline, backgroundColor: palette.surface, marginBottom: 10 },
  featureIcon: { width: 40, height: 40, borderRadius: 14, backgroundColor: palette.purpleBg, alignItems: 'center', justifyContent: 'center' },
  featureTitle: { color: palette.text, fontSize: 15, fontWeight: '700' },
  featureBody: { color: palette.textMuted, fontSize: 13, lineHeight: 19, marginTop: 3 },
  stepIcon: { width: 52, height: 52, borderRadius: 18, backgroundColor: palette.purpleBg, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  title: { color: palette.text, fontSize: 26, lineHeight: 32, fontWeight: '900' },
  subtitle: { color: palette.textMuted, fontSize: 14, lineHeight: 21, marginTop: 6 },
  card: { marginTop: 20, borderRadius: 24, borderWidth: 1, borderColor: palette.outline, backgroundColor: palette.surface, padding: 18 },
  labelGap: { marginTop: 14 },
  passwordRow: { minHeight: 48, borderRadius: 14, borderWidth: 1, borderColor: palette.outline, backgroundColor: palette.surface, flexDirection: 'row', alignItems: 'center', paddingLeft: 12, paddingRight: 4 },
  passwordInput: { flex: 1, minWidth: 0, color: palette.text, fontSize: 15, paddingVertical: 12 },
  showToggle: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  rules: { marginTop: 14, gap: 8 },
  ruleRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  ruleDot: { width: 18, height: 18, borderRadius: 9, borderWidth: 1.5, borderColor: palette.outline, alignItems: 'center', justifyContent: 'center' },
  ruleDotOn: { backgroundColor: palette.emerald, borderColor: palette.emerald },
  ruleText: { color: palette.textMuted, fontSize: 12 },
  ruleTextOn: { color: palette.text },
  errorBanner: { borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, marginTop: 12, backgroundColor: palette.crimsonBg },
  errorText: { color: palette.crimson, fontSize: 12, lineHeight: 17, fontWeight: '600' },
  primaryButton: { minHeight: 52, marginTop: 8 },
  primaryText: { fontSize: 15, fontWeight: '700' },
  secondaryButton: { minHeight: 46, alignItems: 'center', justifyContent: 'center' },
  secondaryText: { color: palette.textMuted, fontSize: 14, fontWeight: '600' },
  termsHeader: { paddingHorizontal: 22, paddingTop: 22, width: '100%', maxWidth: 560, alignSelf: 'center' },
  versionRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 12 },
  versionChip: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, backgroundColor: palette.purpleBg },
  versionText: { color: palette.primary, fontSize: 11, fontWeight: '700' },
  versionDate: { color: palette.textMuted, fontSize: 11 },
  changeCallout: { marginTop: 12, borderRadius: 14, padding: 12, backgroundColor: palette.amberBg },
  changeLabel: { color: palette.text, fontSize: 11, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.4 },
  changeText: { color: palette.text, fontSize: 13, lineHeight: 19, marginTop: 4 },
  termsCard: { flex: 1, marginTop: 14, marginHorizontal: 22, borderRadius: 20, borderWidth: 1, borderColor: palette.outline, backgroundColor: palette.surface, overflow: 'hidden', width: undefined, maxWidth: 516, alignSelf: 'stretch' },
  termsContent: { padding: 18 },
  termsTitle: { color: palette.text, fontSize: 16, fontWeight: '800', marginBottom: 12 },
  agreeRow: { minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: 11 },
  checkbox: { width: 22, height: 22, borderRadius: 7, borderWidth: 1.5, borderColor: palette.textMuted, alignItems: 'center', justifyContent: 'center' },
  checkboxOn: { backgroundColor: palette.primary, borderColor: palette.primary },
  agreeText: { flex: 1, color: palette.text, fontSize: 13, fontWeight: '600' },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  listRowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.outline },
  listText: { flex: 1, color: palette.text, fontSize: 14 },
  hint: { color: palette.textMuted, fontSize: 12, lineHeight: 18, marginTop: 12 },
  doneContent: { justifyContent: 'center' },
  doneBadge: { width: 84, height: 84, borderRadius: 42, backgroundColor: palette.emerald, alignItems: 'center', justifyContent: 'center', marginBottom: 22 },
});
