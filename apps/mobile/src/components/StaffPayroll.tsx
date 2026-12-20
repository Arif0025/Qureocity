import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFonts } from 'expo-font';
import { supabase } from '../lib/supabase';
import { formatRevenue } from '../lib/revenue';
import { dateInputProps, toDmy } from '../lib/dateInput';
import { useAppTheme, type StitchPalette } from '../theme/ThemeContext';
import { ConfirmationLayer, useConfirmation } from './ThemedConfirmation';
import Icon from './Icon';
import { Collapsible, FadeSwap, PopIn, TurningChevron } from './Motion';

type DayStatus = 'worked' | 'paid_leave' | 'unpaid_leave' | 'absent' | 'review';
type PayrollDay = {
  date: string; status: DayStatus; calculated_status?: DayStatus; edited?: boolean; note?: string | null;
  worked_hours: number | null; scheduled_hours: number | null; undertime_hours?: number; overtime_hours?: number;
};
type Adjustment = { id: string; kind: 'bonus' | 'deduction' | 'advance'; amount: number; note: string };
type Breakdown = {
  salary_type?: 'monthly' | 'hourly';
  monthly_base: number | null;
  hourly_salary?: number | null;
  prorated_base: number;
  working_days: number;
  eligible_days: number;
  payroll_hourly_rate?: number;
  grace_minutes?: number;
  paid_leave_days: number;
  paid_leave_hours?: number;
  unpaid_leave_days: number;
  absence_days: number;
  worked_hours?: number;
  unpaid_leave_deduction: number;
  absence_deduction: number;
  undertime_hours: number;
  overtime_hours: number;
  undertime_deduction: number;
  overtime_amount: number;
  final_salary: number;
  review_days: number;
  can_finalize: boolean;
  finalized_at?: string;
  paid_on?: string | null;
  paid_method?: string | null;
  paid_note?: string | null;
  adjustments?: Adjustment[];
  bonus_total?: number;
  deduction_total?: number;
  days: PayrollDay[];
};

const statusLabel: Record<DayStatus, string> = {
  worked: 'Worked', paid_leave: 'Paid leave', unpaid_leave: 'Unpaid leave', absent: 'Absent', review: 'Fix punches',
};
const editableStatuses: Exclude<DayStatus, 'review'>[] = ['worked', 'paid_leave', 'unpaid_leave', 'absent'];
const adjustmentLabel = { bonus: 'Bonus', deduction: 'Deduction', advance: 'Advance' } as const;
const methodLabel: Record<string, string> = { cash: 'Cash', upi: 'UPI', bank: 'Bank transfer', other: 'Other' };

const message = (cause: unknown, fallback: string) => (cause as { message?: string })?.message || fallback;
const hours = (value: unknown) => Number(value ?? 0).toFixed(2).replace(/\.00$/, '') + ' h';
const validDate = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};
const istToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const dayLabel = (value: string) => new Date(value + 'T12:00:00Z').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const monthLabel = (value: string) => new Date(value + 'T12:00:00Z').toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const parseHours = (value: string) => {
  if (!value.trim()) return null;
  const parsed = Number(value.trim());
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 24 ? parsed : NaN;
};

