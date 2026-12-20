import { useCallback, useEffect, useState } from 'react';
import { AppState, Pressable, Text, View } from 'react-native';
import { supabase } from '../lib/supabase';
import { useAppTheme } from '../theme/ThemeContext';
import Icon from './Icon';

type AlertRow = { id: string; title: string; body: string; read_at: string | null; created_at: string };

export function useStaffAlerts(employeeId?: string) {
  const [rows, setRows] = useState<AlertRow[]>([]);
  const [unread, setUnread] = useState(0);
  const [registrationNeedsAttention, setRegistrationNeedsAttention] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    if (!employeeId) return;
    const [alerts, count, registration] = await Promise.all([
      supabase.from('employee_notifications').select('id,title,body,read_at,created_at').eq('user_id', employeeId)
        .eq('category', 'admin').order('created_at', { ascending: false }).limit(30),
      supabase.from('employee_notifications').select('id', { count: 'exact', head: true }).eq('user_id', employeeId)
        .eq('category', 'admin').is('read_at', null),
      supabase.from('staff_registrations').select('status').eq('employee_id', employeeId).maybeSingle(),
    ]);
    if (!alerts.error) setRows(alerts.data as AlertRow[]);
    if (!count.error) setUnread(count.count ?? 0);
    if (!registration.error) setRegistrationNeedsAttention(!registration.data || ['draft', 'changes_requested'].includes(registration.data.status));
    setError(alerts.error?.message ?? count.error?.message ?? '');
    setLoaded(true);
  }, [employeeId]);

  useEffect(() => {
    if (!employeeId) return;
    void load();
    const channel = supabase.channel('staff-alerts-' + employeeId)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'employee_notifications', filter: 'user_id=eq.' + employeeId }, () => void load())
      .subscribe();
    const foreground = AppState.addEventListener('change', state => { if (state === 'active') void load(); });
    const timer = setInterval(() => { if (AppState.currentState === 'active') void load(); }, 45000);
    return () => {
      clearInterval(timer);
      foreground.remove();
      void supabase.removeChannel(channel);
    };
  }, [load, employeeId]);

  const markRead = async (id: string) => {
    const result = await supabase.rpc('employee_notification_mark_read', { p_id: id });
    if (result.error) setError(result.error.message);
    else await load();
  };

  return { rows, unread, registrationNeedsAttention, loaded, error, load, markRead };
}

export default function StaffAlerts({ alerts, fontsLoaded }: { alerts: ReturnType<typeof useStaffAlerts>; fontsLoaded: boolean }) {
  const { palette } = useAppTheme();
  const font = fontsLoaded ? { fontFamily: 'InstrumentMedium' } : {};
  return <View style={{ gap: 8 }}>
    {alerts.error ? <Pressable accessibilityRole="button" onPress={() => void alerts.load()}>
      <Text accessibilityRole="alert" style={{ ...font, color: palette.crimson }}>Couldn’t load alerts. Tap to retry.</Text>
    </Pressable> : null}
    {alerts.loaded && !alerts.rows.length && !alerts.error ? <Text style={{ ...font, color: palette.textMuted }}>No recent admin alerts.</Text> : null}
    {alerts.rows.map(row => (
      <View key={row.id} style={{ flexDirection: 'row', gap: 12, padding: 13, borderRadius: 18, borderWidth: 1, borderColor: palette.outline, backgroundColor: palette.surface }}>
        <View style={{ width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: row.read_at ? palette.surfaceHigh : palette.purpleBg }}>
          <Icon name="bell" size={16} color={row.read_at ? palette.textMuted : palette.primary} />
        </View>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={{ ...font, color: palette.text, fontSize: 15, fontWeight: fontsLoaded ? 'normal' : '700' }}>{row.title}</Text>
          <Text style={{ ...font, color: palette.textMuted, fontSize: 13 }}>{row.body}</Text>
          <Text style={{ ...font, color: palette.textMuted, fontSize: 11 }}>{new Date(row.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}</Text>
          {!row.read_at ? <Pressable accessibilityRole="button" onPress={() => void alerts.markRead(row.id)} hitSlop={6}>
            <Text style={{ ...font, color: palette.primary, fontSize: 13, paddingVertical: 5 }}>Mark as read</Text>
          </Pressable> : null}
        </View>
      </View>
    ))}
  </View>;
}
