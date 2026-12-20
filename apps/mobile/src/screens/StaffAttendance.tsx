import { refreshWidgets } from '../lib/widgets';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { FunctionsHttpError } from '@supabase/supabase-js';
import { useConfirmation } from '../components/ThemedConfirmation';
import { supabase } from '../lib/supabase';
import { dateInputProps } from '../lib/dateInput';
import { useAppTheme, type StitchPalette } from '../theme/ThemeContext';
import { Collapsible, TurningChevron } from '../components/Motion';
import AdminBrandLogo from '../components/AdminBrandLogo';
import Icon from '../components/Icon';

type Shift = { start_time: string; end_time: string; notes: string | null };
type Log = { id: string; punch_in: string; punch_out: string | null; auto_punched_out: boolean };
type LeaveRequest = { id: string; start_date: string; end_date: string; reason: string; status: 'pending' | 'approved' | 'rejected'; paid_dates: string[]; review_note: string | null; created_at: string };
type Summary = { actual_working_days: number; total_hours_this_month: number; working_days_this_month: number };

const todayIST = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const istDay = (value: string) => new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value));
const dateLabel = (value: string) => new Date(`${value.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const timeLabel = (value: string) => new Date(value).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const timeOfDay = (value: string) => { const [h, m] = value.split(':'); const hour = Number(h); return `${hour % 12 || 12}:${m} ${hour >= 12 ? 'PM' : 'AM'}`; };

function hasOpenWorkday(start: string, end: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) || end < start) return false;
  const day = new Date(`${start}T00:00:00Z`);
  const last = new Date(`${end}T00:00:00Z`);
  while (day <= last) {
    if (day.getUTCDay() !== 2) return true;
    day.setUTCDate(day.getUTCDate() + 1);
  }
  return false;
}

/** The signed-in staff member. Every attendance query is filtered by it, so the screen never mixes in other people's punches. */
async function currentEmployeeId() {
  const { data } = await supabase.auth.getSession();
  return data.session?.user.id ?? '00000000-0000-0000-0000-000000000000';
}

export default function StaffAttendance({ onBack, scanRequest, onScanOpened }: { onBack: () => void; scanRequest: number; onScanOpened: () => void }) {
  const { palette } = useAppTheme();
  const styles = useStyles();
  const { confirm } = useConfirmation();
  const [leaveListOpen, setLeaveListOpen] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();
  const [shift, setShift] = useState<Shift | null>(null);
  const [logs, setLogs] = useState<Log[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [leaveRows, setLeaveRows] = useState<LeaveRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannedValue, setScannedValue] = useState<string | null>(null);
  const [punchBusy, setPunchBusy] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [leaveStart, setLeaveStart] = useState(todayIST());
  const [leaveEnd, setLeaveEnd] = useState(todayIST());
  const [leaveReason, setLeaveReason] = useState('');
  const [leaveBusy, setLeaveBusy] = useState(false);
  const [calendarMonth, setCalendarMonth] = useState(`${todayIST().slice(0,7)}-01`);
  const [calendarLogs, setCalendarLogs] = useState<Log[]>([]);
  const [calendarSummary, setCalendarSummary] = useState<Summary | null>(null);
  const [calendarLoading, setCalendarLoading] = useState(false);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const calendarRequest = useRef(0);

  const openLog = useMemo(() => logs.find((log) => !log.punch_out) ?? null, [logs]);
  const requestHasWorkday = hasOpenWorkday(leaveStart, leaveEnd);

  const load = useCallback(async (manual = false) => {
    if (manual) setRefreshing(true); else setLoading(true);
    setError('');
    const current = todayIST();
    const monthStart = `${current.slice(0, 7)}-01`;
    calendarRequest.current += 1;
    setCalendarMonth(monthStart); setSelectedDay(current); setCalendarLoading(false);
    const employeeId = await currentEmployeeId();
    const [shiftResult, logResult, summaryResult, leaveResult] = await Promise.all([
      supabase.from('shifts').select('start_time,end_time,notes').eq('employee_id', employeeId).maybeSingle(),
      supabase.from('attendance_logs').select('id,punch_in,punch_out,auto_punched_out').eq('employee_id', employeeId).order('punch_in', { ascending: false }).limit(45),
      supabase.rpc('admin_staff_attendance_summary', { p_month_start: monthStart, p_employee_id: employeeId }),
      supabase.rpc('employee_leave_overview'),
    ]);
    const failed = shiftResult.error ?? logResult.error ?? summaryResult.error ?? leaveResult.error;
    if (failed) setError(failed.message);
    if (!shiftResult.error) setShift((shiftResult.data as Shift | null) ?? null);
    if (!logResult.error) {
      const nextLogs = (logResult.data as Log[] | null) ?? [];
      setLogs(nextLogs);
      setCalendarLogs(nextLogs.filter((row) => istDay(row.punch_in).startsWith(current.slice(0,7))));
    }
    if (!summaryResult.error) {
      const nextSummary = ((summaryResult.data as Summary[] | null) ?? [])[0] ?? null;
      setSummary(nextSummary); setCalendarSummary(nextSummary);
    }
    if (!leaveResult.error) setLeaveRows((leaveResult.data as LeaveRequest[] | null) ?? []);
    setLoading(false); setRefreshing(false);
  }, []);

  const loadCalendarMonth = async (monthStart: string) => {
    const requestId = ++calendarRequest.current;
    setCalendarMonth(monthStart); setSelectedDay(monthStart); setCalendarLoading(true);
    const [year, month] = monthStart.split('-').map(Number);
    const nextMonth = new Date(Date.UTC(year, month, 1)).toISOString().slice(0,10);
    const employeeId = await currentEmployeeId();
    const [logResult, summaryResult] = await Promise.all([
      supabase.from('attendance_logs').select('id,punch_in,punch_out,auto_punched_out').eq('employee_id', employeeId)
        .gte('punch_in', `${monthStart}T00:00:00+05:30`).lt('punch_in', `${nextMonth}T00:00:00+05:30`).order('punch_in',{ascending:true}).limit(200),
      supabase.rpc('admin_staff_attendance_summary', { p_month_start: monthStart, p_employee_id: employeeId }),
    ]);
    if (requestId !== calendarRequest.current) return;
    if (logResult.error || summaryResult.error) setError((logResult.error ?? summaryResult.error)!.message);
    else { setCalendarLogs((logResult.data ?? []) as Log[]); setCalendarSummary(((summaryResult.data as Summary[] | null) ?? [])[0] ?? null); }
    setCalendarLoading(false);
  };
  const monthDays = useMemo(() => {
    const [year, month] = calendarMonth.split('-').map(Number);
    const count = new Date(Date.UTC(year,month,0)).getUTCDate();
    const offset = (new Date(Date.UTC(year,month-1,1)).getUTCDay() + 6) % 7;
    const cells: (string | null)[] = [...Array(offset).fill(null), ...Array.from({length:count},(_,i)=>`${calendarMonth.slice(0,7)}-${String(i+1).padStart(2,'0')}`)];
    while (cells.length % 7) cells.push(null); // full last week keeps every column lined up
    return cells;
  }, [calendarMonth]);
  const changeCalendarMonth = (delta: number) => {
    const [year,month]=calendarMonth.split('-').map(Number);
    const next=new Date(Date.UTC(year,month-1+delta,1)).toISOString().slice(0,10);
    if(next<=`${todayIST().slice(0,7)}-01`) void loadCalendarMonth(next);
  };

  const monthTitle = new Date(`${calendarMonth}T12:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const monthBadge = new Date(`${calendarMonth}T12:00:00Z`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
  const shiftLengthMinutes = shift ? (Number(shift.end_time.slice(0, 2)) * 60 + Number(shift.end_time.slice(3, 5))) - (Number(shift.start_time.slice(0, 2)) * 60 + Number(shift.start_time.slice(3, 5))) : 0;
  const shiftLengthLabel = shift ? `${Math.floor(shiftLengthMinutes / 60)}h ${String(shiftLengthMinutes % 60).padStart(2, '0')}m` : 'Check with an administrator';
  const selectedLogs = selectedDay ? calendarLogs.filter(log => istDay(log.punch_in) === selectedDay) : [];
  const selectedClosed = selectedDay ? new Date(`${selectedDay}T00:00:00Z`).getUTCDay() === 2 : false;
  const selectedLeave = !!selectedDay && leaveRows.some(row => row.status === 'approved' && row.paid_dates.includes(selectedDay));
  const scheduledStartMinutes = shift ? Number(shift.start_time.slice(0, 2)) * 60 + Number(shift.start_time.slice(3, 5)) : null;
  const lateCount = useMemo(() => {
    if (scheduledStartMinutes == null) return 0;
    const firstPunchByDay = new Map<string, string>();
    calendarLogs.forEach(log => {
      const day = istDay(log.punch_in);
      const current = firstPunchByDay.get(day);
      if (!current || new Date(log.punch_in).getTime() < new Date(current).getTime()) firstPunchByDay.set(day, log.punch_in);
    });
    return [...firstPunchByDay.values()].filter(value => {
      const local = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(value));
      const [hour, minute] = local.split(':').map(Number);
      return hour * 60 + minute > scheduledStartMinutes;
    }).length;
  }, [calendarLogs, scheduledStartMinutes]);
  const selectedLate = !!selectedDay && !!selectedLogs.length && scheduledStartMinutes != null && (() => {
    const first = selectedLogs.reduce((earliest, log) => new Date(log.punch_in) < new Date(earliest.punch_in) ? log : earliest, selectedLogs[0]);
    const local = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(first.punch_in));
    const [hour, minute] = local.split(':').map(Number);
    return hour * 60 + minute > scheduledStartMinutes;
  })();
  const selectedTitle = selectedDay ? new Date(`${selectedDay}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }) : '';

  useEffect(() => { void load(); }, [load]);

  const scanLock = useRef(false);
  useEffect(() => {
    if (!scanRequest || punchBusy) return;
    scanLock.current = false;
    setScannedValue(null);
    setScannerOpen(true);
    onScanOpened();
  }, [scanRequest, punchBusy, onScanOpened]);
  const submitPunch = async (value: string) => {
    setPunchBusy(true); setError('');
    let title = '';
    let message = '';
    try {
      const { data, error: invokeError } = await supabase.functions.invoke('mobile-employee-punch', { body: { value } });
      if (invokeError) {
        let reason = 'Could not record your punch. Please rescan the desk QR code.';
        if (invokeError instanceof FunctionsHttpError) {
          const body = await invokeError.context.json().catch(() => null);
          if (body && typeof body.error === 'string' && body.error) reason = body.error;
        }
        throw new Error(reason);
      }
      if (data?.error) throw new Error(data.error);
      void refreshWidgets();
      title = data?.action === 'in' ? 'Shift started' : 'Shift ended';
      message = `Recorded at ${timeLabel(data?.at ?? new Date().toISOString())}.`;
    } catch (cause) {
      title = 'Punch not recorded';
      message = cause instanceof Error && cause.message ? cause.message : 'Could not record your punch. Please rescan the desk QR code.';
    } finally {
      setPunchBusy(false);
      setScannerOpen(false);
      setScannedValue(null);
      scanLock.current = false;
    }
    confirm(title, message, [{ text: 'OK' }]);
    void load(true);
  };
  const onScanned = (value: string) => {
    if (scanLock.current || !value) return;
    scanLock.current = true;
    setScannedValue(value);
    void submitPunch(value);
  };

  const submitLeave = async () => {
    if (!requestHasWorkday) { setError('Choose a range that includes an open workday. The venue is closed on Tuesdays.'); return; }
    setLeaveBusy(true); setError('');
    const { error: submitError } = await supabase.rpc('employee_submit_leave_request', { p_start_date: leaveStart, p_end_date: leaveEnd, p_reason: leaveReason });
    setLeaveBusy(false);
    if (submitError) { setError(submitError.message); return; }
    setLeaveOpen(false); setLeaveReason('');
    confirm('Request sent', 'Your leave request has been sent to an administrator.', [{ text: 'OK' }]);
    await load(true);
  };

  return <View style={styles.root}>
    <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} tintColor={palette.primary} colors={[palette.primary]} />}>
      <View style={styles.header}>
        <View style={styles.headerBrand}><Pressable accessibilityRole="button" accessibilityLabel="Back to Staff Home" onPress={onBack}><AdminBrandLogo style={styles.logo} /></Pressable><Text accessibilityRole="header" style={styles.headerTitle}>Attendance</Text></View>
        <View style={styles.headerRight}><Text style={styles.monthBadge}>{monthBadge}</Text></View>
      </View>
      {error ? <Pressable accessibilityRole="alert" onPress={() => void load(true)} style={styles.error}><Text style={styles.errorText}>{error}</Text></Pressable> : null}
      {loading ? <ActivityIndicator color={palette.primary} size="large" style={{ margin: 30 }} /> : <>
        <View style={styles.shiftCard}>
          <View style={styles.shiftHeader}><View style={styles.shiftEyebrow}><Icon name="clock" size={18} color="#141413" /><Text style={styles.shiftLabel}>TODAY’S SHIFT</Text></View></View>
          <Text style={styles.shiftTime}>{shift ? `${timeOfDay(shift.start_time)} – ${timeOfDay(shift.end_time)}` : 'Not assigned'}</Text>
          <View style={styles.shiftMeta}><Text style={styles.shiftDuration}>{shiftLengthLabel}</Text><Text style={styles.shiftPunch}>{openLog ? `In ${timeLabel(openLog.punch_in)}` : 'No punch recorded'}</Text></View>
          {shift?.notes ? <Text style={styles.shiftNote}>{shift.notes}</Text> : null}
          <Pressable accessibilityRole="button" onPress={() => { scanLock.current = false; setScannedValue(null); setScannerOpen(true); }} style={styles.shiftPunchAction}><Text style={styles.shiftPunchActionText}>{openLog ? 'Scan QR to punch out' : 'Scan QR to punch in'}</Text></Pressable>
        </View>

        <View style={styles.statsRow}>
          <Stat value={summary?.actual_working_days ?? 0} label="Present" tone="present" />
          <Stat value={lateCount} label="Late" tone="late" />
          <Stat value={`${Number(summary?.total_hours_this_month ?? 0).toFixed(0)}h`} label="Logged" tone="logged" />
        </View>

        <View style={styles.calendarSection}>
          <View style={styles.calendarHeader}><Text accessibilityRole="header" style={styles.calendarTitle}>{monthTitle}</Text><View style={styles.legend}><LegendDot tone="present" label="Present"/><LegendDot tone="late" label="Late"/><LegendDot tone="leave" label="Leave"/></View></View>
          <View style={styles.calendarGrid}>{['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(day => <Text key={day} style={styles.weekday}>{day}</Text>)}{monthDays.map((day, index) => {
            if (!day) return <View key={`blank-${index}`} style={styles.dayCell}/>;
            const dayLogs = calendarLogs.filter(log => istDay(log.punch_in) === day);
            const isLeave = leaveRows.some(row => row.status === 'approved' && row.paid_dates.includes(day));
            const isLate = !!dayLogs.length && scheduledStartMinutes != null && (() => { const first = dayLogs.reduce((earliest, log) => new Date(log.punch_in) < new Date(earliest.punch_in) ? log : earliest, dayLogs[0]); const local = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(first.punch_in)); const [hour, minute] = local.split(':').map(Number); return hour * 60 + minute > scheduledStartMinutes; })();
            const closed = new Date(`${day}T00:00:00Z`).getUTCDay() === 2;
            const tone = isLeave ? 'leave' : isLate ? 'late' : dayLogs.length ? 'present' : null;
            return <Pressable key={day} accessibilityRole="button" accessibilityLabel={`${dateLabel(day)}${tone ? `, ${tone}` : closed ? ', closed' : ''}`} accessibilityState={{ selected: selectedDay === day }} onPress={() => setSelectedDay(day)} style={[styles.dayCell, tone === 'present' && styles.dayPresent, tone === 'late' && styles.dayLate, tone === 'leave' && styles.dayLeave, closed && !tone && styles.dayClosed, selectedDay === day && styles.daySelected]}><Text style={[styles.dayText, tone === 'present' && styles.dayTextPresent, tone === 'late' && styles.dayTextLate, tone === 'leave' && styles.dayTextLeave, selectedDay === day && styles.dayTextSelected]}>{Number(day.slice(-2))}</Text>{tone ? <View style={[styles.dayDot, tone === 'present' ? styles.dotPresent : tone === 'late' ? styles.dotLate : styles.dotLeave, selectedDay === day && styles.dotSelected]}/> : null}</Pressable>;
          })}</View>
          <View style={styles.monthControls}><Pressable accessibilityLabel="Previous month" onPress={() => changeCalendarMonth(-1)} style={styles.monthButton}><Text style={styles.monthArrow}>‹</Text></Pressable><Text style={styles.calendarSummary}>{calendarSummary?.actual_working_days ?? 0} {(calendarSummary?.actual_working_days ?? 0) === 1 ? 'day' : 'days'} · {Number(calendarSummary?.total_hours_this_month ?? 0).toFixed(1)} hours logged</Text><Pressable accessibilityLabel="Next month" disabled={calendarMonth === `${todayIST().slice(0, 7)}-01`} onPress={() => changeCalendarMonth(1)} style={[styles.monthButton, calendarMonth === `${todayIST().slice(0, 7)}-01` && styles.monthDisabled]}><Text style={styles.monthArrow}>›</Text></Pressable></View>
          {calendarLoading ? <ActivityIndicator color={palette.primary} style={{marginTop:10}}/> : null}
        </View>

        <View style={styles.punchSection}>
          <View style={styles.selectedDayHeader}><Text accessibilityRole="header" style={styles.selectedDayTitle}>{selectedTitle || 'Select a day'}</Text><Text style={styles.selectedDaySummary}>{selectedLogs.length ? selectedLogs.some(log => !log.punch_out) ? 'On shift' : `${selectedLogs.length} punch${selectedLogs.length === 1 ? '' : 'es'}` : selectedLeave ? 'Approved paid leave' : selectedClosed ? 'Weekly off day' : 'No punch recorded'}</Text></View>
          <View style={styles.punchHeader}><Text style={styles.punchHeading}>PUNCH LOG</Text><Text style={[styles.status, selectedLeave ? styles.rejected : selectedLate ? styles.pending : selectedLogs.length ? styles.approved : styles.statusOff]}>{selectedLeave ? 'Leave' : selectedLate ? 'Late' : selectedLogs.length ? 'Present' : selectedClosed ? 'Off' : 'Scheduled'}</Text></View>
          {selectedLogs.length ? selectedLogs.flatMap(log => [
            <PunchRow key={`${log.id}-in`} title="Clock In" detail="Front Desk" time={timeLabel(log.punch_in)} />,
            <PunchRow key={`${log.id}-out`} title="Clock Out" detail={log.auto_punched_out ? 'Automatically ended' : log.punch_out ? 'Shift completed' : `Shift ends at ${shift ? timeOfDay(shift.end_time) : 'scheduled time'}`} time={log.punch_out ? timeLabel(log.punch_out) : 'Pending'} muted={!log.punch_out} />,
          ]) : <Text style={styles.empty}>{selectedLeave ? 'Approved leave for this date.' : selectedClosed ? 'Venue closed on Tuesdays.' : 'No punch record for this date.'}</Text>}
        </View>

        <View style={styles.leaveSection}>
          <View style={styles.cardHeader}>
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: leaveListOpen }} onPress={() => setLeaveListOpen(open => !open)} style={styles.leaveToggle}>
              <View style={{ flex: 1 }}>
                <Text style={styles.cardTitle}>Leave requests</Text>
                <Text style={styles.leaveCount}>{leaveRows.length ? `${leaveRows.length} request${leaveRows.length === 1 ? '' : 's'}${leaveRows.some(row => row.status === 'pending') ? ` · ${leaveRows.filter(row => row.status === 'pending').length} pending` : ''}` : 'No requests yet'}</Text>
              </View>
              <TurningChevron open={leaveListOpen} closedDeg={90} openDeg={-90}><Icon name="chevronRight" size={16} color={palette.textMuted} /></TurningChevron>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => setLeaveOpen(true)} style={styles.secondary}><Text style={styles.secondaryText}>Request leave</Text></Pressable>
          </View>
          <Collapsible open={leaveListOpen} duration={260}>
            {leaveRows.length ? leaveRows.map(row => <View key={row.id} style={styles.leaveRow}><View style={{ flex: 1 }}><Text style={styles.logDate}>{dateLabel(row.start_date)} – {dateLabel(row.end_date)}</Text>{row.reason ? <Text style={styles.logTime}>{row.reason}</Text> : null}{row.review_note ? <Text style={styles.reviewNote}>Admin note: {row.review_note}</Text> : null}</View><Text style={[styles.status, row.status === 'approved' ? styles.approved : row.status === 'rejected' ? styles.rejected : styles.pending]}>{row.status === 'rejected' ? 'Declined' : row.status}</Text></View>) : <Text style={styles.empty}>No leave requests yet.</Text>}
          </Collapsible>
        </View>
      </>}
    </ScrollView>

    <Modal visible={scannerOpen} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => { if (punchBusy) return; setScannerOpen(false); setScannedValue(null); }}>
      <View style={styles.modalRoot}><View style={styles.modalHeader}><Text style={styles.modalTitle}>Scan front-desk QR</Text><Pressable disabled={punchBusy} onPress={() => { setScannerOpen(false); setScannedValue(null); }}><Text style={styles.close}>Close</Text></Pressable></View>
        {!permission?.granted ? <View style={styles.permissionBox}><Text style={styles.modalCopy}>Camera access is used only to scan the venue’s shift QR code.</Text><Pressable onPress={() => void requestPermission()} style={styles.primary}><Text style={styles.primaryText}>Allow camera</Text></Pressable></View> : scannedValue ? <View style={styles.permissionBox}><Text style={styles.scanOk}>QR code scanned</Text><Text style={styles.modalCopy}>Recording your {openLog ? 'punch-out' : 'punch-in'}…</Text><ActivityIndicator color={palette.primary} size="large" style={{ marginTop: 16 }} /></View> : <View style={styles.cameraWrap}><CameraView style={styles.camera} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={scannedValue ? undefined : ({ data }) => onScanned(data)} /><View pointerEvents="none" style={styles.cameraFrame} /><Text style={styles.cameraHint}>Point your camera at the desk QR code</Text></View>}
      </View>
    </Modal>

    <Modal visible={leaveOpen} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setLeaveOpen(false)}>
      <View style={styles.modalRoot}><View style={styles.modalHeader}><Text style={styles.modalTitle}>Request leave</Text><Pressable onPress={() => setLeaveOpen(false)}><Text style={styles.close}>Close</Text></Pressable></View><ScrollView contentContainerStyle={styles.leaveForm}><Text style={styles.modalCopy}>Use DD-MM-YYYY. Leave must include an open workday; the venue is closed on Tuesdays.</Text><Text style={styles.fieldLabel}>From</Text><TextInput accessibilityLabel="Leave start date, DD-MM-YYYY" {...dateInputProps(leaveStart, setLeaveStart)} placeholderTextColor={palette.textMuted} style={styles.input} /><Text style={styles.fieldLabel}>Through</Text><TextInput accessibilityLabel="Leave end date, DD-MM-YYYY" {...dateInputProps(leaveEnd, setLeaveEnd)} placeholderTextColor={palette.textMuted} style={styles.input} /><Text style={styles.fieldLabel}>Reason (optional)</Text><TextInput accessibilityLabel="Leave reason" value={leaveReason} onChangeText={setLeaveReason} maxLength={1000} multiline style={[styles.input, styles.reasonInput]} /><Text style={styles.modalCopy}>{requestHasWorkday ? '' : 'Select valid dates including an open workday.'}</Text><Pressable disabled={leaveBusy || !requestHasWorkday} onPress={() => void submitLeave()} style={[styles.primary, (leaveBusy || !requestHasWorkday) && styles.disabled]}>{leaveBusy ? <ActivityIndicator color={palette.bg} /> : <Text style={styles.primaryText}>Submit request</Text>}</Pressable></ScrollView></View>
    </Modal>
  </View>;
}

function Stat({ value, label, tone }: { value: string | number; label: string; tone: 'present' | 'late' | 'logged' }) {
  const styles = useStyles();
  return <View style={styles.stat}><Text style={[styles.statValue, tone === 'present' ? styles.statPresent : tone === 'late' ? styles.statLate : styles.statLogged]}>{value}</Text><Text style={styles.statLabel}>{label}</Text></View>;
}

function LegendDot({ tone, label }: { tone: 'present' | 'late' | 'leave'; label: string }) {
  const styles = useStyles();
  return <View style={styles.legendItem}><View style={[styles.legendDot, tone === 'present' ? styles.dotPresent : tone === 'late' ? styles.dotLate : styles.dotLeave]}/><Text style={styles.legendText}>{label}</Text></View>;
}

function PunchRow({ title, detail, time, muted = false }: { title: string; detail: string; time: string; muted?: boolean }) {
  const styles = useStyles();
  return <View style={styles.punchRow}><View style={{ flex: 1, minWidth: 0 }}><Text style={styles.punchRowTitle}>{title}</Text><Text style={styles.punchRowDetail}>{detail}</Text></View><Text style={[styles.punchRowTime, muted && styles.punchRowMuted]}>{time}</Text></View>;
}

const makeStyles = (palette: StitchPalette) => StyleSheet.create({
  root: { flex: 1, backgroundColor: palette.bg },
  content: { width: '100%', maxWidth: 520, alignSelf: 'center', paddingHorizontal: 16, paddingTop: 12, paddingBottom: 110, gap: 20 },
  header: { minHeight: 42, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  headerBrand: { flexDirection: 'row', alignItems: 'center', gap: 12, flexShrink: 1 },
  logo: { width: 40, height: 32 },
  headerTitle: { color: palette.text, fontFamily: 'LexendBold', fontSize: 20, lineHeight: 26, fontWeight: 'normal' },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  monthBadge: { color: palette.textMuted, backgroundColor: palette.surfaceHigh, borderRadius: 999, overflow: 'hidden', paddingHorizontal: 11, paddingVertical: 6, fontFamily: 'InstrumentMedium', fontSize: 12, lineHeight: 16 },
  error: { padding: 12, borderRadius: 13, backgroundColor: palette.crimsonBg, marginTop: -8 },
  errorText: { color: palette.crimson, fontFamily: 'InstrumentMedium', fontSize: 12, lineHeight: 17 },
  shiftCard: { padding: 16, gap: 8, backgroundColor: '#FEC700', borderRadius: 20, shadowColor: '#141413', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.08, shadowRadius: 10, elevation: 2 },
  shiftHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  shiftEyebrow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  shiftLabel: { color: '#141413', fontFamily: 'InstrumentMedium', fontSize: 12, lineHeight: 16, fontWeight: '600', letterSpacing: 0.6 },
  shiftTime: { color: '#141413', fontFamily: 'LexendBold', fontSize: 25, lineHeight: 32, fontWeight: 'normal', marginTop: 2 },
  shiftMeta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingTop: 2 },
  shiftDuration: { color: '#141413', fontFamily: 'InstrumentMedium', fontSize: 13, lineHeight: 18 },
  shiftPunch: { color: '#141413', fontFamily: 'InstrumentMedium', fontSize: 13, lineHeight: 18 },
  shiftNote: { color: '#57554E', fontFamily: 'InstrumentMedium', fontSize: 12, lineHeight: 17 },
  shiftPunchAction: { minHeight: 36, marginTop: 3, borderRadius: 999, backgroundColor: 'rgba(20,20,19,0.93)', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  shiftPunchActionText: { color: '#FFFFFF', fontFamily: 'InstrumentMedium', fontSize: 11, lineHeight: 15 },
  primary: { minHeight: 42, marginTop: 4, borderRadius: 999, backgroundColor: palette.text, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  primaryText: { color: palette.bg, fontFamily: 'InstrumentMedium', fontSize: 12, lineHeight: 16, fontWeight: 'normal' },
  statsRow: { flexDirection: 'row', gap: 8 },
  stat: { flex: 1, minWidth: 0, minHeight: 74, borderRadius: 16, borderWidth: 1, borderColor: palette.outline, backgroundColor: palette.surfaceLow, padding: 11, gap: 2 },
  statValue: { fontFamily: 'LexendBold', fontSize: 20, lineHeight: 25, fontWeight: 'normal' },
  statPresent: { color: palette.emerald },
  statLate: { color: (palette.mode === 'dark' ? '#F59E0B' : '#904D00') },
  statLogged: { color: palette.text },
  statLabel: { color: palette.textMuted, fontFamily: 'InstrumentMedium', fontSize: 11, lineHeight: 15 },
  calendarSection: { gap: 8 },
  calendarHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  calendarTitle: { color: palette.text, fontFamily: 'LexendBold', fontSize: 18, lineHeight: 24, fontWeight: 'normal', flexShrink: 1 },
  legend: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  legendDot: { width: 6, height: 6, borderRadius: 3 },
  legendText: { color: palette.textMuted, fontFamily: 'InstrumentMedium', fontSize: 9, lineHeight: 12 },
  dotPresent: { backgroundColor: palette.emerald },
  dotLate: { backgroundColor: (palette.mode === 'dark' ? '#F59E0B' : '#904D00') },
  dotLeave: { backgroundColor: palette.crimson },
  monthControls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 6, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth, borderColor: palette.outline },
  calendarSummary: { flex: 1, color: palette.textMuted, fontFamily: 'InstrumentMedium', fontSize: 12, lineHeight: 16, textAlign: 'center' },
  monthButton: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 18, backgroundColor: palette.surfaceHigh },
  monthDisabled: { opacity: 0.35 },
  monthArrow: { color: palette.primary, fontSize: 20, fontWeight: '700', lineHeight: 22 },
  calendarGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-start', columnGap: 0, rowGap: 3 },
  weekday: { width: '14.2857%', color: palette.textMuted, textAlign: 'center', fontFamily: 'InstrumentMedium', fontSize: 10, lineHeight: 15, paddingBottom: 3 },
  dayCell: { width: '14.2857%', height: 44, marginBottom: 2, alignItems: 'center', justifyContent: 'center', borderRadius: 12 },
  dayClosed: { backgroundColor: palette.surfaceHigh },
  dayPresent: { backgroundColor: palette.surfaceLow },
  dayLate: { backgroundColor: palette.amberBg },
  dayLeave: { backgroundColor: palette.crimsonBg },
  daySelected: { backgroundColor: palette.primary },
  dayText: { color: palette.text, fontFamily: 'InstrumentMedium', fontSize: 12, lineHeight: 16 },
  dayTextPresent: { color: palette.emerald },
  dayTextLate: { color: (palette.mode === 'dark' ? '#F59E0B' : '#904D00') },
  dayTextLeave: { color: palette.crimson },
  dayTextSelected: { color: palette.onPrimary },
  dayDot: { width: 5, height: 5, borderRadius: 3, marginTop: 1 },
  dotSelected: { backgroundColor: '#FEC700' },
  punchSection: { gap: 10 },
  selectedDayHeader: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 },
  selectedDayTitle: { color: palette.text, fontFamily: 'LexendBold', fontSize: 18, lineHeight: 24, fontWeight: 'normal', flexShrink: 1 },
  selectedDaySummary: { color: palette.textMuted, fontFamily: 'InstrumentMedium', fontSize: 10, lineHeight: 14, textAlign: 'right' },
  punchHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  punchHeading: { color: palette.textMuted, fontFamily: 'InstrumentMedium', fontSize: 10, lineHeight: 14, letterSpacing: 0.8 },
  punchRow: { minHeight: 54, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, borderTopWidth: 1, borderColor: palette.outline, paddingVertical: 9 },
  punchRowTitle: { color: palette.text, fontFamily: 'InstrumentMedium', fontSize: 14, lineHeight: 19, fontWeight: '600' },
  punchRowDetail: { color: palette.textMuted, fontFamily: 'InstrumentMedium', fontSize: 12, lineHeight: 16, marginTop: 1 },
  punchRowTime: { color: palette.text, fontFamily: 'InstrumentMedium', fontSize: 14, lineHeight: 19, fontWeight: '600', flexShrink: 0 },
  punchRowMuted: { color: palette.textMuted },
  status: { overflow: 'hidden', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, fontFamily: 'InstrumentMedium', fontSize: 10, lineHeight: 14, fontWeight: '600', textTransform: 'capitalize' },
  approved: { backgroundColor: palette.emeraldBg, color: palette.emerald },
  rejected: { backgroundColor: palette.crimsonBg, color: palette.crimson },
  pending: { backgroundColor: palette.amberBg, color: (palette.mode === 'dark' ? '#FBBF24' : '#2F1500') },
  statusOff: { backgroundColor: palette.surfaceHigh, color: palette.textMuted },
  empty: { color: palette.textMuted, fontFamily: 'InstrumentMedium', fontSize: 12, lineHeight: 17, paddingVertical: 12 },
  leaveSection: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: palette.outline, paddingTop: 6 },
  leaveToggle: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48 },
  leaveCount: { color: palette.textMuted, fontFamily: 'InstrumentMedium', fontSize: 11, lineHeight: 15, marginTop: 2 },
  cardHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  cardTitle: { color: palette.text, fontFamily: 'LexendBold', fontSize: 14, lineHeight: 19, fontWeight: 'normal' },
  cardSub: { color: palette.textMuted, fontFamily: 'InstrumentMedium', fontSize: 11, lineHeight: 15, marginTop: 2 },
  secondary: { minHeight: 34, justifyContent: 'center', paddingHorizontal: 11, backgroundColor: palette.purpleBg, borderRadius: 999 },
  secondaryText: { color: palette.primary, fontFamily: 'InstrumentMedium', fontSize: 11, lineHeight: 15, fontWeight: '600' },
  leaveRow: { flexDirection: 'row', alignItems: 'center', gap: 8, borderTopWidth: StyleSheet.hairlineWidth, borderColor: palette.outline, paddingVertical: 11 },
  logDate: { color: palette.text, fontFamily: 'InstrumentMedium', fontSize: 12, lineHeight: 16, fontWeight: '600' },
  logTime: { color: palette.textMuted, fontFamily: 'InstrumentMedium', fontSize: 11, lineHeight: 15, marginTop: 3 },
  reviewNote: { color: palette.primary, fontFamily: 'InstrumentMedium', fontSize: 10, lineHeight: 14, marginTop: 3 },
  modalRoot: { flex: 1, backgroundColor: palette.bg },
  modalHeader: { minHeight: 62, paddingHorizontal: 18, paddingTop: 8, backgroundColor: palette.bg, borderBottomWidth: 1, borderColor: palette.outline, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  modalTitle: { color: palette.text, fontFamily: 'LexendBold', fontSize: 17, lineHeight: 22, fontWeight: 'normal' },
  close: { color: palette.primary, fontFamily: 'InstrumentMedium', fontSize: 12, lineHeight: 16 },
  cameraWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 18 },
  camera: { width: '100%', maxWidth: 440, height: 360, overflow: 'hidden', borderRadius: 18 },
  cameraFrame: { position: 'absolute', width: 220, height: 220, borderWidth: 3, borderColor: '#FFFFFF', borderRadius: 24, top: '50%', marginTop: -135, alignSelf: 'center' },
  cameraHint: { color: palette.textMuted, fontFamily: 'InstrumentMedium', fontSize: 12, lineHeight: 17, marginTop: 18, textAlign: 'center' },
  permissionBox: { flex: 1, padding: 24, justifyContent: 'center' },
  modalCopy: { color: palette.textMuted, fontFamily: 'InstrumentMedium', fontSize: 12, lineHeight: 17, marginBottom: 10 },
  scanOk: { color: palette.emerald, fontFamily: 'LexendBold', fontSize: 17, lineHeight: 23, fontWeight: 'normal', textAlign: 'center', marginBottom: 8 },
  rescan: { minHeight: 42, alignItems: 'center', justifyContent: 'center', marginTop: 7 },
  disabled: { opacity: 0.5 },
  leaveForm: { padding: 18, paddingBottom: 40 },
  fieldLabel: { color: palette.text, fontFamily: 'InstrumentMedium', fontSize: 11, lineHeight: 15, fontWeight: '600', marginTop: 12, marginBottom: 5 },
  input: { minHeight: 44, paddingHorizontal: 11, borderRadius: 10, borderWidth: 1, borderColor: palette.outline, backgroundColor: palette.surface, color: palette.text, fontFamily: 'InstrumentMedium', fontSize: 12 },
  reasonInput: { minHeight: 90, paddingTop: 10, textAlignVertical: 'top' },
});

const styleCache = new Map<StitchPalette, ReturnType<typeof makeStyles>>();
function useStyles() {
  const { palette } = useAppTheme();
  let styles = styleCache.get(palette);
  if (!styles) { styles = makeStyles(palette); styleCache.set(palette, styles); }
  return styles;
}