export default function StaffPayroll({ employeeId, month, revision, setupRevision, onJoiningDateChange, onEditRate }: {
  employeeId: string; month: string; revision: unknown; setupRevision: string; onJoiningDateChange: (value: string) => void; onEditRate: () => void;
}) {
  const { palette } = useAppTheme();
  const { confirm } = useConfirmation();
  const [fontsLoaded] = useFonts({ LexendBold: require('../../assets/Lexend-Bold.ttf'), InstrumentMedium: require('../../assets/InstrumentSans-Medium.ttf') });
  const styles = useMemo(() => makeStyles(palette), [palette]);
  // The last loaded month stays on the card (dimmed) while the next month loads, then slides in.
  const [loaded, setLoaded] = useState<{ month: string; data: Breakdown | null }>({ month: '', data: null });
  const payroll = loaded.month === month ? loaded.data : null;
  const previousMonth = useRef(month);
  const slideFrom = month > previousMonth.current ? 1 : month < previousMonth.current ? -1 : 0;
  useEffect(() => { if (loaded.month === month) previousMonth.current = month; }, [loaded.month, month]);
  const [open, setOpen] = useState(false);
  const [joiningDate, setJoiningDate] = useState('');
  const [joiningDraft, setJoiningDraft] = useState('');
  const [rateDraft, setRateDraft] = useState('');
  const [editing, setEditing] = useState<'joining' | 'rate' | null>(null);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  // Day editor
  const [editDay, setEditDay] = useState<string | null>(null);
  const [dayStatus, setDayStatus] = useState<Exclude<DayStatus, 'review'>>('worked');
  const [dayUnder, setDayUnder] = useState('');
  const [dayOver, setDayOver] = useState('');
  const [dayNote, setDayNote] = useState('');
  // Extra lines
  const [adjKind, setAdjKind] = useState<Adjustment['kind']>('bonus');
  const [adjAmount, setAdjAmount] = useState('');
  const [adjNote, setAdjNote] = useState('');
  // Payment
  const [payOn, setPayOn] = useState(istToday());
  const [payMethod, setPayMethod] = useState('upi');
  const [payNote, setPayNote] = useState('');
  const [daysOpen, setDaysOpen] = useState(false);
  const heading = fontsLoaded ? styles.lexend : null;
  const body = fontsLoaded ? styles.instrument : null;

  useEffect(() => {
    let active = true;
    void supabase.from('employees').select('joining_date').eq('id', employeeId).single().then(result => {
      if (active && !result.error) setJoiningDate(result.data?.joining_date ?? '');
    });
    return () => { active = false; };
  }, [employeeId, reload]);

  useEffect(() => {
    let active = true;
    setError('');
    void supabase.rpc('admin_staff_payroll', { p_employee_id: employeeId, p_month_start: month }).then(result => {
      if (!active) return;
      if (result.error) { setLoaded({ month, data: null }); setError(result.error.message); }
      else setLoaded({ month, data: result.data as Breakdown });
    });
    return () => { active = false; };
  }, [employeeId, month, reload, revision, setupRevision]);

  const refresh = () => setReload(current => current + 1);
  async function run(action: () => PromiseLike<{ error: unknown }>, fallback: string) {
    setBusy(true);
    setError('');
    try {
      const result = await action();
      if (result.error) throw result.error;
      refresh();
      return true;
    } catch (cause) { setError(message(cause, fallback)); return false; }
    finally { setBusy(false); }
  }

  function openEditor(kind: 'joining' | 'rate') {
    setError('');
    if (editing === kind) { setEditing(null); return; }
    if (kind === 'joining') setJoiningDraft(joiningDate);
    else setRateDraft(String(payroll?.payroll_hourly_rate ?? 50));
    setEditing(kind);
  }
  async function saveJoining() {
    const value = joiningDraft.trim();
    if (!validDate(value)) { setError('Enter the joining date as DD-MM-YYYY, for example 16-11-2026.'); return; }
    if (await run(() => supabase.rpc('admin_set_staff_joining_date', { p_employee_id: employeeId, p_joining_date: value }), 'Could not set the joining date.')) {
      setEditing(null);
      setJoiningDate(value);
      onJoiningDateChange(value);
    }
  }
  async function saveRate() {
    const value = Number(rateDraft.trim());
    if (!rateDraft.trim() || !Number.isFinite(value) || value < 0 || value > 100000) { setError('Enter an hourly amount between 0 and 1,00,000.'); return; }
    if (await run(() => supabase.rpc('admin_set_payroll_hourly_rate', { p_rate: value }), 'Could not save the hourly rate.')) setEditing(null);
  }

  function startDayEdit(day: PayrollDay) {
    if (confirmed) return;
    if (editDay === day.date) { setEditDay(null); return; }
    setError('');
    setEditDay(day.date);
    setDayStatus(day.status === 'review' ? 'worked' : day.status);
    setDayUnder(day.edited && day.status === 'worked' && day.undertime_hours != null ? String(Number(day.undertime_hours)) : '');
    setDayOver(day.edited && day.status === 'worked' && day.overtime_hours != null ? String(Number(day.overtime_hours)) : '');
    setDayNote(day.note ?? '');
  }
  async function saveDay(reset = false) {
    if (!editDay) return;
    const under = parseHours(dayUnder);
    const over = parseHours(dayOver);
    if (!reset && (Number.isNaN(under) || Number.isNaN(over))) { setError('Hours must be between 0 and 24.'); return; }
    const ok = await run(() => supabase.rpc('admin_set_payroll_day', {
      p_employee_id: employeeId, p_day: editDay, p_status: reset ? null : dayStatus,
      p_undertime_hours: reset || dayStatus !== 'worked' ? null : under,
      p_overtime_hours: reset || dayStatus !== 'worked' ? null : over,
      p_note: reset ? null : dayNote,
    }), 'Could not change this day.');
    if (ok) setEditDay(null);
  }

  async function addAdjustment() {
    const amount = Number(adjAmount.trim());
    if (!adjAmount.trim() || !Number.isFinite(amount) || amount <= 0 || amount > 1000000) { setError('Enter an amount between 1 and 10,00,000.'); return; }
    const ok = await run(() => supabase.rpc('admin_add_payroll_adjustment', {
      p_employee_id: employeeId, p_month_start: month, p_kind: adjKind, p_amount: amount, p_note: adjNote,
    }), 'Could not add this line.');
    if (ok) { setAdjAmount(''); setAdjNote(''); }
  }
  const removeAdjustment = (item: Adjustment) => confirm(`Remove this ${adjustmentLabel[item.kind].toLowerCase()}?`, `${formatRevenue(item.amount)}${item.note ? ' · ' + item.note : ''}`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Remove', style: 'destructive', onPress: () => void run(() => supabase.rpc('admin_remove_payroll_adjustment', { p_adjustment_id: item.id }), 'Could not remove this line.') },
  ]);

  const askConfirm = () => confirm('Confirm salary?', `This locks ${monthLabel(month)} at ${formatRevenue(payroll?.final_salary ?? 0)}. Later changes won't alter it unless you reopen the month.`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Confirm salary', onPress: () => void run(() => supabase.rpc('admin_staff_payroll', { p_employee_id: employeeId, p_month_start: month, p_finalize: true }), 'Could not confirm the salary.') },
  ]);
  async function markPaid() {
    if (!validDate(payOn.trim()) || payOn.trim() > istToday()) { setError('Enter the paid date as DD-MM-YYYY, not in the future.'); return; }
    await run(() => supabase.rpc('admin_mark_payroll_paid', {
      p_employee_id: employeeId, p_month_start: month, p_paid: true, p_paid_on: payOn.trim(), p_method: payMethod, p_note: payNote,
    }), 'Could not record the payment.');
  }
  const undoPaid = () => confirm('Undo payment?', 'The salary stays confirmed, but it will no longer be marked as paid.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Undo payment', style: 'destructive', onPress: () => void run(() => supabase.rpc('admin_mark_payroll_paid', { p_employee_id: employeeId, p_month_start: month, p_paid: false }), 'Could not undo the payment.') },
  ]);
  const reopen = () => confirm('Reopen this month?', 'Pay will be recalculated from attendance and your edits, and you can change it again.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Reopen', onPress: () => void run(() => supabase.rpc('admin_reopen_payroll', { p_employee_id: employeeId, p_month_start: month }), 'Could not reopen this month.') },
  ]);

  const hourly = payroll?.salary_type === 'hourly';
  const rate = payroll?.payroll_hourly_rate ?? 50;
  const confirmed = Boolean(payroll?.finalized_at);
  const paid = Boolean(payroll?.paid_on);
  const stateLabel = paid ? 'Paid' : confirmed ? 'Confirmed' : 'Estimate';
  // The summary card shows whatever month is loaded (the previous one, dimmed, while the next loads).
  const cardPayroll = loaded.data;
  const cardMonth = loaded.month || month;
  const cardPaid = Boolean(cardPayroll?.paid_on);
  const cardConfirmed = Boolean(cardPayroll?.finalized_at);
  const cardState = cardPaid ? 'Paid' : cardConfirmed ? 'Confirmed' : 'Estimate';
  const cardHourly = cardPayroll?.salary_type === 'hourly';
  const row = (label: string, value: string, tone?: 'minus' | 'plus') =>
    <View key={label} style={styles.row}>
      <Text style={[styles.rowLabel, body]}>{label}</Text>
      <Text style={[styles.rowValue, body, tone === 'minus' && styles.minus, tone === 'plus' && styles.plus]}>{value}</Text>
    </View>;
  const chip = (label: string, selected: boolean, onPress: () => void, key = label) =>
    <Pressable key={key} accessibilityRole="button" accessibilityState={{ selected }} disabled={busy} onPress={onPress}
      style={[styles.pill, selected && styles.pillActive]}>
      <Text style={[styles.pillText, body, selected && styles.pillTextActive]}>{label}</Text>
    </Pressable>;

  return <>
    {/* Summary card: tap for the full, editable breakdown. */}
    <Pressable accessibilityRole="button" accessibilityLabel={`Payroll for ${monthLabel(month)}, ${stateLabel.toLowerCase()} ${payroll ? formatRevenue(payroll.final_salary) : ''}`}
      accessibilityHint="Opens the payroll details" onPress={() => { setError(''); setOpen(true); }} style={styles.card}>
      <FadeSwap swapKey={loaded.month || 'none'} direction={slideFrom}><View style={{ gap: 6, opacity: loaded.month === month ? 1 : 0.5 }}>
      <View style={styles.headerRow}>
        <Text style={[styles.cardEyebrow, body]}>Payroll · {monthLabel(cardMonth)}</Text>
        <View style={[styles.statePill, cardPaid ? styles.statePaid : cardConfirmed ? styles.stateConfirmed : null]}>
          <Text style={[styles.stateText, body, (cardPaid || cardConfirmed) && styles.stateTextStrong]}>{cardState}</Text>
        </View>
      </View>
      {cardPayroll ? <>
        <View style={styles.cardTotalRow}>
          <Text style={[styles.cardTotal, heading]}>{formatRevenue(cardPayroll.final_salary)}</Text>
          <Icon name="chevronRight" size={20} color={palette.textMuted} />
        </View>
        <Text style={[styles.hint, body]}>
          {cardHourly ? `${hours(cardPayroll.worked_hours)} worked` : `${cardPayroll.eligible_days} of ${cardPayroll.working_days} days`}
          {` · ${cardPayroll.absence_days} absent · ${cardPayroll.paid_leave_days + cardPayroll.unpaid_leave_days} leave`}
          {cardPayroll.review_days ? ` · ${cardPayroll.review_days} to fix` : ''}
        </Text>
      </> : <Text style={[error ? styles.error : styles.hint, body]} numberOfLines={2}>{error || 'Calculating payroll…'}</Text>}
      </View></FadeSwap>
    </Pressable>

    <Modal visible={open} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => { if (!busy) setOpen(false); }}>
      <SafeAreaView style={styles.sheet} edges={['top', 'bottom']}>
        <View style={styles.sheetHeader}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.cardEyebrow, body]}>{stateLabel}</Text>
            <Text accessibilityRole="header" style={[styles.title, heading]}>Payroll · {monthLabel(month)}</Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="Close payroll" hitSlop={10} disabled={busy} onPress={() => setOpen(false)}>
            <Icon name="close" size={22} color={palette.text} />
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={styles.sheetBody} keyboardShouldPersistTaps="handled">
          <View style={styles.actions}>
            <Pressable accessibilityRole="button" disabled={busy} onPress={() => { setOpen(false); onEditRate(); }} style={styles.pill}>
              <Text style={[styles.pillText, body]}>Base salary</Text>
            </Pressable>
            {chip(`Joining ${toDmy(joiningDate) || 'not set'}`, editing === 'joining', () => openEditor('joining'), 'joining')}
            {chip(`Hourly rate ${formatRevenue(rate)}`, editing === 'rate', () => openEditor('rate'), 'rate')}
          </View>

          {editing ? <PopIn key={editing}><View style={styles.editor}>
            <Text style={[styles.hint, body]}>{editing === 'joining'
              ? 'Pay is counted from this date. Days before it are not paid or deducted.'
              : 'Applies to all staff: deductions and overtime on monthly salaries.'}</Text>
            <View style={styles.editorRow}>
              {editing === 'joining'
                ? <TextInput accessibilityLabel="Joining date, DD-MM-YYYY" placeholderTextColor={palette.textMuted}
                  {...dateInputProps(joiningDraft, setJoiningDraft)} style={[styles.input, body]} />
                : <TextInput accessibilityLabel="Hourly rate in rupees" placeholder="50" placeholderTextColor={palette.textMuted}
                  keyboardType="decimal-pad" value={rateDraft} onChangeText={setRateDraft} maxLength={9} style={[styles.input, body]} />}
              <Pressable accessibilityRole="button" disabled={busy} onPress={() => void (editing === 'joining' ? saveJoining() : saveRate())} style={[styles.save, busy && styles.dim]}>
                <Text style={[styles.saveText, body]}>{busy ? 'Saving…' : 'Save'}</Text>
              </Pressable>
            </View>
          </View></PopIn> : null}

          {error ? <Text accessibilityRole="alert" style={[styles.error, body]}>{error}</Text> : null}
          {!payroll && !error ? <Text style={[styles.hint, body]}>Calculating payroll…</Text> : null}

          {payroll ? <>
            <View>
              {hourly ? <>
                {row('Hourly salary', formatRevenue(payroll.hourly_salary ?? 0))}
                {row('Hours worked', hours(payroll.worked_hours))}
                {row(`Paid leave · ${payroll.paid_leave_days} days`, hours(payroll.paid_leave_hours))}
                {row('Unpaid leave', `${payroll.unpaid_leave_days} days`)}
                {row('Absent', `${payroll.absence_days} days`)}
              </> : <>
                {row('Eligible days', `${payroll.eligible_days} of ${payroll.working_days}`)}
                {row('Monthly base', formatRevenue(payroll.monthly_base ?? 0))}
                {row('Eligible base', formatRevenue(payroll.prorated_base))}
                {row(`Paid leave · ${payroll.paid_leave_days} days`, 'No deduction')}
                {row(`Unpaid leave · ${payroll.unpaid_leave_days} days`, '−' + formatRevenue(payroll.unpaid_leave_deduction), payroll.unpaid_leave_deduction ? 'minus' : undefined)}
                {row(`Absent · ${payroll.absence_days} days`, '−' + formatRevenue(payroll.absence_deduction), payroll.absence_deduction ? 'minus' : undefined)}
                {row(`Undertime · ${hours(payroll.undertime_hours)}`, '−' + formatRevenue(payroll.undertime_deduction), payroll.undertime_deduction ? 'minus' : undefined)}
                {row(`Overtime · ${hours(payroll.overtime_hours)}`, '+' + formatRevenue(payroll.overtime_amount), payroll.overtime_amount ? 'plus' : undefined)}
              </>}
              {(payroll.adjustments ?? []).map(item => (
                <View key={item.id} style={styles.row}>
                  <Text style={[styles.rowLabel, body]} numberOfLines={2}>{adjustmentLabel[item.kind]}{item.note ? ' · ' + item.note : ''}</Text>
                  <View style={styles.inlineRight}>
                    <Text style={[styles.rowValue, body, item.kind === 'bonus' ? styles.plus : styles.minus]}>{item.kind === 'bonus' ? '+' : '−'}{formatRevenue(item.amount)}</Text>
                    {!confirmed ? <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${adjustmentLabel[item.kind]}`} hitSlop={10} disabled={busy} onPress={() => removeAdjustment(item)}>
                      <Icon name="close" size={16} color={palette.textMuted} />
                    </Pressable> : null}
                  </View>
                </View>
              ))}
              <View style={styles.totalRow}>
                <Text style={[styles.totalLabel, body]}>{stateLabel === 'Estimate' ? 'Estimated pay' : stateLabel}</Text>
                <FadeSwap swapKey={payroll.final_salary}><Text style={[styles.total, heading]}>{formatRevenue(payroll.final_salary)}</Text></FadeSwap>
              </View>
              <Text style={[styles.hint, body]}>
                {hourly
                  ? 'Hourly pay = hours worked plus paid leave hours, times the hourly salary, plus or minus extra lines.'
                  : `Deductions and overtime at ${formatRevenue(rate)}/h. Differences under ${payroll.grace_minutes ?? 30} min a day are ignored.`}
              </Text>
            </View>

            {/* Payment state */}
            <FadeSwap swapKey={paid ? 'paid' : confirmed ? 'confirmed' : 'open'}>
            {confirmed ? <View style={styles.section}>
              <Text style={[styles.sectionTitle, heading]}>{paid ? 'Paid' : 'Record payment'}</Text>
              {paid ? <>
                {row('Paid on', toDmy(payroll.paid_on))}
                {row('Method', methodLabel[payroll.paid_method ?? ''] ?? payroll.paid_method ?? '')}
                {payroll.paid_note ? row('Note', payroll.paid_note) : null}
                <Pressable accessibilityRole="button" disabled={busy} onPress={undoPaid} style={styles.linkButton}>
                  <Text style={[styles.linkText, body]}>Undo payment</Text>
                </Pressable>
              </> : <>
                <View style={styles.actions}>{Object.keys(methodLabel).map(key => chip(methodLabel[key], payMethod === key, () => setPayMethod(key), key))}</View>
                <View style={styles.editorRow}>
                  <TextInput accessibilityLabel="Paid date, DD-MM-YYYY" {...dateInputProps(payOn, setPayOn)} placeholderTextColor={palette.textMuted} style={[styles.input, body]} />
                </View>
                <TextInput accessibilityLabel="Payment note" value={payNote} onChangeText={setPayNote} maxLength={500}
                  placeholder="Note (optional), e.g. reference number" placeholderTextColor={palette.textMuted} style={[styles.input, body]} />
                <View style={styles.actions}>
                  <Pressable accessibilityRole="button" disabled={busy} onPress={() => void markPaid()} style={[styles.finalize, busy && styles.dim]}>
                    <Text style={[styles.finalizeText, body]}>Mark as paid</Text>
                  </Pressable>
                  <Pressable accessibilityRole="button" disabled={busy} onPress={reopen} style={[styles.pill, styles.pillTall]}>
                    <Text style={[styles.pillText, body]}>Reopen month</Text>
                  </Pressable>
                </View>
              </>}
            </View> : <View style={styles.section}>
              {payroll.review_days ? <Text style={[styles.error, body]}>
                Fix or change the days marked "Fix punches" before confirming.
              </Text> : null}
              {payroll.can_finalize ? <Pressable accessibilityRole="button" disabled={busy} onPress={askConfirm} style={[styles.finalize, busy && styles.dim]}>
                <Text style={[styles.finalizeText, body]}>Confirm salary</Text>
              </Pressable> : !payroll.review_days ? <Text style={[styles.hint, body]}>You can confirm the salary once the month has ended.</Text> : null}
            </View>}
            </FadeSwap>

            {/* Extra lines */}
            {!confirmed ? <View style={styles.section}>
              <Text style={[styles.sectionTitle, heading]}>Add bonus or deduction</Text>
              <View style={styles.actions}>{(['bonus', 'deduction', 'advance'] as const).map(kind => chip(adjustmentLabel[kind], adjKind === kind, () => setAdjKind(kind), kind))}</View>
              <View style={styles.editorRow}>
                <View style={styles.amountField}>
                  <Text style={[styles.rupee, heading]}>₹</Text>
                  <TextInput accessibilityLabel="Amount in rupees" value={adjAmount} onChangeText={setAdjAmount} keyboardType="decimal-pad" maxLength={10}
                    placeholder="Amount" placeholderTextColor={palette.textMuted} style={[styles.amountText, body]} />
                </View>
                <Pressable accessibilityRole="button" disabled={busy} onPress={() => void addAdjustment()} style={[styles.save, busy && styles.dim]}>
                  <Text style={[styles.saveText, body]}>Add</Text>
                </Pressable>
              </View>
              <TextInput accessibilityLabel="Note" value={adjNote} onChangeText={setAdjNote} maxLength={500}
                placeholder="Note (optional), e.g. festival bonus" placeholderTextColor={palette.textMuted} style={[styles.input, body]} />
            </View> : null}

            {/* Day by day */}
            <View style={styles.section}>
              <Pressable accessibilityRole="button" accessibilityState={{ expanded: daysOpen }} onPress={() => { setDaysOpen(open => !open); setEditDay(null); }} style={styles.headerRow}>
                <Text style={[styles.sectionTitle, heading]}>Days · {payroll.days.length}{payroll.days.some(day => day.edited) ? ` · ${payroll.days.filter(day => day.edited).length} changed` : ''}</Text>
                <TurningChevron open={daysOpen}><Icon name="chevronRight" size={18} color={palette.textMuted} /></TurningChevron>
              </Pressable>
              <Collapsible open={daysOpen}><View style={{ gap: 8 }}>
              <Text style={[styles.hint, body]}>{confirmed ? 'Reopen the month to change a day.' : 'Tap a day to change its status, for example absent to paid leave.'}</Text>
              {payroll.days.length === 0 ? <Text style={[styles.hint, body]}>No past scheduled days this month yet.</Text> : null}
              {payroll.days.map(day => {
                const active = editDay === day.date;
                const tone = day.status === 'absent' || day.status === 'review' ? styles.minus
                  : day.status === 'paid_leave' ? styles.plus : null;
                return <View key={day.date}>
                  <Pressable accessibilityRole="button" accessibilityState={{ expanded: active, disabled: confirmed }} disabled={confirmed || busy}
                    accessibilityLabel={`${dayLabel(day.date)}, ${statusLabel[day.status]}${day.edited ? ', changed by admin' : ''}`}
                    onPress={() => startDayEdit(day)} style={styles.row}>
                    <View style={{ flexShrink: 1 }}>
                      <Text style={[styles.rowLabel, body]}>{dayLabel(day.date)}</Text>
                      {day.status === 'worked' && day.worked_hours != null ? <Text style={[styles.hint, body]}>
                        {hours(day.worked_hours)} of {hours(day.scheduled_hours)}
                        {Number(day.undertime_hours) ? ` · −${hours(day.undertime_hours)}` : ''}{Number(day.overtime_hours) ? ` · +${hours(day.overtime_hours)}` : ''}
                      </Text> : null}
                      {day.edited ? <Text style={[styles.hint, body]} numberOfLines={1}>Changed from {statusLabel[day.calculated_status ?? day.status].toLowerCase()}{day.note ? ' · ' + day.note : ''}</Text> : null}
                    </View>
                    <Text style={[styles.rowValue, body, tone]}>{statusLabel[day.status]}{day.edited ? ' •' : ''}</Text>
                  </Pressable>
                  <Collapsible open={active}><View style={styles.dayEditor}>
                    <View style={styles.actions}>{editableStatuses.map(status => chip(statusLabel[status], dayStatus === status, () => setDayStatus(status), status))}</View>
                    {dayStatus === 'worked' ? <View style={styles.editorRow}>
                      <TextInput accessibilityLabel="Undertime hours, leave empty to calculate" value={dayUnder} onChangeText={setDayUnder} keyboardType="decimal-pad" maxLength={5}
                        placeholder="Undertime h (auto)" placeholderTextColor={palette.textMuted} style={[styles.input, body]} />
                      <TextInput accessibilityLabel="Overtime hours, leave empty to calculate" value={dayOver} onChangeText={setDayOver} keyboardType="decimal-pad" maxLength={5}
                        placeholder="Overtime h (auto)" placeholderTextColor={palette.textMuted} style={[styles.input, body]} />
                    </View> : null}
                    <TextInput accessibilityLabel="Reason" value={dayNote} onChangeText={setDayNote} maxLength={500}
                      placeholder="Reason (optional)" placeholderTextColor={palette.textMuted} style={[styles.input, body]} />
                    <View style={styles.actions}>
                      <Pressable accessibilityRole="button" disabled={busy} onPress={() => void saveDay()} style={[styles.save, busy && styles.dim]}>
                        <Text style={[styles.saveText, body]}>{busy ? 'Saving…' : 'Save day'}</Text>
                      </Pressable>
                      {day.edited ? <Pressable accessibilityRole="button" disabled={busy} onPress={() => void saveDay(true)} style={[styles.pill, styles.pillTall]}>
                        <Text style={[styles.pillText, body]}>Use calculated</Text>
                      </Pressable> : null}
                    </View>
                  </View></Collapsible>
                </View>;
              })}
              </View></Collapsible>
            </View>
          </> : null}
        </ScrollView>
        <ConfirmationLayer active={open} />
      </SafeAreaView>
    </Modal>
  </>;
}

function makeStyles(p: StitchPalette) {
  return StyleSheet.create({
    lexend: { fontFamily: 'LexendBold', fontWeight: 'normal' },
    instrument: { fontFamily: 'InstrumentMedium' },
    card: { backgroundColor: p.surface, borderColor: p.outline, borderWidth: StyleSheet.hairlineWidth, borderRadius: 20, padding: 16, gap: 6 },
    cardEyebrow: { color: p.textMuted, fontSize: 13 },
    cardTotalRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    cardTotal: { color: p.text, fontSize: 28 },
    statePill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, backgroundColor: p.surfaceHigh },
    stateConfirmed: { backgroundColor: p.purpleBg },
    statePaid: { backgroundColor: p.emeraldBg },
    stateText: { color: p.textMuted, fontSize: 12 },
    stateTextStrong: { color: p.text },
    sheet: { flex: 1, backgroundColor: p.bg },
    sheetHeader: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 8 },
    sheetBody: { paddingHorizontal: 20, paddingBottom: 48, gap: 14 },
    headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    title: { color: p.text, fontSize: 22 },
    section: { gap: 8, paddingTop: 6 },
    sectionTitle: { color: p.text, fontSize: 17 },
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
    pill: { borderRadius: 999, borderWidth: StyleSheet.hairlineWidth, borderColor: p.outline, paddingHorizontal: 12, paddingVertical: 7 },
    pillTall: { paddingVertical: 10, paddingHorizontal: 16 },
    pillActive: { backgroundColor: p.primary, borderColor: p.primary },
    pillText: { color: p.text, fontSize: 13 },
    pillTextActive: { color: p.onPrimary },
    editor: { gap: 8 },
    editorRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
    dayEditor: { gap: 8, paddingVertical: 10 },
    input: { flex: 1, color: p.text, fontSize: 15, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: p.outline },
    amountField: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: p.outline },
    rupee: { color: p.text, fontSize: 18 },
    amountText: { flex: 1, color: p.text, fontSize: 17, paddingVertical: 10 },
    save: { borderRadius: 999, backgroundColor: p.primary, paddingHorizontal: 16, paddingVertical: 10 },
    saveText: { color: p.onPrimary, fontSize: 14 },
    dim: { opacity: 0.5 },
    hint: { color: p.textMuted, fontSize: 12, lineHeight: 17 },
    error: { color: p.crimson, fontSize: 13, lineHeight: 18 },
    row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: p.outline, gap: 12 },
    rowLabel: { color: p.text, fontSize: 14, flexShrink: 1 },
    rowValue: { color: p.text, fontSize: 14 },
    inlineRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    minus: { color: p.crimson },
    plus: { color: p.emerald },
    totalRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', paddingTop: 14, paddingBottom: 6 },
    totalLabel: { color: p.textMuted, fontSize: 14 },
    total: { color: p.text, fontSize: 24 },
    finalize: { alignSelf: 'flex-start', borderRadius: 999, backgroundColor: p.accentYellow, paddingHorizontal: 18, paddingVertical: 10 },
    finalizeText: { color: p.onAccentYellow, fontSize: 14 },
    linkButton: { alignSelf: 'flex-start', paddingVertical: 8 },
    linkText: { color: p.crimson, fontSize: 14 },
  });
}
