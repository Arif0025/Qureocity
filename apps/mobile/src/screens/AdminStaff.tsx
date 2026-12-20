import StaffPayroll from '../components/StaffPayroll';
import { StaffRegistrationDetails } from '../components/StaffRegistration';
import { ConfirmationLayer, useConfirmation } from '../components/ThemedConfirmation';
import { useFonts } from 'expo-font';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Animated, Easing, KeyboardAvoidingView, Modal, PanResponder, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { supabase } from '../lib/supabase';
import { dateInputProps } from '../lib/dateInput';
import { useAppTheme, type StitchPalette } from '../theme/ThemeContext';
import { usePlanFormTheme } from '../theme/planFormTheme';
import Icon from '../components/Icon';
import StaggeredEntrance from '../components/StaggeredEntrance';
import { AutoHeight, FadeSwap, PopIn } from '../components/Motion';
import { useDropdownAnimation } from '../components/useDropdownAnimation';
type Employee = { id: string; name: string; role: 'admin' | 'staff'; salary_type: 'monthly' | 'hourly' | null; salary_rate: number | null; paused_at?: string | null; joining_date?: string | null };
type Shift = { created_at: string; id: string; employee_id: string; start_time: string; end_time: string; notes: string | null };
type TeamStatus = { employee_id: string; status: 'present' | 'left' | 'absent' | 'off'; punch_in: string | null; punch_out: string | null; shift_start: string | null; shift_end: string | null };
type ShiftWindow = { start_time: string | null; end_time: string | null; effective_from: string };
type Attendance = { id: string; punch_in: string; punch_out: string | null; auto_punched_out?: boolean };
const staffDateFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });
function staffDate(date: Date) {
  const parts = Object.fromEntries(staffDateFormat.formatToParts(date).map(part => [part.type, part.value]));
  return parts.year + '-' + parts.month + '-' + parts.day;
}
const today = () => staffDate(new Date());
const attendanceDay = (value: string) => staffDate(new Date(value));
const staffClockFormat = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const call = async (body: Record<string, unknown>) => {
  const { data, error } = await supabase.functions.invoke('admin-manage-employee', { body });
  if (error) throw new Error(error.message);
  if (data?.error) throw new Error(data.error);
  return data as Record<string, unknown>;
};
export default function AdminStaff({ initialEmployeeId, onNotify, onBackToDailyLog }: {
  initialEmployeeId?: string;
  onNotify: (id: string, name: string) => void;
  onBackToDailyLog?: () => void;
}) {
  const { confirm, dismissConfirmation } = useConfirmation();
  const { palette } = useAppTheme();
  const form = usePlanFormTheme();
  const { C, styles, screenLayout } = useMemo(() => makeStyles(palette), [palette]);
  const [fontsLoaded] = useFonts({ LexendBold: require('../../assets/Lexend-Bold.ttf'), InstrumentMedium: require('../../assets/InstrumentSans-Medium.ttf'), ArchivoBlack: require('../../assets/Archivo-Black.ttf') });
  const headline = fontsLoaded ? styles.lexend : null;
  const [team, setTeam] = useState<Record<string, TeamStatus>>({});
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsMounted, setSettingsMounted] = useState(false);
  const [settingsBodyHeight, setSettingsBodyHeight] = useState(0);
  const settingsProgress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (settingsOpen) setSettingsMounted(true);
    const animation = Animated.timing(settingsProgress, {
      toValue: settingsOpen ? 1 : 0,
      duration: 240,
      easing: settingsOpen ? Easing.out(Easing.cubic) : Easing.in(Easing.cubic),
      useNativeDriver: false,
    });
    animation.start(({ finished }) => {
      if (finished && !settingsOpen) setSettingsMounted(false);
    });
    return () => animation.stop();
  }, [settingsOpen, settingsProgress]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const roster = useMemo(() => [...employees].sort((a, b) =>
    Number(Boolean(a.paused_at)) - Number(Boolean(b.paused_at)) || a.role.localeCompare(b.role) || a.name.localeCompare(b.name),
  ), [employees]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [onDuty, setOnDuty] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<Employee | null>(null);
  const [saving, setSaving] = useState(false);
  const [salaryVisible, setSalaryVisible] = useState(false);
  const [shiftVisible, setShiftVisible] = useState(false);
  const [staffMenuOpen, setStaffMenuOpen] = useState(false);
  const [registrationFor, setRegistrationFor] = useState<{ id: string; name: string } | null>(null);
  const staffMenuAnimation = useDropdownAnimation(staffMenuOpen);
  const [salaryType, setSalaryType] = useState<'monthly' | 'hourly'>('monthly');
  const [salaryRate, setSalaryRate] = useState('');
  const [attendance, setAttendance] = useState<Attendance[]>([]);
  const revealedAttendanceMonths = useRef(new Set<string>()).current;
  const [salaryMonth, setSalaryMonth] = useState(`${today().slice(0,7)}-01`);
  const [addEmployeeOpen, setAddEmployeeOpen] = useState(false);
  const [confirmPunchDelete, setConfirmPunchDelete] = useState(false);
  const [punchChoices, setPunchChoices] = useState<Attendance[]>([]);
  const [editingAttendance, setEditingAttendance] = useState<Attendance | null>(null);
  const [editDate, setEditDate] = useState(''); const [editIn, setEditIn] = useState(''); const [editOut, setEditOut] = useState('');
  const [varianceMinutes, setVarianceMinutes] = useState('30');
  const [autoPunchOutTime, setAutoPunchOutTime] = useState('21:30');
  const [name, setName] = useState(''); const [email, setEmail] = useState(''); const [role, setRole] = useState<'staff'|'admin'>('staff');
  const [shiftStart, setShiftStart] = useState('09:00'); const [shiftEnd, setShiftEnd] = useState('18:00'); const [shiftNotes, setShiftNotes] = useState('');
  const load = useCallback(async () => {
    setLoading(true); setError('');
    const [staffResult, shiftResult, dutyResult, settingsResult, teamResult] = await Promise.all([
      supabase.from('employees').select('id,name,role,salary_type,salary_rate,paused_at,joining_date').order('name')
        .then(result => result.error?.code === '42703'
          ? supabase.from('employees').select('id,name,role,salary_type,salary_rate').order('name') : result),
      supabase.from('shifts').select('id,employee_id,start_time,end_time,notes,created_at').limit(100),
      supabase.from('attendance_logs').select('employee_id').is('punch_out', null),
      supabase.from('app_settings').select('attendance_variance_threshold_mins,auto_punch_out_time').eq('id', true).maybeSingle(),
      supabase.rpc('dashboard_list_team_on_day', { p_day: today() }),
    ]);
    const issue = staffResult.error ?? shiftResult.error ?? dutyResult.error ?? settingsResult.error;
    if (issue) setError(issue.message);
    if (!staffResult.error) setEmployees((staffResult.data ?? []) as Employee[]);
    if (!issue) {
      setShifts((shiftResult.data ?? []) as Shift[]);
      setOnDuty(new Set((dutyResult.data ?? []).map((row) => row.employee_id)));
      if (settingsResult.data?.attendance_variance_threshold_mins != null) setVarianceMinutes(String(settingsResult.data.attendance_variance_threshold_mins));
      if (settingsResult.data?.auto_punch_out_time) setAutoPunchOutTime(String(settingsResult.data.auto_punch_out_time).slice(0,5));
    }
    if (!teamResult.error) setTeam(Object.fromEntries(((teamResult.data ?? []) as TeamStatus[]).map(row => [row.employee_id, row])));
    setLoading(false);
  }, []);
  useEffect(() => { void load(); }, [load]);
  const action = async (body: Record<string, unknown>) => {
    setSaving(true); setError('');
    try { const result = await call(body); await load(); return result; }
    catch (e) { setError(e instanceof Error ? e.message : 'Action failed.'); return null; }
    finally { setSaving(false); }
  };
  const saveStaffSettings = async () => {
    const variance = Number(varianceMinutes);
    if (!Number.isInteger(variance) || variance < 0 || !/^\d{2}:\d{2}$/.test(autoPunchOutTime)) { setError('Check the attendance threshold and auto punch-out time.'); return false; }
    setSaving(true); setError('');
    const { error: settingsError } = await supabase.from('app_settings').update({ attendance_variance_threshold_mins: variance, auto_punch_out_time: autoPunchOutTime }).eq('id', true);
    setSaving(false); if (settingsError) { setError(settingsError.message); return false; }
    return true;
  };
  const addEmployee = async () => {
    if (!name.trim() || !email.trim()) { setError('Enter an employee name and email.'); return; }
    const result = await action({ action: 'create', name: name.trim(), email: email.trim(), role });
    if (result) { setName(''); setEmail(''); setAddEmployeeOpen(false); Alert.alert('Employee created', `Temporary password:\n${String(result.temporaryPassword)}\n\nShare it securely and ask them to change it after signing in.`); }
  };
  const saveShift = async () => {
    if (!selected || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(shiftStart) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(shiftEnd) || shiftEnd <= shiftStart) { setError('Enter a shift end time later than the start.'); return; }
    setSaving(true); setError('');
    const result = await supabase.from('shifts').upsert({ employee_id: selected.id, start_time: shiftStart, end_time: shiftEnd, notes: shiftNotes.trim() || null }, { onConflict: 'employee_id' });
    if (result.error) setError(result.error.message); else { setShiftVisible(false); await load(); }
    setSaving(false);
  };
  const dutyAction = async (employee: Employee, start: boolean) => {
    confirm(start ? 'Punch employee in?' : 'Punch employee out?', `${employee.name} · ${start ? 'Start attendance now' : 'End the open attendance record'}`, [
      { text: 'Cancel', style: 'cancel' }, { text: start ? 'Punch in' : 'Punch out', onPress: async () => {
        setSaving(true); const { error: rpcError } = await supabase.rpc(start ? 'admin_force_punch_in' : 'admin_force_punch_out', { p_employee_id: employee.id });
        setSaving(false); if (rpcError) setError(rpcError.message); else { await loadAttendance(employee.id); await load(); }
      } },
    ]);
  };
  const editRate = (employee: Employee) => {
    setError('');
    setSalaryType(employee.salary_type ?? 'monthly');
    setSalaryRate(employee.salary_rate == null ? '' : String(employee.salary_rate));
    setSalaryVisible(true);
  };
  const manage = (employee: Employee, kind: 'remove' | 'reset_password') => {
    const removing = kind === 'remove';
    confirm(removing ? 'Remove staff?' : 'Reset password?',
      removing ? 'Remove ' + employee.name + ' and revoke their sign-in?' : 'Create a new temporary password for ' + employee.name + '?',
      [{ text: 'Cancel', style: 'cancel' }, { text: 'Continue', style: removing ? 'destructive' : 'default', onPress: async () => {
        const result = await action({ action: kind, employeeId: employee.id });
        if (result && removing) setSelected(null);
        else if (result) Alert.alert('Temporary password', String(result.temporaryPassword));
      } }]);
  };
  const toggleStaffPause = (employee: Employee) => {
    const pause = !employee.paused_at;
    const actionLabel = pause ? 'Pause' : 'Unpause';
    confirm(actionLabel + ' staff member?', pause
      ? employee.name + ' will move to Paused staff. Attendance and account records will be kept.'
      : employee.name + ' will return to the active staff roster.', [
      { text: 'Cancel', style: 'cancel' },
      { text: actionLabel, onPress: async () => {
        setError('');
        setSaving(true);
        try {
          const { data, error: pauseError } = await supabase.rpc('admin_set_staff_paused', {
            p_employee_id: employee.id, p_paused: pause,
          });
          if (pauseError) throw pauseError;
          const pausedAt = typeof data === 'string' ? data : null;
          setEmployees(current => current.map(row => row.id === employee.id ? { ...row, paused_at: pausedAt } : row));
          setSelected(current => current?.id === employee.id ? { ...current, paused_at: pausedAt } : current);
          await load();
        } catch (cause) {
          setError((cause as { message?: string })?.message ?? 'Could not update the staff roster.');
        } finally {
          setSaving(false);
        }
      } },
    ]);
  };
  const shiftsFor = (id: string) => shifts.filter((shift) => shift.employee_id === id);
  const loadAttendance = async (employeeId: string) => {
    const { data, error: loadError } = await supabase.from('attendance_logs').select('id,punch_in,punch_out,auto_punched_out').eq('employee_id', employeeId).order('punch_in', { ascending: false }).limit(60);
    if (loadError) setError(loadError.message); else setAttendance((data ?? []) as Attendance[]);
  };
  const { width: staffPageWidth } = useWindowDimensions();
  const staffSlide = useRef(new Animated.Value(0)).current;
  const staffChanging = useRef(false);
  const touchStartedInCalendar = useRef(false);
  const staffTouch = useRef<{ x: number; y: number } | null>(null);
  const openedEmployeeSeed = useRef<string | undefined>(undefined);
  const selectEmployee = (employee: Employee) => {
    const assigned = shiftsFor(employee.id)[0];
    setShiftStart(assigned?.start_time.slice(0, 5) ?? '09:00');
    setShiftEnd(assigned?.end_time.slice(0, 5) ?? '18:00');
    setShiftNotes(assigned?.notes ?? '');
    setStaffMenuOpen(false);
    setSelected(employee);
    setSalaryMonth(today().slice(0, 7) + '-01');
    void loadAttendance(employee.id);
  };
  const changeStaff = (dx: number, dy: number) => {
    if (!selected || touchStartedInCalendar.current || staffChanging.current || staffMenuOpen
      || Math.abs(dx) < 45 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    const index = roster.findIndex(employee => employee.id === selected.id);
    const next = roster[index + (dx < 0 ? 1 : -1)];
    if (!next) { Animated.spring(staffSlide, { toValue: 0, useNativeDriver: false }).start(); return; }
    staffChanging.current = true;
    Animated.timing(staffSlide, {
      toValue: dx < 0 ? -staffPageWidth : staffPageWidth,
      duration: 280, easing: Easing.out(Easing.cubic), useNativeDriver: false,
    }).start(({ finished }) => {
      if (finished) selectEmployee(next);
      else staffChanging.current = false;
    });
  };
  useLayoutEffect(() => {
    staffSlide.setValue(0);
    staffChanging.current = false;
  }, [selected?.id, staffSlide]);
  const swipeStaff = PanResponder.create({
    onStartShouldSetPanResponderCapture: () => { touchStartedInCalendar.current = false; return false; },
    onMoveShouldSetPanResponderCapture: (_, gesture) => !touchStartedInCalendar.current && !staffChanging.current && !staffMenuOpen
      && Math.abs(gesture.dx) > 15 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.5,
    onPanResponderMove: (_, gesture) => {
      const index = roster.findIndex(employee => employee.id === selected?.id);
      const hasNext = Boolean(roster[index + (gesture.dx < 0 ? 1 : -1)]);
      staffSlide.setValue(Math.max(-staffPageWidth, Math.min(staffPageWidth, gesture.dx * (hasNext ? 1 : 0.2))));
    },
    onPanResponderTerminate: () => Animated.spring(staffSlide, { toValue: 0, useNativeDriver: false }).start(),
    onPanResponderRelease: (_, gesture) => {
      if (Math.abs(gesture.dx) < 45) Animated.spring(staffSlide, { toValue: 0, useNativeDriver: false }).start();
      else changeStaff(gesture.dx, gesture.dy);
    },
  });
  useEffect(() => {
    if (!initialEmployeeId || !employees.length || openedEmployeeSeed.current === initialEmployeeId) return;
    const employee = employees.find((row) => row.id === initialEmployeeId);
    if (!employee) return;
    openedEmployeeSeed.current = initialEmployeeId;
    selectEmployee(employee);
  }, [employees, initialEmployeeId]);
  const moveSalaryMonth = (offset: number) => {
    if (!selected) return;
    const [year, month] = salaryMonth.split('-').map(Number);
    const next = new Date(Date.UTC(year, month - 1 + offset, 1)).toISOString().slice(0,10);
    if (next <= `${today().slice(0,7)}-01`) setSalaryMonth(next);
  };
  const localParts = (iso: string) => {
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
    const time = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
    return { date, time };
  };
  const openAttendanceEdit = (row: Attendance) => {
    const start = localParts(row.punch_in);
    setError('');
    setConfirmPunchDelete(false);
    setEditDate(start.date);
    setEditIn(start.time);
    setEditOut(row.punch_out ? localParts(row.punch_out).time : '');
    setEditingAttendance(row);
  };
  const closePunchEditor = () => {
    if (saving) return;
    setEditingAttendance(null);
    setPunchChoices([]);
    setConfirmPunchDelete(false);
    setError('');
  };
  const refreshStaffAttendance = async (employeeId: string) => {
    setEditingAttendance(null);
    setPunchChoices([]);
    setConfirmPunchDelete(false);
    await loadAttendance(employeeId);
    await load();
  };
  const saveAttendance = async () => {
    if (!selected || !editingAttendance) return;
    const validTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
    const date = new Date(editDate + 'T12:00:00Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(editDate) || !Number.isFinite(date.getTime()) ||
      date.toISOString().slice(0, 10) !== editDate || !validTime.test(editIn) || (editOut && !validTime.test(editOut))) {
      setError('Enter a valid date and punch times.');
      return;
    }
    const overnight = editingAttendance.punch_out &&
      localParts(editingAttendance.punch_out).date > localParts(editingAttendance.punch_in).date;
    if (editOut && editOut <= editIn && !overnight) {
      setError('Punch-out must be after punch-in.');
      return;
    }
    const outDate = overnight && editOut <= editIn
      ? new Date(date.getTime() + 86_400_000).toISOString().slice(0, 10) : editDate;
    setError('');
    setSaving(true);
    const { error: saveError } = await supabase.rpc('admin_save_attendance_log', {
      p_employee_id: selected.id, p_log_id: editingAttendance.id,
      p_punch_in: `${editDate}T${editIn}:00+05:30`,
      p_punch_out: editOut ? `${outDate}T${editOut}:00+05:30` : null,
    });
    setSaving(false);
    if (saveError) setError(saveError.message);
    else await refreshStaffAttendance(selected.id);
  };
  const deleteAttendance = async (row: Attendance) => {
    if (!selected) return;
    setError('');
    setSaving(true);
    const { error: deleteError } = await supabase.rpc('admin_delete_attendance_log', {
      p_employee_id: selected.id, p_log_id: row.id,
    });
    setSaving(false);
    if (deleteError) setError(deleteError.message);
    else await refreshStaffAttendance(selected.id);
  };
  const renderStaffPage = (selected: Employee, preview: boolean) => <>
          <View style={[styles.modalHeader, screenLayout.modalHeader]}>
            <Pressable accessibilityLabel={onBackToDailyLog ? 'Back to Daily Log' : 'Back to staff'} accessibilityRole="button" onPress={() => {
              setStaffMenuOpen(false);
              if (onBackToDailyLog) onBackToDailyLog();
              else setSelected(null);
            }} hitSlop={8}>
              <Icon name="chevronLeft" size={24} color={C.ink} />
            </Pressable>
            <Text numberOfLines={1} style={[styles.staffDetailName, headline]}>{selected?.name}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Staff settings"
              accessibilityState={{ expanded: staffMenuOpen }} onPress={() => setStaffMenuOpen(open => !open)} hitSlop={12}>
              <View style={{ transform: [{ rotate: '90deg' }] }}><Icon name="more" size={22} color={C.ink} /></View>
            </Pressable>
          </View>
          {selected && !preview && staffMenuAnimation.visible ? <>
            <Pressable pointerEvents={staffMenuOpen ? 'auto' : 'none'} accessibilityLabel="Close staff settings"
              style={styles.staffMenuBackdrop} onPress={() => setStaffMenuOpen(false)} />
            <Animated.View pointerEvents={staffMenuOpen ? 'auto' : 'none'} accessibilityElementsHidden={!staffMenuOpen}
              importantForAccessibility={staffMenuOpen ? 'auto' : 'no-hide-descendants'} style={[styles.staffMenu, staffMenuAnimation.style]}>
              {([
                { title: 'Notify', icon: 'bell', action: () => onNotify(selected.id, selected.name) },
                ...(selected.role === 'staff' ? [{ title: 'Registration details', icon: 'document' as const, action: () => setRegistrationFor({ id: selected.id, name: selected.name }) }] : []),
                { title: 'Reset password', icon: 'resetPassword', action: () => manage(selected, 'reset_password') },
                ...(selected.role === 'staff' && selected.paused_at !== undefined ? [{
                  title: selected.paused_at ? 'Unpause staff' : 'Pause staff', icon: 'pause' as const,
                  action: () => toggleStaffPause(selected),
                }] : []),
                { title: 'Remove staff', icon: 'logout', action: () => manage(selected, 'remove') },
              ] as const).map(item => (
                <Pressable key={item.title} accessibilityRole="button" disabled={saving} style={styles.staffMenuItem}
                  onPress={() => { setStaffMenuOpen(false); item.action(); }}>
                  <Icon name={item.icon} size={18} color={item.title === 'Remove staff' ? palette.crimson : palette.text} />
                  <Text style={[styles.editorSecondaryText, { color: item.title === 'Remove staff' ? palette.crimson : palette.text }, fontsLoaded && styles.instrument]}>{item.title}</Text>
                </Pressable>
              ))}
            </Animated.View>
          </> : null}
          <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.detailContent} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
      {selected && <>
        <StaffAttendanceCalendar employeeId={selected.id} month={salaryMonth} palette={palette} fontsLoaded={fontsLoaded} onCalendarTouch={() => { touchStartedInCalendar.current = true; }}
          isPreview={preview} revealedMonths={revealedAttendanceMonths}
          joiningDate={selected.joining_date} todayStatus={team[selected.id]?.status} onDuty={onDuty.has(selected.id)}
          paused={Boolean(selected.paused_at)}
          onPunch={() => void dutyAction(selected, !onDuty.has(selected.id))}
          onEditShift={() => { setError(''); setShiftVisible(true); }}
          shift={shiftsFor(selected.id)[0]} refreshSignal={attendance} onEdit={openAttendanceEdit}
          varianceThreshold={varianceMinutes.trim() ? Number(varianceMinutes) : 30}
          onEditDay={rows => {
            setError('');
            if (rows.length === 1) openAttendanceEdit(rows[0]);
            else setPunchChoices(rows);
          }}
          onPrevious={() => moveSalaryMonth(-1)} onNext={() => moveSalaryMonth(1)} canAdvance={salaryMonth < today().slice(0, 7) + '-01'}
          renderSalary={() => <StaffPayroll key={selected.id} employeeId={selected.id} month={salaryMonth}
            revision={attendance} setupRevision={JSON.stringify([selected.salary_type, selected.salary_rate, shiftsFor(selected.id)[0]])}
            onJoiningDateChange={date => {
              setEmployees(current => current.map(employee => employee.id === selected.id ? { ...employee, joining_date: date } : employee));
              setSelected(current => current?.id === selected.id ? { ...current, joining_date: date } : current);
            }}
            onEditRate={() => editRate(selected)} />} />
        {error ? <Text accessibilityRole="alert" style={styles.errorText}>{error}</Text> : null}
      </>}
    </ScrollView>
  </>;
  return <View style={styles.root}>
    <ScrollView contentContainerStyle={styles.directoryContent} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
      <View style={styles.directoryHeading}>
        <View style={styles.directoryHeadingCopy}>
          <Text accessibilityRole="header" style={[styles.directoryTitle, headline]}>Staff</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Refresh staff roster" disabled={loading}
            onPress={() => void load()} hitSlop={6}>
            <Text style={[styles.directorySubtitle, fontsLoaded && styles.instrument]}>
              {loading && employees.length === 0 ? 'Loading team…' : employees.length + ' total · ' + onDuty.size + ' on site'}
            </Text>
          </Pressable>
        </View>
        <View style={styles.directoryActions}>
          <Pressable accessibilityRole="button" accessibilityLabel="Attendance settings"
            onPress={() => { setError(''); setSettingsOpen(true); }} style={styles.addEmployeeIcon}>
            <Icon name="settings" size={21} color={palette.text} />
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Add employee"
            onPress={() => { setError(''); setAddEmployeeOpen(true); }} style={styles.addEmployeeIcon}>
            <Icon name="plus" size={22} color={palette.text} />
          </Pressable>
        </View>
      </View>
      {error ? <Pressable onPress={() => setError('')} style={styles.error}><Text style={styles.errorText}>{error}</Text></Pressable> : null}
      {!loading && !error && roster.length === 0 ? <Text style={styles.directorySubtitle}>No employees yet.</Text> : null}
      {roster.map((employee, index) => {
        const row = team[employee.id];
        const assigned = shiftsFor(employee.id)[0];
        const now = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
        const status = employee.paused_at ? 'paused' : row?.status === 'absent' && row.shift_start && now < row.shift_start.slice(0, 5)
          ? 'scheduled' : row?.status ?? (onDuty.has(employee.id) ? 'present' : 'off');
        const statusStyles = {
          present: { label: 'On site', color: palette.emerald },
          left: { label: 'Left', color: palette.textMuted },
          absent: { label: 'Absent', color: palette.crimson },
          scheduled: { label: 'Scheduled', color: palette.primary },
          off: { label: 'Off duty', color: palette.textMuted },
          paused: { label: 'Paused', color: palette.textMuted },
        }[status];
        const subtitle = row?.punch_in
          ? clock(row.punch_in) + (row.punch_out ? ' – ' + clock(row.punch_out) : assigned ? ' – ' + assigned.end_time.slice(0, 5) : '')
          : assigned ? 'Shift ' + assigned.start_time.slice(0, 5) : employee.role === 'admin' ? 'Admin' : 'Off today';
        return (
          <StaggeredEntrance key={employee.id} index={index}>
          {roster[index - 1]?.role !== employee.role || Boolean(roster[index - 1]?.paused_at) !== Boolean(employee.paused_at) ? (
            <Text accessibilityRole="header" style={styles.groupLabel}>{employee.paused_at ? 'Paused staff' : employee.role === 'admin' ? 'Admins' : 'Employees'}</Text>
          ) : null}
          <Pressable accessibilityRole="button" style={styles.rosterRow}
            onPress={() => selectEmployee(employee)}>
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={[styles.rosterName, headline]}>{employee.name}</Text>
              <Text style={[styles.rosterMeta, fontsLoaded && styles.instrument]}>{subtitle}</Text>
            </View>
            <View style={styles.rosterStatusGroup}>
              <View style={[styles.rosterDot, { backgroundColor: statusStyles.color }]} />
              <Text style={[styles.rosterStatus, { color: statusStyles.color }, fontsLoaded && styles.instrument]}>{statusStyles.label}</Text>
            </View>
          </Pressable>
          </StaggeredEntrance>
        );
      })}
    </ScrollView>
    <Modal visible={settingsOpen} transparent animationType="fade" onRequestClose={() => { if (!saving) setSettingsOpen(false); }}>
      <KeyboardAvoidingView style={styles.salaryOverlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable accessible={false} style={StyleSheet.absoluteFill} disabled={saving} onPress={() => setSettingsOpen(false)} />
        {settingsOpen ? <PopIn style={styles.addEmployeePopup}>
          <View style={styles.addEmployeeHeader}>
            <Text accessibilityRole="header" style={[form.title, styles.addEmployeeTitle, headline]}>Attendance settings</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Close attendance settings" disabled={saving}
              onPress={() => setSettingsOpen(false)} style={styles.addEmployeeClose}>
              <Icon name="close" size={22} color={palette.text} />
            </Pressable>
          </View>
          <Text style={[styles.settingsIntro, fontsLoaded && styles.instrument]}>These apply to every staff member.</Text>
          {(() => {
            const minutes = Math.max(0, Number(varianceMinutes) || 0);
            const [hour, minute] = (/^\d{1,2}:\d{2}$/.test(autoPunchOutTime) ? autoPunchOutTime : '21:30').split(':').map(Number);
            const clock = new Date(Date.UTC(2000, 0, 1, hour, minute)).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'UTC' });
            const shiftClock = (delta: number) => {
              const total = ((hour * 60 + minute + delta) % 1440 + 1440) % 1440;
              setAutoPunchOutTime(`${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`);
            };
            const stepper = (label: string, value: string, onMinus: () => void, onPlus: () => void, minusDisabled = false) => (
              <View style={styles.settingsStepper}>
                <Pressable accessibilityRole="button" accessibilityLabel={`Decrease ${label}`} disabled={saving || minusDisabled} onPress={onMinus}
                  hitSlop={6} style={[styles.stepperButton, { borderColor: palette.outline }, minusDisabled && { opacity: 0.4 }]}>
                  <Text style={[styles.stepperSymbol, { color: palette.text }]}>−</Text>
                </Pressable>
                <Text accessibilityLiveRegion="polite" style={[styles.stepperValue, headline]}>{value}</Text>
                <Pressable accessibilityRole="button" accessibilityLabel={`Increase ${label}`} disabled={saving} onPress={onPlus}
                  hitSlop={6} style={[styles.stepperButton, { borderColor: palette.outline }]}>
                  <Text style={[styles.stepperSymbol, { color: palette.text }]}>+</Text>
                </Pressable>
              </View>
            );
            return <>
              <View style={styles.settingsRow}>
                <Text style={[styles.settingsRowTitle, fontsLoaded && styles.instrument]}>Late or early alert</Text>
                <Text style={[styles.settingsRowHint, fontsLoaded && styles.instrument]}>Flag a punch that is this far from the shift time.</Text>
                {stepper('alert minutes', `${minutes} min`, () => setVarianceMinutes(String(Math.max(0, minutes - 5))), () => setVarianceMinutes(String(Math.min(240, minutes + 5))), minutes <= 0)}
              </View>
              <View style={[styles.settingsRow, styles.settingsDivider, { borderTopColor: palette.outline }]}>
                <Text style={[styles.settingsRowTitle, fontsLoaded && styles.instrument]}>Automatic punch-out</Text>
                <Text style={[styles.settingsRowHint, fontsLoaded && styles.instrument]}>Anyone still punched in is signed out at this time (India time).</Text>
                {stepper('punch-out time', clock, () => shiftClock(-15), () => shiftClock(15))}
              </View>
            </>;
          })()}
          {error ? <Text accessibilityRole="alert" style={styles.errorText}>{error}</Text> : null}
          <View style={styles.settingsActions}>
            <Pressable accessibilityRole="button" disabled={saving} onPress={() => setSettingsOpen(false)} style={form.option}>
              <Text style={form.optionText}>Cancel</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={saving} onPress={() => void saveStaffSettings().then(ok => { if (ok) setSettingsOpen(false); })}
              style={[form.save, styles.settingsSave, saving && { opacity: 0.55 }]}>
              {saving ? <ActivityIndicator color="#161616" /> : <Text style={[form.saveText, { color: '#161616' }]}>Save</Text>}
            </Pressable>
          </View>
        </PopIn> : null}
      </KeyboardAvoidingView>
    </Modal>
    <Modal visible={addEmployeeOpen} transparent animationType="fade"
      onRequestClose={() => { if (!saving) setAddEmployeeOpen(false); }}>
      <KeyboardAvoidingView style={styles.salaryOverlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable accessible={false} style={StyleSheet.absoluteFill} disabled={saving} onPress={() => setAddEmployeeOpen(false)} />
        <View accessibilityViewIsModal style={styles.addEmployeePopup}>
          <View style={styles.addEmployeeHeader}>
            <Text accessibilityRole="header" style={[form.title, styles.addEmployeeTitle, headline]}>Add employee</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Close add employee" disabled={saving}
              onPress={() => setAddEmployeeOpen(false)} style={styles.addEmployeeClose}>
              <Icon name="close" size={22} color={palette.text} />
            </Pressable>
          </View>
          <ScrollView style={styles.addEmployeeFields} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <Text style={[form.label, fontsLoaded && styles.instrument]}>Full name</Text>
            <TextInput accessibilityLabel="Full name" value={name} onChangeText={setName} editable={!saving}
              autoComplete="name" placeholder="Full name" placeholderTextColor={palette.textMuted} keyboardAppearance={palette.mode}
              style={[form.input, fontsLoaded && styles.instrument]} />
            <Text style={[form.label, fontsLoaded && styles.instrument]}>Sign-in email</Text>
            <TextInput accessibilityLabel="Sign-in email" value={email} onChangeText={setEmail} editable={!saving}
              keyboardType="email-address" keyboardAppearance={palette.mode} autoCapitalize="none" autoCorrect={false} autoComplete="email"
              placeholder="name@example.com" placeholderTextColor={palette.textMuted} style={[form.input, fontsLoaded && styles.instrument]} />
            <Text style={[form.label, fontsLoaded && styles.instrument]}>Role</Text>
            <View style={styles.roleRow}>
              {(['staff', 'admin'] as const).map(item => <Pressable key={item} accessibilityRole="button" disabled={saving}
                accessibilityState={{ selected: role === item, disabled: saving }} onPress={() => setRole(item)}
                style={[form.option, styles.addEmployeeRole, role === item && form.selected]}>
                <Text style={[form.optionText, role === item && form.selectedText, fontsLoaded && styles.instrument]}>
                  {item === 'staff' ? 'Staff' : 'Admin'}
                </Text>
              </Pressable>)}
            </View>
            {error ? <Text accessibilityRole="alert" style={[styles.errorText, { color: palette.crimson }]}>{error}</Text> : null}
          </ScrollView>
          <Pressable accessibilityRole="button" disabled={saving} onPress={() => void addEmployee()}
            style={[form.save, styles.addEmployeeSave]}>
            {saving ? <ActivityIndicator color="#161616" /> :
              <Text style={[form.saveText, { color: '#161616' }]}>Create account</Text>}
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </Modal>
    <Modal visible={!!selected} animationType="fade" presentationStyle="fullScreen" onRequestClose={() => {
      if (dismissConfirmation()) return;
      setStaffMenuOpen(false);
      if (onBackToDailyLog) onBackToDailyLog();
      else setSelected(null);
    }}>
      <SafeAreaView edges={['top', 'bottom']} style={screenLayout.modalSafeArea}>
        <Animated.View {...swipeStaff.panHandlers}
          onTouchStart={({ nativeEvent }) => {
            staffTouch.current = nativeEvent.touches.length === 1 ? { x: nativeEvent.pageX, y: nativeEvent.pageY } : null;
          }}
          onTouchCancel={() => { staffTouch.current = null; }}
          onTouchEnd={({ nativeEvent }) => {
            const start = staffTouch.current;
            staffTouch.current = null;
            if (start) changeStaff(nativeEvent.pageX - start.x, nativeEvent.pageY - start.y);
          }}
          style={[styles.modalRoot, { overflow: 'hidden' }]}>
          {[-1, 0, 1].map(offset => {
            const index = roster.findIndex(employee => employee.id === selected?.id);
            const employee = offset === 0 ? selected : roster[index + offset];
            if (!employee) return null;
            return <Animated.View key={employee.id} pointerEvents={offset === 0 ? 'auto' : 'none'}
              accessibilityElementsHidden={offset !== 0} importantForAccessibility={offset === 0 ? 'auto' : 'no-hide-descendants'}
              style={[StyleSheet.absoluteFill, { backgroundColor: C.canvas, transform: [
                { translateX: Animated.add(staffSlide, offset * staffPageWidth) },
              ] }]}>
              {renderStaffPage(employee, offset !== 0)}
            </Animated.View>;
          })}
</Animated.View>
      {registrationFor ? <StaffRegistrationDetails employeeId={registrationFor.id} employeeName={registrationFor.name} onClose={() => setRegistrationFor(null)} /> : null}
      <ConfirmationLayer active={Boolean(selected)} />
    </SafeAreaView></Modal>
    <Modal visible={shiftVisible} transparent animationType="fade" onRequestClose={() => setShiftVisible(false)}>
      <View style={styles.salaryOverlay}>
        <Pressable accessibilityRole="button" accessibilityLabel="Dismiss editor" style={StyleSheet.absoluteFill} onPress={() => { if (!saving) { setShiftVisible(false); setError(''); } }} />
        <View style={styles.salaryCard}>
          <Text style={[styles.modalTitle, headline]}>Set standing shift</Text>
          <Text style={styles.hint}>Enter local time in 24-hour format.</Text>
          <View style={styles.actionRow}>
            <TextInput accessibilityLabel="Shift start" value={shiftStart} onChangeText={setShiftStart} placeholder="Start HH:MM" placeholderTextColor={C.muted} style={[styles.input, { flex: 1 }]} />
            <TextInput accessibilityLabel="Shift end" value={shiftEnd} onChangeText={setShiftEnd} placeholder="End HH:MM" placeholderTextColor={C.muted} style={[styles.input, { flex: 1 }]} />
          </View>
          <TextInput accessibilityLabel="Shift note" value={shiftNotes} onChangeText={setShiftNotes} placeholder="Shift note (optional)" placeholderTextColor={C.muted} style={styles.input} />
          {error ? <Text accessibilityRole="alert" style={styles.errorText}>{error}</Text> : null}
          <View style={styles.actionRow}>
            <Pressable accessibilityRole="button" onPress={() => setShiftVisible(false)} style={styles.outline}><Text style={styles.actionText}>Cancel</Text></Pressable>
            <Pressable accessibilityRole="button" disabled={saving} onPress={() => void saveShift()} style={[styles.primary, { flex: 1 }]}>
              <Text style={styles.primaryText}>{saving ? 'Saving…' : 'Save shift'}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
    <Modal visible={salaryVisible} transparent animationType="fade" onRequestClose={() => { if (!saving) { setSalaryVisible(false); setError(''); } }}>
      <View style={styles.salaryOverlay}>
        <Pressable accessibilityRole="button" accessibilityLabel="Dismiss editor" style={StyleSheet.absoluteFill} onPress={() => { if (!saving) { setSalaryVisible(false); setError(''); } }} />
        <View style={styles.editorCard}>
          <Text style={[styles.modalTitle, headline]}>Update salary rate</Text>
          <View style={styles.roleRow}>
            {(['monthly', 'hourly'] as const).map(value => (
              <Pressable key={value} accessibilityRole="button" accessibilityState={{ selected: salaryType === value }}
                onPress={() => setSalaryType(value)} style={[styles.roleButton, salaryType === value && styles.roleSelected]}>
                <Text style={[styles.roleText, salaryType === value && styles.roleTextSelected]}>{value}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.editorLabel}>Rate (₹)</Text>
          <TextInput accessibilityLabel="Rate in rupees" style={[styles.input, styles.editorInput]} value={salaryRate}
            onChangeText={setSalaryRate} keyboardType="decimal-pad" placeholder="Enter rate" placeholderTextColor={C.muted} />
          {error ? <Text accessibilityRole="alert" style={styles.errorText}>{error}</Text> : null}
          <View style={styles.actionRow}>
            <Pressable accessibilityRole="button" disabled={saving} onPress={() => { setSalaryVisible(false); setError(''); }}
              style={styles.editorSecondary}><Text style={styles.editorSecondaryText}>Cancel</Text></Pressable>
            <Pressable accessibilityRole="button" disabled={saving} style={styles.editorPrimary} onPress={async () => {
              const rate = Number(salaryRate);
              if (!selected || !salaryRate.trim() || !Number.isFinite(rate) || rate < 0) {
                setError('Enter a valid non-negative salary rate.');
                return;
              }
              const result = await action({ action: 'set_salary', employeeId: selected.id, salaryType, salaryRate: rate });
              if (result) {
                setSelected(current => current ? { ...current, salary_type: salaryType, salary_rate: rate } : current);
                setSalaryVisible(false);
              }
            }}><Text style={styles.editorPrimaryText}>{saving ? 'Saving…' : 'Save rate'}</Text></Pressable>
          </View>
        </View>
      </View>
    </Modal>
    <Modal visible={!!editingAttendance || punchChoices.length > 0} transparent animationType="fade" onRequestClose={closePunchEditor}>
      <View style={styles.salaryOverlay}>
        <Pressable accessibilityRole="button" accessibilityLabel="Dismiss editor" style={StyleSheet.absoluteFill} onPress={() => { closePunchEditor(); }} />
        <View style={styles.editorCard}>
          <Text style={[styles.modalTitle, headline]}>{confirmPunchDelete ? 'Delete punch?' : editingAttendance ? 'Edit punch times' : 'Select a punch'}</Text>
          {editingAttendance ? <>
            {confirmPunchDelete ? (
              <Text style={styles.editorLabel}>Remove the punch recorded at {clock(editingAttendance.punch_in)}?</Text>
            ) : <>
              <Text style={styles.editorLabel}>Date · India Standard Time</Text>
              <TextInput accessibilityLabel="Punch date, DD-MM-YYYY" style={[styles.input, styles.editorInput]}
                {...dateInputProps(editDate, setEditDate)} placeholderTextColor={C.muted} />
              <View style={styles.actionRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.editorLabel}>Punch in</Text>
                  <TextInput accessibilityLabel="Punch in time" style={[styles.input, styles.editorInput]} value={editIn}
                    onChangeText={setEditIn} placeholder="HH:MM" placeholderTextColor={C.muted} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.editorLabel}>Punch out</Text>
                  <TextInput accessibilityLabel="Punch out time" style={[styles.input, styles.editorInput]} value={editOut}
                    onChangeText={setEditOut} placeholder="Optional" placeholderTextColor={C.muted} />
                </View>
              </View>
              <Pressable accessibilityRole="button" disabled={saving} style={styles.deletePunch}
                onPress={() => { setError(''); setConfirmPunchDelete(true); }}>
                <Text style={styles.errorText}>Delete punch</Text>
              </Pressable>
            </>}
            {error ? <Text accessibilityRole="alert" style={styles.errorText}>{error}</Text> : null}
            <View style={styles.actionRow}>
              <Pressable accessibilityRole="button" disabled={saving} style={styles.editorSecondary} onPress={() => {
                if (confirmPunchDelete) { setError(''); setConfirmPunchDelete(false); }
                else if (punchChoices.length) { setError(''); setEditingAttendance(null); }
                else closePunchEditor();
              }}><Text style={styles.editorSecondaryText}>{punchChoices.length && !confirmPunchDelete ? 'Back' : 'Cancel'}</Text></Pressable>
              <Pressable accessibilityRole="button" disabled={saving}
                style={[styles.editorPrimary, confirmPunchDelete && styles.removeButton]}
                onPress={() => confirmPunchDelete ? void deleteAttendance(editingAttendance) : void saveAttendance()}>
                <Text style={confirmPunchDelete ? styles.errorText : styles.editorPrimaryText}>
                  {confirmPunchDelete ? (saving ? 'Deleting…' : 'Delete') : (saving ? 'Saving…' : 'Save changes')}
                </Text>
              </Pressable>
            </View>
          </> : <>
            <ScrollView style={{ maxHeight: 240 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              {punchChoices.map(log => (
                <Pressable key={log.id} accessibilityRole="button" style={styles.punchChoice} onPress={() => openAttendanceEdit(log)}>
                  <Text style={styles.editorSecondaryText}>{clock(log.punch_in)} – {log.punch_out ? clock(log.punch_out) : 'Active'}</Text>
                  <Icon name="chevronRight" size={16} color={C.muted} />
                </Pressable>
              ))}
            </ScrollView>
            <Pressable accessibilityRole="button" style={[styles.editorSecondary, { flex: 0 }]} onPress={closePunchEditor}>
              <Text style={styles.editorSecondaryText}>Cancel</Text>
            </Pressable>
          </>}
        </View>
      </View>
    </Modal>
  </View>;
}
function clock(value: string) {
  return new Date(value).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
}
function StaffAttendanceCalendar({ employeeId, month: requestedMonth, palette, onPrevious, onNext, canAdvance, joiningDate, todayStatus, onDuty, onPunch, onEditShift, refreshSignal, shift, renderSalary, onEdit, onEditDay, varianceThreshold, fontsLoaded, onCalendarTouch, isPreview, revealedMonths, paused }: {
  employeeId: string;
  month: string;
  palette: StitchPalette;
  onPrevious: () => void;
  onNext: () => void;
  canAdvance: boolean;
  joiningDate?: string | null;
  todayStatus?: TeamStatus['status'];
  onDuty: boolean;
  onPunch: () => void;
  onEditShift: () => void;
  refreshSignal: Attendance[];
  shift?: Shift;
  renderSalary: () => React.ReactNode;
  onEdit: (row: Attendance) => void;
  onEditDay: (rows: Attendance[]) => void;
  varianceThreshold: number;
  fontsLoaded: boolean;
  onCalendarTouch: () => void;
  isPreview: boolean;
  revealedMonths: Set<string>;
  paused: boolean;
}) {
  const [day, setDay] = useState(today());
  const [loadedEmployee, setLoadedEmployee] = useState<string | null>(null);
  const [loadedMonth, setLoadedMonth] = useState<string | null>(null);
  const [logs, setLogs] = useState<Attendance[]>([]);
  const [leave, setLeave] = useState<{ start_date: string; end_date: string; paid_dates: string[]; paid_shift_hours: number | null }[]>([]);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  // Shift history (migration 0155): each day is judged against the shift that applied that day.
  // null means the history is not available yet, so the current shift is used as before.
  const [shiftHistory, setShiftHistory] = useState<ShiftWindow[] | null>(null);
  const month = loadedMonth ?? requestedMonth;
  const first = new Date(month + 'T12:00:00Z');
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const calendarFirst = new Date(requestedMonth + 'T12:00:00Z');
  const calendarReady = loadedMonth === requestedMonth && loadedEmployee === employeeId;
  // Which way the day card slides when the month changes.
  const lastShownMonth = useRef(requestedMonth);
  const cardDirection = requestedMonth > lastShownMonth.current ? 1 : requestedMonth < lastShownMonth.current ? -1 : 0;
  useEffect(() => { if (calendarReady) lastShownMonth.current = requestedMonth; }, [calendarReady, requestedMonth]);
  const monthKey = employeeId + ':' + requestedMonth;
  const dateColorFade = useMemo(() => {
    const animate = !isPreview && !revealedMonths.has(monthKey);
    return { animate, opacity: new Animated.Value(animate ? 0 : 1), cardOpacity: new Animated.Value(animate ? 0 : 1) };
  }, [isPreview, monthKey, revealedMonths]);
  useLayoutEffect(() => {
    // A swipe preview already displays its colors. Mark it before it can become active.
    if (calendarReady && isPreview) revealedMonths.add(monthKey);
  }, [calendarReady, isPreview, monthKey, revealedMonths]);
  useEffect(() => {
    if (!calendarReady) return;
    revealedMonths.add(monthKey);
    if (!dateColorFade.animate) return;
    const transition = Animated.parallel([
      Animated.timing(dateColorFade.opacity, {
        toValue: 1, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true,
      }),
      Animated.timing(dateColorFade.cardOpacity, {
        toValue: 1, duration: 260, easing: Easing.out(Easing.quad), useNativeDriver: true,
      }),
    ]);
    transition.start();
    return () => transition.stop();
  }, [calendarReady, dateColorFade, monthKey, revealedMonths]);

  const dateKey = (value: number) => month.slice(0, 7) + '-' + String(value).padStart(2, '0');
  useEffect(() => {
    let active = true;
    setLoading(true);
    setFailed(false);
    const requestedFirst = new Date(requestedMonth + 'T12:00:00Z');
    const requestedLast = new Date(Date.UTC(requestedFirst.getUTCFullYear(), requestedFirst.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
    const next = new Date(Date.UTC(requestedFirst.getUTCFullYear(), requestedFirst.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
    void Promise.all([
      supabase.from('attendance_logs').select('id,punch_in,punch_out,auto_punched_out')
        .eq('employee_id', employeeId).gte('punch_in', requestedMonth + 'T00:00:00+05:30').lt('punch_in', next + 'T00:00:00+05:30').order('punch_in'),
      supabase.from('employee_leave_requests').select('start_date,end_date,paid_dates,paid_shift_hours').eq('employee_id', employeeId)
        .eq('status', 'approved').lte('start_date', requestedLast).gte('end_date', requestedMonth),
      supabase.from('employee_shift_history').select('start_time,end_time,effective_from')
        .eq('employee_id', employeeId).lte('effective_from', requestedLast).order('effective_from'),
    ]).then(([attendance, approvedLeave, history]) => {
      if (!active) return;
      setShiftHistory(history.error ? null : (history.data ?? []) as ShiftWindow[]);
      const issue = Boolean(attendance.error || approvedLeave.error);
      setFailed(issue);
      if (!issue) {
        setLoadedEmployee(employeeId);
        setLogs((attendance.data ?? []) as Attendance[]);
        setLeave(approvedLeave.data ?? []);
        setDay(current => current.startsWith(requestedMonth.slice(0, 7)) ? current
          : today().startsWith(requestedMonth.slice(0, 7)) ? today() : requestedMonth);
        setLoadedMonth(requestedMonth);
      }
    }).catch(() => {
      if (active) setFailed(true);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [employeeId, requestedMonth, refreshSignal, retry, shift?.start_time, shift?.end_time]);
  const { logsByDay, hoursByDay, openPunchDays } = useMemo(() => {
    const logsByDay = new Map<string, Attendance[]>();
    const hoursByDay = new Map<string, number>();
    const openPunchDays = new Set<string>();
    for (const log of logs) {
      const key = attendanceDay(log.punch_in);
      const entries = logsByDay.get(key);
      if (entries) entries.push(log);
      else logsByDay.set(key, [log]);
      if (log.punch_out) {
        const hours = Math.max(0, Date.parse(log.punch_out) - Date.parse(log.punch_in)) / 3_600_000;
        hoursByDay.set(key, (hoursByDay.get(key) ?? 0) + hours);
      } else {
        openPunchDays.add(key);
      }
    }
    return { logsByDay, hoursByDay, openPunchDays };
  }, [logs]);
  const currentEmployeeLoaded = loadedEmployee === employeeId;
  const selectedLogs = (currentEmployeeLoaded ? logsByDay.get(day) : undefined) ?? [];
  const hours = selectedLogs.reduce((sum, log) => {
    const end = log.punch_out ? Date.parse(log.punch_out) : Date.now();
    return sum + Math.max(0, end - Date.parse(log.punch_in)) / 3_600_000;
  }, 0);
  const currentDate = today();
  const now = staffClockFormat.format(new Date());
  const isOpen = (value: string) => new Date(value + 'T12:00:00Z').getUTCDay() !== 2;
  const effectiveDay = joiningDate ?? (shift?.created_at ? attendanceDay(shift.created_at) : null);
  const minutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
  // The shift that applied on a given day, or null when no shift was scheduled that day.
  const shiftOn = (value: string): { start_time: string; end_time: string } | null => {
    if (joiningDate && value < joiningDate) return null;
    if (shiftHistory === null) return shift && effectiveDay && value >= effectiveDay ? shift : null;
    let match: ShiftWindow | null = null;
    for (const row of shiftHistory) if (row.effective_from <= value) match = row;
    return match?.start_time && match.end_time ? { start_time: match.start_time, end_time: match.end_time } : null;
  };
  const shiftHoursOn = (value: string) => {
    const applied = shiftOn(value);
    return applied ? (minutes(applied.end_time) - minutes(applied.start_time)) / 60 : 0;
  };
  const isPastScheduled = (value: string) => Boolean(shiftOn(value) && value < currentDate && isOpen(value));
  const isLeave = (value: string) => (!joiningDate || value >= joiningDate) && isOpen(value) && leave.some(row => row.start_date <= value && row.end_date >= value);
  const isAbsent = (value: string) => !logsByDay.has(value) && !isLeave(value) && (
    isPastScheduled(value) || (value === currentDate && (!joiningDate || value >= joiningDate) && isOpen(value) && todayStatus === 'absent' && Boolean(shiftOn(value) && now >= shiftOn(value)!.end_time.slice(0, 5)))
  );
  const hasUndertime = (key: string) => {
    const applied = shiftOn(key);
    const scheduled = isPastScheduled(key) || (key === currentDate && applied
      && isOpen(key) && now >= applied.end_time.slice(0, 5));
    const actual = hoursByDay.get(key);
    const shortfall = Math.round((shiftHoursOn(key) - (actual ?? 0)) * 60);
    return scheduled && actual !== undefined && !openPunchDays.has(key) && !isLeave(key)
      && shortfall > 0 && shortfall >= (Number.isFinite(varianceThreshold) ? varianceThreshold : 30);
  };
  const undertimeColor = palette.mode === 'dark' ? '#FCD34D' : '#946200';
  const undertimeTint = palette.mode === 'dark' ? 'rgba(250,204,21,0.24)' : '#FDE8A3';
  const appearanceForDay = (key: string) => {
    if (hasUndertime(key)) return { status: 'Undertime', tint: undertimeTint, color: undertimeColor, badge: undertimeTint };
    if (logsByDay.has(key)) return {
      status: 'Present', tint: palette.emeraldBg,
      color: palette.mode === 'dark' ? '#D1FAE5' : palette.emerald, badge: 'rgba(52,211,153,0.25)',
    };
    if (isLeave(key)) return { status: 'Leave', tint: palette.indigoBg, color: palette.text, badge: palette.surfaceHigh };
    if (isAbsent(key)) return { status: 'Absent', tint: palette.crimsonBg, color: palette.crimson, badge: palette.surfaceHigh };
    return { status: '', tint: palette.surface, color: palette.textMuted, badge: palette.surfaceHigh };
  };
  const { width: viewportWidth } = useWindowDimensions();
  const calendarWidth = viewportWidth - 32;
  const slide = useRef(new Animated.Value(0)).current;
  const direction = useRef(0);
  const changingMonth = useRef(false);
  useLayoutEffect(() => {
    slide.setValue(0);
    direction.current = 0;
    changingMonth.current = false;
  }, [requestedMonth, slide]);
  const swipe = PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, gesture) => !changingMonth.current && Math.abs(gesture.dx) > 12 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.5,
    onPanResponderMove: (_, gesture) => slide.setValue(Math.max(-calendarWidth, Math.min(calendarWidth, gesture.dx < 0 && !canAdvance ? gesture.dx * 0.18 : gesture.dx))),
    onPanResponderRelease: (_, gesture) => {
      const committed = Math.abs(gesture.dx) > calendarWidth * 0.2 || (Math.abs(gesture.dx) > 18 && Math.abs(gesture.vx) > 0.45);
      const offset = committed ? gesture.dx > 0 ? -1 : canAdvance ? 1 : 0 : 0;
      if (offset) {
        changingMonth.current = true;
        Animated.timing(slide, { toValue: -offset * calendarWidth, duration: 240, easing: Easing.out(Easing.cubic), useNativeDriver: false })
          .start(({ finished }) => {
            if (!finished) { changingMonth.current = false; return; }
            direction.current = offset;
            if (offset < 0) onPrevious();
            else onNext();
          });
      } else Animated.spring(slide, { toValue: 0, damping: 25, stiffness: 220, mass: 0.8, useNativeDriver: false }).start();
    },
    onPanResponderTerminate: () => Animated.spring(slide, { toValue: 0, damping: 25, stiffness: 220, mass: 0.8, useNativeDriver: false }).start(),
  });
  const dayAppearance = appearanceForDay(day);
  const assignedShift = isOpen(day) ? shiftOn(day) : null;
  const shiftRange = (value: Pick<Shift, 'start_time' | 'end_time'>) =>
    value.start_time.slice(0, 5) + ' – ' + value.end_time.slice(0, 5);
  const dayStatus = dayAppearance.status === 'Leave' ? leave.some(row => row.paid_dates?.includes(day)) ? 'Paid leave' : 'Unpaid leave'
    : dayAppearance.status || (paused && day === currentDate ? 'Paused' : 'No punches');
  return (
    <>
    {renderSalary()}
    <View {...swipe.panHandlers} onTouchStart={onCalendarTouch} style={{ overflow: 'hidden', marginTop: 12, gap: 10 }}>
      <View style={detailStyles.calendarHeader}>
        <Text accessibilityRole="header" accessibilityHint="Swipe left or right to change month"
          accessibilityActions={[{ name: 'decrement', label: 'Previous month' }, ...(canAdvance ? [{ name: 'increment', label: 'Next month' }] : [])]}
          onAccessibilityAction={event => event.nativeEvent.actionName === 'decrement' ? onPrevious() : canAdvance && onNext()}
          style={[detailStyles.monthTitle, { color: palette.text }, fontsLoaded && detailStyles.lexend]}>
          {calendarFirst.toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })}
        </Text>
        <View style={detailStyles.legend}>
          {([{ label: 'Present', color: palette.emeraldBg }, { label: 'Undertime', color: undertimeTint },
            { label: 'Leave', color: palette.indigoBg }, { label: 'Absent', color: palette.crimsonBg }]).map(item => (
            <View key={item.label} style={detailStyles.legendItem}>
              <View style={[detailStyles.dot, { backgroundColor: item.color, borderColor: palette.outline }]} />
              <Text style={[{ color: palette.textMuted, fontSize: 10 }, fontsLoaded && detailStyles.instrument]}>{item.label}</Text>
            </View>
          ))}
        </View>
      </View>
      <View style={{ height: 253, overflow: 'hidden' }}>
        {[-1, 0, 1].map(offset => {
          if (offset === 1 && !canAdvance) return null;
          const gridDate = new Date(Date.UTC(calendarFirst.getUTCFullYear(), calendarFirst.getUTCMonth() + offset, 1));
          const gridMonth = gridDate.toISOString().slice(0, 10);
          const gridLast = new Date(Date.UTC(gridDate.getUTCFullYear(), gridDate.getUTCMonth() + 1, 0)).getUTCDate();
          const gridBlanks = (gridDate.getUTCDay() + 6) % 7;
          const active = offset === 0;
          return <Animated.View key={gridMonth} pointerEvents={active ? 'auto' : 'none'}
            accessibilityElementsHidden={!active} importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
            style={[StyleSheet.absoluteFill, { transform: [{ translateX: Animated.add(slide, offset * calendarWidth) }] }]}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
          {['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(label => <Text key={label} style={{ width: '14.28%', textAlign: 'center', color: palette.textMuted, fontSize: 11 }}>{label}</Text>)}
          {Array.from({ length: gridBlanks + gridLast }, (_, index) => {
            const value = index - gridBlanks + 1;
            if (value <= 0) return <View key={index} style={{ width: '14.28%' }} />;
            const key = gridMonth.slice(0, 7) + '-' + String(value).padStart(2, '0');
            const { tint, status } = active && calendarReady ? appearanceForDay(key) : { tint: palette.surface, status: '' };
            const neutralSelection = active && day === key && calendarReady && !status;
            return <View key={key} style={{ width: '14.28%' }}><Pressable accessibilityRole="button" accessibilityLabel={status ? key + ', ' + status : key}
              accessibilityState={{ selected: active && day === key, disabled: !active || loadedMonth !== requestedMonth || !currentEmployeeLoaded }} disabled={!active || loadedMonth !== requestedMonth || !currentEmployeeLoaded} onPress={() => setDay(key)}
              style={{ padding: 2 }}>
              <View style={{ minHeight: 35, alignItems: 'center', justifyContent: 'center', backgroundColor: neutralSelection ? palette.accentYellow : palette.surface, overflow: 'hidden', borderRadius: 8, borderWidth: active && day === key ? 1.5 : 0, borderColor: palette.accentYellow }}>
                {status ? <Animated.View key={isPreview ? 'preview' : 'active'} pointerEvents="none" style={[StyleSheet.absoluteFill, {
                  backgroundColor: tint, opacity: dateColorFade.opacity,
                }]} /> : null}
                <Text style={{ color: neutralSelection ? palette.onAccentYellow : palette.text }}>{value}</Text>
              </View>
            </Pressable></View>;
          })}
        </View>

          </Animated.View>;
        })}
      </View>
      {calendarReady && failed ? <Pressable accessibilityRole="button" onPress={() => setRetry(value => value + 1)}>
        <Text style={{ color: palette.textMuted }}>Couldn’t refresh attendance. Tap to retry.</Text>
      </Pressable> : null}
    </View>
    <AutoHeight duration={280}><FadeSwap swapKey={calendarReady ? monthKey : 'loading'} direction={calendarReady ? cardDirection : 0}>
    {calendarReady ? (
      <Animated.View style={[detailStyles.dayCard, { opacity: dateColorFade.cardOpacity, backgroundColor: dayAppearance.status ? dayAppearance.tint : palette.surfaceLow }]}>
        <View style={detailStyles.calendarHeader}>
          <Pressable accessibilityRole="button" accessibilityHint="Edit punches for this day" disabled={!selectedLogs.length}
            onPress={() => onEditDay(selectedLogs)} style={{ flex: 1 }}>
          <Text style={[detailStyles.dayHeading, fontsLoaded && detailStyles.lexend, { color: palette.text }]}>
            {new Date(day + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })}
          </Text>
          </Pressable>
          {day === currentDate && !paused ? (
            <Pressable accessibilityRole="button" onPress={onPunch} style={[detailStyles.statusPill,
              { backgroundColor: dayAppearance.badge }]}>
              <Text style={[detailStyles.punchLabel, fontsLoaded && detailStyles.instrument, { color: palette.text }]}>
                {onDuty ? 'Punch out' : 'Punch in'}
              </Text>
            </Pressable>
          ) : <Text style={[detailStyles.statusPill, fontsLoaded && detailStyles.instrument, {
            color: dayAppearance.color,
            backgroundColor: dayAppearance.badge,
          }]}>{dayStatus}</Text>}
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Edit punches for selected day"
          disabled={!selectedLogs.length} onPress={() => onEditDay(selectedLogs)} style={detailStyles.dayGrid}>
          {([
            { title: 'Punch In / Out', value: selectedLogs.length ? undefined : '—' },
            { title: 'Hours Logged', value: currentEmployeeLoaded ? hours.toFixed(1) + 'h' : '—' },
          ]).map(field => (
            <View key={field.title} style={detailStyles.dayField}>
              <Text style={[detailStyles.dayLabel, fontsLoaded && detailStyles.instrument, { color: palette.mode === 'dark' ? '#E5E5E5' : palette.textMuted }]}>{field.title}</Text>
              {field.value !== undefined ? <Text style={[detailStyles.dayValue, fontsLoaded && detailStyles.lexend, { color: palette.text }]}>{field.value}</Text>
                : selectedLogs.map(log => (
                  <Pressable key={log.id} accessibilityRole="button"
                    accessibilityLabel={`Edit punch at ${clock(log.punch_in)}`} onPress={() => onEdit(log)}>
                    <Text style={[detailStyles.dayValue, fontsLoaded && detailStyles.lexend, { color: palette.text }]}>
                      {clock(log.punch_in)} – {log.punch_out ? clock(log.punch_out) : 'Active'}
                    </Text>
                  </Pressable>
                ))}
            </View>
          ))}
        </Pressable>
        <View style={[detailStyles.shiftNote, { borderColor: palette.glassBorder }]}>
          <Text style={[detailStyles.dayLabel, fontsLoaded && detailStyles.instrument, { color: palette.textMuted }]}>
            Assigned shift
          </Text>
          <Text style={[detailStyles.dayValue, fontsLoaded && detailStyles.lexend, { color: palette.text }]}>
            {shiftHistory === null && isOpen(day) ? 'Shift history unavailable'
              : assignedShift ? shiftRange(assignedShift) : 'No shift scheduled'}
          </Text>
        </View>
      </Animated.View>

    ) : (
      <View style={[detailStyles.dayCard, detailStyles.dayLoading, { backgroundColor: palette.surfaceLow }]}>
        {loading || !failed ? (
          <View style={detailStyles.loadingRows} accessible accessibilityLabel="Loading attendance" accessibilityState={{ busy: true }}>
            <View style={[detailStyles.loadingLine, { width: '45%', backgroundColor: palette.surfaceHighest }]} />
            <View style={[detailStyles.loadingLine, { width: '72%', backgroundColor: palette.surfaceHighest }]} />
            <View style={[detailStyles.loadingLine, { width: '58%', backgroundColor: palette.surfaceHighest }]} />
          </View>
        ) : <Pressable accessibilityRole="button" onPress={() => setRetry(value => value + 1)}>
          <Text style={{ color: palette.text }}>Couldn’t load attendance. Tap to retry.</Text>
        </Pressable>}
      </View>
    )}
    </FadeSwap></AutoHeight>
    <Pressable accessibilityRole="button" accessibilityHint="Edit the current shift" onPress={onEditShift}
      style={[detailStyles.dayCard, detailStyles.calendarHeader, { backgroundColor: palette.surfaceLow }]}>
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={[detailStyles.dayLabel, fontsLoaded && detailStyles.instrument, { color: palette.textMuted }]}>
          Current shift
        </Text>
        <Text style={[detailStyles.dayValue, fontsLoaded && detailStyles.lexend, { color: palette.text }]}>
          {shift ? shiftRange(shift) : 'Set shift'}
        </Text>
        {shift?.notes ? <Text style={[detailStyles.dayLabel, fontsLoaded && detailStyles.instrument, { color: palette.textMuted }]}>
          {shift.notes}
        </Text> : null}
      </View>
      <Icon name="chevronRight" size={16} color={palette.textMuted} />
    </Pressable>
    </>
  );
}
const detailStyles = StyleSheet.create({
  calendarHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 7 },
  monthTitle: { fontSize: 16, fontWeight: '700', flexShrink: 1 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', flexShrink: 1, justifyContent: 'flex-end', alignItems: 'center', gap: 6 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  dot: { width: 9, height: 9, borderRadius: 3, borderWidth: StyleSheet.hairlineWidth },
  dayCard: { borderRadius: 24, padding: 17, gap: 12 },
  dayLoading: { minHeight: 108, alignItems: 'center', justifyContent: 'center' },
  loadingRows: { width: '100%', gap: 10 },
  loadingLine: { height: 9, borderRadius: 5 },
  lexend: { fontFamily: 'LexendBold', fontWeight: 'normal' },
  instrument: { fontFamily: 'InstrumentMedium', fontWeight: 'normal' },
  dayHeading: { fontSize: 18, fontWeight: '700' },
  dayLabel: { fontSize: 12, lineHeight: 16 },
  dayValue: { fontSize: 15, lineHeight: 20, fontWeight: '700', fontVariant: ['tabular-nums'] },
  dayGrid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 12 },
  dayField: { width: '50%', gap: 4, paddingRight: 6 },
  punchLabel: { fontSize: 12, fontWeight: '700' },
  statusPill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, fontSize: 12, fontWeight: '700' },
  shiftNote: { paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth, gap: 4 },
});
function makeStyles(palette: StitchPalette) {
  const C = { canvas: palette.bg, surface: palette.surface, line: palette.outline, ink: palette.text, muted: palette.textMuted,
    dark: palette.surfaceHigh, tint: palette.purpleBg, plum: palette.primary, mint: palette.emerald, coral: palette.crimson };
  const styles = StyleSheet.create({
    addEmployeePopup: { width: '100%', maxWidth: 380, maxHeight: '92%', alignSelf: 'center', padding: 18, gap: 10,
      borderRadius: 24, borderWidth: 1, borderColor: palette.outline, backgroundColor: palette.mode === 'dark' ? palette.bg : palette.surface },
    addEmployeeHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    addEmployeeTitle: { flexShrink: 1, marginBottom: 0 },
    addEmployeeClose: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
    addEmployeeFields: { flexGrow: 0, flexShrink: 1 },
    addEmployeeRole: { flex: 1 },
    salaryScheduleStatus: { fontSize: 13, fontWeight: '700' },
    addEmployeeSave: { alignSelf: 'flex-end', backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: palette.outline },
    lexend: { fontFamily: 'LexendBold', fontWeight: 'normal' },
    instrument: { fontFamily: 'InstrumentMedium' },
    archivo: { fontFamily: 'ArchivoBlack', fontWeight: 'normal' },
    directoryContent: { paddingBottom: 16 },
    directoryHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 12 },
    directoryHeadingCopy: { flex: 1 },
    addEmployeeIcon: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
    attendanceSettings: { borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, marginTop: 20, overflow: 'hidden' },
    directoryActions: { flexDirection: 'row', alignItems: 'center', gap: 2 },
    settingsIntro: { color: C.muted, fontSize: 12, lineHeight: 17, marginTop: -4 },
    settingsRow: { paddingVertical: 12, gap: 4 },
    settingsDivider: { borderTopWidth: StyleSheet.hairlineWidth },
    settingsRowTitle: { color: C.ink, fontSize: 14 },
    settingsRowHint: { color: C.muted, fontSize: 12, lineHeight: 17 },
    settingsStepper: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 },
    stepperButton: { width: 40, height: 40, borderRadius: 20, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
    stepperSymbol: { fontSize: 20, lineHeight: 22 },
    stepperValue: { color: C.ink, fontSize: 18 },
    settingsActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 6 },
    settingsSave: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: palette.outline },
    attendanceSettingsTrigger: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14 },
    attendanceSettingsTitle: { flex: 1, color: C.ink, fontSize: 14, fontWeight: '600' },
    attendanceSettingsBody: { padding: 14, gap: 6, borderTopWidth: StyleSheet.hairlineWidth },
    directoryTitle: { fontSize: 30, fontWeight: '800', color: C.ink },
    directorySubtitle: { fontSize: 13, color: C.muted, marginTop: 4 },
    groupLabel: { color: C.muted, fontSize: 12, fontWeight: '700', marginTop: 16, marginBottom: 3 },
    rosterRow: { flexDirection: 'row', alignItems: 'flex-start', minHeight: 62, paddingVertical: 12, gap: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
    rosterName: { fontSize: 16, fontWeight: '700', color: C.ink },
    rosterMeta: { fontSize: 13, color: C.muted },
    rosterStatusGroup: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 2 },
    rosterDot: { width: 8, height: 8, borderRadius: 4 },
    rosterStatus: { fontSize: 12, fontWeight: '700' },
    staffDetailName: { flex: 1, color: C.ink, fontSize: 20, fontWeight: '800', paddingHorizontal: 10 },
    staffMenuBackdrop: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, zIndex: 3 },
    staffMenu: { position: 'absolute', right: 16, top: 55, zIndex: 4, elevation: 6, backgroundColor: palette.mode === 'dark' ? palette.bg : palette.surface, borderColor: palette.outline, borderWidth: 1, borderRadius: 14, padding: 5, minWidth: 170 },
    editorCard: { alignSelf: 'center', width: '100%', maxWidth: 440, backgroundColor: palette.surfaceHigh, borderColor: C.line, borderWidth: 1, borderRadius: 24, padding: 20, gap: 8 },
    editorLabel: { color: C.muted, fontSize: 13, marginBottom: 5 },
    editorInput: { minHeight: 45, marginBottom: 0, backgroundColor: C.canvas },
    editorPrimary: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 44, borderRadius: 12, backgroundColor: palette.accentYellow },
    editorPrimaryText: { color: palette.onAccentYellow, fontSize: 13, fontWeight: '800' },
    editorSecondary: { flex: 1, minHeight: 44, borderColor: C.line, borderWidth: 1, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
    editorSecondaryText: { color: C.ink, fontSize: 13, fontWeight: '700' },
    deletePunch: { alignSelf: 'flex-start', paddingVertical: 10 },
    punchChoice: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: C.line },
    staffMenuItem: { flexDirection: 'row', alignItems: 'center', padding: 10, gap: 9 },
    detailContent: { paddingHorizontal: 16, paddingBottom: 35, gap: 6 },
    salaryHero: { backgroundColor: palette.mode === 'dark' ? 'rgba(99,102,241,0.28)' : palette.indigoBg, borderRadius: 24, padding: 15, gap: 8, marginTop: 5 },
    salaryTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    salaryTag: { color: C.ink, backgroundColor: 'rgba(129,140,248,0.25)', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5, fontSize: 12, fontWeight: '700' },
    salaryPeriod: { color: C.ink, flexShrink: 1, fontSize: 12, textAlign: 'right' },
    payLine: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'baseline', gap: 4 },
    salaryHours: { color: C.ink, fontSize: 17, fontWeight: '700', fontVariant: ['tabular-nums'] },
    salaryAmount: { color: C.ink, flexShrink: 1, fontSize: 40, fontWeight: '900' },
    salaryStats: { flexDirection: 'row', justifyContent: 'space-between', paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth, borderColor: palette.glassBorder }, root:{flex:1,backgroundColor:C.canvas}, error:{backgroundColor:palette.crimsonBg,borderRadius:12,padding:12,marginBottom:12},errorText:{color:C.coral,fontSize:12},input:{backgroundColor:C.surface,borderWidth:1,borderColor:C.line,borderRadius:11,paddingHorizontal:12,paddingVertical:10,color:C.ink,fontSize:13,marginBottom:8},roleRow:{flexDirection:'row',gap:8,marginVertical:4},roleButton:{flex:1,borderWidth:1,borderColor:C.line,borderRadius:10,padding:10,alignItems:'center'},roleSelected:{backgroundColor:C.tint,borderColor:C.plum},roleText:{color:C.muted,fontWeight:'700',fontSize:12,textTransform:'capitalize'},roleTextSelected:{color:C.plum},primary:{backgroundColor:C.plum,alignItems:'center',justifyContent:'center',borderRadius:11,minHeight:42,marginTop:5},primaryText:{color:'#FFF',fontSize:12,fontWeight:'800'},hint:{color:C.muted,fontSize:10,lineHeight:15,marginTop:6},modalRoot:{flex:1,backgroundColor:C.canvas},modalHeader:{paddingTop:24,paddingHorizontal:20,paddingBottom:15,backgroundColor:C.surface,borderBottomWidth:1,borderColor:C.line,flexDirection:'row',alignItems:'center',justifyContent:'space-between'},modalTitle:{fontSize:22,fontWeight:'800',color:C.ink,marginTop:4},actionRow:{flexDirection:'row',gap:8,marginTop:9},actionText:{fontSize:11,color:C.plum,fontWeight:'800'},removeButton:{backgroundColor:palette.crimsonBg},outline:{borderWidth:1,borderColor:C.line,borderRadius:10,padding:10,alignItems:'center',marginTop:8},salaryOverlay:{flex:1,backgroundColor:'#0007',justifyContent:'center',padding:22},salaryCard:{backgroundColor:C.surface,borderRadius:18,padding:18} });
  const screenLayout = StyleSheet.create({
  header: { paddingTop: 4, paddingHorizontal: 0, paddingBottom: 4 },
  content: { paddingHorizontal: 0, paddingTop: 4, paddingBottom: 12 },
  modalSafeArea: { flex: 1, backgroundColor: C.canvas },
  modalHeader: { paddingTop: 12, paddingHorizontal: 18, paddingBottom: 12, backgroundColor: palette.bg, borderBottomWidth: 0 },
  modalBody: { paddingHorizontal: 18, paddingTop: 12, paddingBottom: 24 },
});
  return { C, styles, screenLayout };
}
