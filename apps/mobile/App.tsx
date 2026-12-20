import { useWidgetSession } from './src/lib/widgets';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { useFonts } from 'expo-font';
import {
  ActivityIndicator,
  Animated,
  Easing,
  KeyboardAvoidingView,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import * as Notifications from 'expo-notifications';
import AdminDashboard from './src/screens/AdminDashboard';
import { ThemeProvider, useAppTheme } from './src/theme/ThemeContext';
import StaffDashboard from './src/screens/StaffDashboard';
import Onboarding from './src/screens/Onboarding';
import { StaffSessionProvider, useStaffSession } from './src/auth/StaffSession';
import { supabaseConfigError } from './src/lib/supabase';
import { registerNotificationCategories } from './src/lib/notificationActions';
import { refreshPushRegistration } from './src/lib/pushRegistration';
import Icon from './src/components/Icon';
import AdminBrandLogo from './src/components/AdminBrandLogo';
import { ConfirmationProvider } from './src/components/ThemedConfirmation';
import { usePlanFormTheme } from './src/theme/planFormTheme';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

function NativeApp() {
  const { status, profile, needsOnboarding, signIn, signOut, refreshOnboarding } = useStaffSession();
  const { mode, palette, toggleTheme } = useAppTheme();
  const form = usePlanFormTheme();
  const [fontsLoaded] = useFonts({
    ArchivoBlack: require('./assets/Archivo-Black.ttf'),
    InstrumentMedium: require('./assets/InstrumentSans-Medium.ttf'),
    LexendBold: require('./assets/Lexend-Bold.ttf'),
  });
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [signingIn, setSigningIn] = useState(false);
  const passwordInputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const loginLift = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const show = Keyboard.addListener(showEvent, (event) => {
      const lift = Platform.OS === 'android'
        ? Math.min(Math.max(event.endCoordinates.height * 0.4, 72), 155)
        : Math.min(event.endCoordinates.height * 0.12, 60);
      Animated.timing(loginLift, {
        toValue: -lift,
        duration: 460,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
    });
    const hide = Keyboard.addListener(hideEvent, () => {
      Animated.timing(loginLift, {
        toValue: 0,
        duration: 380,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
    });
    return () => { show.remove(); hide.remove(); };
  }, [loginLift]);

  useEffect(() => { void registerNotificationCategories().catch((cause) => console.warn('Could not register notification actions', cause)); }, []);

  // Re-register this phone for pushes after each sign-in (a fresh APK install gets a new token).
  const signedInId = status === 'signed-in' && profile && !needsOnboarding ? profile.id : null;
  useWidgetSession(signedInId, profile?.role, status === 'loading');
  useEffect(() => {
    if (!signedInId) return;
    void refreshPushRegistration().catch((cause) => console.warn('Could not refresh push registration', cause));
  }, [signedInId]);

  // A "terms updated" push received while the app is open shows the new terms straight away.
  useEffect(() => {
    const subscription = Notifications.addNotificationReceivedListener((notification) => {
      const data = notification.request.content.data as { event?: unknown } | undefined;
      if (data?.event === 'terms_updated') void refreshOnboarding().catch(() => undefined);
    });
    return () => subscription.remove();
  }, [refreshOnboarding]);

  if (status === 'loading') {
    return <View style={[styles.loading, { backgroundColor: palette.bg }]}>
      <StatusBar barStyle={mode === 'dark' ? 'light-content' : 'dark-content'} />
      <ActivityIndicator accessibilityLabel="Loading account" color={form.save.backgroundColor} />
    </View>;
  }

  if (status === 'signed-in' && profile) {
    if (needsOnboarding) return <Onboarding />;
    return profile.role === 'admin'
      ? <AdminDashboard employeeName={profile.name} onSignOut={signOut} />
      : <StaffDashboard employeeName={profile.name} onSignOut={signOut} />;
  }

  const submit = async () => {
    if (signingIn) return;
    if (supabaseConfigError) { setError(supabaseConfigError); return; }
    if (!email.trim() || !password) { setError('Enter your email and password.'); return; }
    setError('');
    setSigningIn(true);
    try {
      await signIn(email.trim(), password);
      setPassword('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to sign in. Please try again.');
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: palette.bg }]} edges={['top', 'bottom']}>
      <StatusBar barStyle={mode === 'dark' ? 'light-content' : 'dark-content'} />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.loginContent} keyboardShouldPersistTaps="handled">
          <Pressable accessibilityRole="button" accessibilityLabel={mode === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            hitSlop={11} onPress={toggleTheme} style={({ pressed }) => [styles.themeToggle, pressed && styles.pressed]}>
            <Icon name={mode === 'dark' ? 'sun' : 'moon'} size={23} color={palette.text} />
          </Pressable>

          <Animated.View style={[styles.signIn, styles.signInAnimated, { transform: [{ translateY: loginLift }] }]}>
            <AdminBrandLogo large style={styles.signInLogo} />
            <Text accessibilityRole="header" style={[styles.title, { color: palette.text }, fontsLoaded && styles.archivo]}>Welcome back</Text>
            <Text style={[styles.subtitle, { color: palette.textMuted }, fontsLoaded && styles.instrument]}>Sign in with your staff or admin account.</Text>
            <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.outline }]}>
              <Text style={[form.label, fontsLoaded && styles.instrument]}>Email</Text>
              <TextInput
                accessibilityLabel="Email"
                autoCapitalize="none"
                autoComplete="email"
                autoCorrect={false}
                keyboardType="email-address"
                keyboardAppearance={mode}
                editable={!signingIn}
                onChangeText={setEmail}
                onSubmitEditing={() => passwordInputRef.current?.focus()}
                placeholder="you@qureocity.com"
                placeholderTextColor={palette.textMuted}
                returnKeyType="next"
                style={[form.input, styles.input, { backgroundColor: palette.surfaceLow }, fontsLoaded && styles.instrument]}
                value={email}
              />
              <Text style={[form.label, styles.passwordLabel, fontsLoaded && styles.instrument]}>Password</Text>
              <View style={[styles.passwordRow, { backgroundColor: palette.surfaceLow, borderColor: palette.outline }]}>
                <TextInput
                  ref={passwordInputRef}
                  accessibilityLabel="Password"
                  autoCapitalize="none"
                  autoComplete="password"
                  keyboardAppearance={mode}
                  editable={!signingIn}
                  onChangeText={setPassword}
                  onSubmitEditing={() => void submit()}
                  placeholder="Enter your password"
                  placeholderTextColor={palette.textMuted}
                  returnKeyType="go"
                  secureTextEntry={!showPassword}
                  style={[styles.passwordInput, { color: palette.text }, fontsLoaded && styles.instrument]}
                  value={password}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
                  onPress={() => setShowPassword((value) => !value)}
                  style={styles.passwordToggle}
                >
                  <Text style={[styles.passwordToggleText, { color: palette.primary }, fontsLoaded && styles.instrument]}>
                    {showPassword ? 'Hide' : 'Show'}
                  </Text>
                </Pressable>
              </View>
              {error ? (
                <View accessibilityRole="alert" style={[styles.errorBanner, { backgroundColor: palette.crimsonBg }]}>
                  <Text style={[styles.error, { color: palette.crimson }, fontsLoaded && styles.instrument]}>{error}</Text>
                </View>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: signingIn, busy: signingIn }}
                disabled={signingIn}
                onPress={() => void submit()}
                style={({ pressed }) => [form.save, styles.button, pressed && styles.pressed, signingIn && styles.disabled]}
              >
                {signingIn ? <ActivityIndicator color={form.saveText.color} /> : <Text style={[form.saveText, styles.buttonText, fontsLoaded && styles.instrument]}>Sign in</Text>}
              </Pressable>
            </View>
          </Animated.View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <StaffSessionProvider>
        <ThemeProvider><ConfirmationProvider><NativeApp /></ConfirmationProvider></ThemeProvider>
      </StaffSessionProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  loginContent: { flexGrow: 1, paddingHorizontal: 22, paddingVertical: 16, maxWidth: 480, width: '100%', alignSelf: 'center' },
  themeToggle: { alignSelf: 'flex-end' },
  signIn: { flexGrow: 1, justifyContent: 'center', paddingVertical: 26 },
  signInAnimated: { width: '100%' },
  signInLogo: { alignSelf: 'center', marginBottom: 15 },
  title: { fontSize: 32, fontWeight: '900', textAlign: 'center' },
  subtitle: { fontSize: 15, lineHeight: 22, marginTop: 8, textAlign: 'center' },
  card: { marginTop: 20, borderRadius: 24, borderWidth: 1, padding: 18 },
  input: { minHeight: 50 },
  passwordLabel: { marginTop: 14 },
  passwordRow: { minHeight: 50, borderRadius: 14, borderWidth: 1, flexDirection: 'row', alignItems: 'center', paddingLeft: 12, paddingRight: 4 },
  passwordInput: { flex: 1, minWidth: 0, fontSize: 15, paddingVertical: 12 },
  passwordToggle: { minWidth: 54, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  passwordToggleText: { fontSize: 13, fontWeight: '600' },
  errorBanner: { borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, marginTop: 14 },
  error: { fontSize: 12, lineHeight: 17, fontWeight: '600' },
  button: { minHeight: 52, marginTop: 20 },
  buttonText: { fontSize: 15, fontWeight: '700' },
  archivo: { fontFamily: 'ArchivoBlack', fontWeight: 'normal' },
  instrument: { fontFamily: 'InstrumentMedium', fontWeight: 'normal' },
  pressed: { opacity: 0.84 },
  disabled: { opacity: 0.65 },
});
