import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { supabase } from './supabase';
import { registerNotificationCategories } from './notificationActions';

export const PUSH_TOKEN_KEY = 'qureocity.mobile-push-token';
/** Set when someone turns this phone off in Settings, so the app doesn't quietly turn it back on. */
export const PUSH_OPT_OUT_KEY = 'qureocity.mobile-push-opt-out';

/**
 * Asks for notification permission, creates the Android channel, and saves
 * this phone's Expo push token against the signed-in employee.
 * Shared by onboarding and Settings so both register devices the same way.
 */
/** Android drops notifications sent to a channel that doesn't exist yet, so local alerts make sure it's there first. */
export async function ensureAlertChannel() {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync('staff-updates', {
    name: 'Staff updates',
    importance: Notifications.AndroidImportance.HIGH,
    vibrationPattern: [0, 250, 250, 250],
    lightColor: '#7A558C',
  });
}

export async function registerThisDeviceForPush(): Promise<string> {
  await ensureAlertChannel();
  const permission = await Notifications.getPermissionsAsync();
  const granted = permission.granted || (await Notifications.requestPermissionsAsync()).granted;
  if (!granted) throw new Error('Allow notifications in your phone settings to enable alerts.');
  // Action buttons are optional. A category failure must not block push delivery.
  try {
    await registerNotificationCategories();
  } catch (cause) {
    console.warn('Could not register notification actions', cause);
  }
  const projectId = Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;
  if (typeof projectId !== 'string' || !projectId) throw new Error('The Expo project ID is missing from the app configuration.');
  const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
  const { error } = await supabase.rpc('mobile_push_register_device', {
    p_token: token,
    p_platform: Platform.OS,
    p_device_label: Platform.OS === 'android' ? 'Android app' : 'iOS app',
  });
  if (error) throw error;
  await SecureStore.setItemAsync(PUSH_TOKEN_KEY, token);
  await SecureStore.deleteItemAsync(PUSH_OPT_OUT_KEY).catch(() => undefined);
  return token;
}

/**
 * Runs after every sign-in. A new install (or a reinstalled APK) gets a new
 * push token, so register it again without anyone opening Settings. Skipped if
 * this phone was turned off in Settings or notifications were denied.
 */
export async function refreshPushRegistration() {
  const optedOut = await SecureStore.getItemAsync(PUSH_OPT_OUT_KEY).catch(() => null);
  if (optedOut) return;
  const permission = await Notifications.getPermissionsAsync();
  if (!permission.granted && !(permission.status === 'undetermined' && permission.canAskAgain)) return;
  await registerThisDeviceForPush();
}
