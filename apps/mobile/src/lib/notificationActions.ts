import * as Notifications from 'expo-notifications';
import { Linking, Platform } from 'react-native';
import { supabase } from './supabase';

export const NOTIFICATION_ACTIONS = {
  viewDailyLog: 'view_daily_log',
  message: 'message_customer',
  extend30: 'extend_30',
  extend60: 'extend_60',
} as const;

export const NOTIFICATION_CATEGORIES = {
  checkoutAdmin: 'qcity_checkout_admin',
  sessionExtend: 'qcity_session_extend',
} as const;

export const MESSAGE_CHANNEL_KEY = 'qureocity.notification-message-channel';
export type MessageChannel = 'whatsapp' | 'sms';

export async function registerNotificationCategories() {
  await Promise.all([
    Notifications.setNotificationCategoryAsync(NOTIFICATION_CATEGORIES.checkoutAdmin, [
      { identifier: NOTIFICATION_ACTIONS.viewDailyLog, buttonTitle: 'View daily log', options: { opensAppToForeground: true } },
    ]),
    Notifications.setNotificationCategoryAsync(NOTIFICATION_CATEGORIES.sessionExtend, [
      { identifier: NOTIFICATION_ACTIONS.extend30, buttonTitle: '+30 min', options: { opensAppToForeground: true } },
      { identifier: NOTIFICATION_ACTIONS.extend60, buttonTitle: '+1 hour', options: { opensAppToForeground: true } },
    ]),
  ]);
}

export async function extendSessionTime(sessionId: string, minutes: 30 | 60) {
  const { data, error } = await supabase.rpc('staff_extend_walkin_session', { p_session_id: sessionId, p_minutes: minutes });
  if (error) throw error;
  return data as { ok?: boolean; added_minutes?: number; end_time?: string } | null;
}

export async function openCustomerMessage(phone: string, message: string, channel: MessageChannel) {
  const digits = phone.replace(/\D/g, '');
  const whatsappNumber = digits.length === 10 ? `91${digits}` : digits;
  const smsNumber = phone.replace(/[^\d+]/g, '');
  const url = channel === 'whatsapp'
    ? `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(message)}`
    : Platform.OS === 'ios'
      ? `sms:${smsNumber}&body=${encodeURIComponent(message)}`
      : `sms:${smsNumber}?body=${encodeURIComponent(message)}`;
  await Linking.openURL(url);
}
