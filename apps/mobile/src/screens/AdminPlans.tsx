import StaggeredEntrance from '../components/StaggeredEntrance';
import Icon from '../components/Icon';
import { isPlanEventDate, partyBookingWindow, planAgeRange, planPrice, planVisitHours, planWholeNumber } from '../../../../lib/planValidation';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import SlidingTabIndicator from '../components/SlidingTabIndicator';
import { usePlanFormTheme } from '../theme/planFormTheme';
import { useAppTheme } from '../theme/ThemeContext';
import { useFonts } from 'expo-font';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Easing, Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { supabase } from '../lib/supabase';
import { dayPassDraft, dayPassDuration, dayPassPayload, type DayPassPlan } from '../lib/dayPass';
import { formatRevenue } from '../lib/revenue';
import AdminPartyAvailability from './AdminPartyAvailability';
import SpecialDayQr from '../components/SpecialDayQr';

type PlanKind = 'recurring' | 'special' | 'party' | 'dayPass';
type Plan = { id: string; name: string; description: string | null; plan_type: 'recurring' | 'special'; event_date: string | null; event_dates: string[]; code: string | null; validity_value: number; validity_unit: 'days' | 'weeks' | 'months'; hours_per_visit: number; max_visits: number | null; allowed_weekdays: number[]; min_age: number | null; max_age: number | null; price: number; active: boolean };
type PartyPlan = { id: string; name: string; description: string | null; price: number; kids_count: number; adults_count: number; includes_cake: boolean; includes_snacks: boolean; decorations_type: string | null; duration_minutes: number; area_type: 'party_room' | 'entire_play_area'; active: boolean };
type PlanForm = { name: string; description: string; eventDates: string[]; code: string; validityValue: string; validityUnit: 'days' | 'weeks' | 'months'; hours: string; maxVisits: string; weekdays: number[]; minAge: string; maxAge: string; price: string; active: boolean };
type PartyForm = { name: string; description: string; price: string; kids: string; adults: string; cake: boolean; snacks: boolean; decorations: string; duration: string; area: 'party_room' | 'entire_play_area'; active: boolean };
type RosterMember = { child_id: string; child_name: string; parent_name: string; phone: string; started_on?: string | null; expires_on?: string | null; event_date?: string; currently_active?: boolean; pass_id?: string; attendance_status?: 'not_attended' | 'on_site' | 'attended'; };
const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const emptyPlan = (kind: 'recurring' | 'special'): PlanForm => ({ name: '', description: '', eventDates: [], code: '', validityValue: '1', validityUnit: 'months', hours: '2', maxVisits: '', weekdays: [0, 1, 3, 4, 5, 6], minAge: '', maxAge: '', price: '', active: true });
const emptyParty: PartyForm = { name: '', description: '', price: '', kids: '0', adults: '0', cake: false, snacks: false, decorations: '', duration: '60', area: 'party_room', active: true };
type PlanSelection = { kind: 'recurring'; plan: Plan } | { kind: 'special'; plan: Plan }
  | { kind: 'party'; plan: PartyPlan } | { kind: 'dayPass'; plan: DayPassPlan };
type PlanDialog = 'create' | 'detail' | 'form' | 'roster' | 'delete';
const categories = [
  { key: 'recurring', label: 'Members', heading: 'Memberships', badge: 'Membership' },
  { key: 'dayPass', label: 'Day Pass', heading: 'Day Passes', badge: 'Day Pass' },
  { key: 'special', label: 'Special Days', heading: 'Special Days', badge: 'Special Day' },
  { key: 'party', label: 'Party', heading: 'Party Packages', badge: 'Party Package' },
] as const;
const filters = [{ key: 'all', label: 'All' }, ...categories] as const;
const categoryFor = (kind: PlanKind) => categories.find(category => category.key === kind)!;
const dayPassColumns = 'id,name,duration_mins,price,active';
const cleanDate = (v: string) => v.slice(0, 10);

export default function AdminPlans({ onBack, initialAvailabilityOpen = false }: { onBack: () => void; initialAvailabilityOpen?: boolean }) {
  const { palette } = useAppTheme();
  const form = usePlanFormTheme();
  const [fontsLoaded] = useFonts({ LexendBold: require('../../assets/Lexend-Bold.ttf'), InstrumentMedium: require('../../assets/InstrumentSans-Medium.ttf') });
  const headline = fontsLoaded ? { fontFamily: 'LexendBold', fontWeight: 'normal' as const } : { fontWeight: '800' as const };
  const [kind, setKind] = useState<PlanKind | 'all'>(initialAvailabilityOpen ? 'party' : 'all');
  const filterTransition = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const animation = Animated.timing(filterTransition, {
      toValue: 1, duration: 230, easing: Easing.out(Easing.cubic), useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [kind, filterTransition]);
  const [availabilityOpen, setAvailabilityOpen] = useState(initialAvailabilityOpen);
  const [dialog, setDialog] = useState<PlanDialog | null>(null);
  const [qrPlan, setQrPlan] = useState<Plan | null>(null);
  const [selection, setSelection] = useState<PlanSelection | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const dialogProgress = useRef(new Animated.Value(0)).current;
  const editorProgress = useRef(new Animated.Value(0)).current;
  const editorEntryStarted = useRef(false);
  const editorEntryFrame = useRef<number | null>(null);
  const scrimProgress = useRef(new Animated.Value(0)).current;
  const animatingDialog = useRef(false);
  const mutationPending = useRef(false);
  const [dayPasses, setDayPasses] = useState<DayPassPlan[] | null>(null);
  const [dayPassError, setDayPassError] = useState<string | null>(null);
  const [dayForm, setDayForm] = useState(dayPassDraft);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [partyPlans, setPartyPlans] = useState<PartyPlan[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [loadedOnce, setLoadedOnce] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [formKind, setFormKind] = useState<PlanKind | null>(null);
  const [eventPickerOpen, setEventPickerOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [planForm, setPlanForm] = useState<PlanForm>(emptyPlan('recurring'));
  const [partyForm, setPartyForm] = useState<PartyForm>(emptyParty);
  const [roster, setRoster] = useState<RosterMember[]>([]);
  // Removing a child from a special day pass takes two taps: arm, then confirm.
  const [removeArmedId, setRemoveArmedId] = useState<string | null>(null);
  const [removingPassId, setRemovingPassId] = useState<string | null>(null);
  const [rosterLoading, setRosterLoading] = useState(false);

  useEffect(() => {
    if (!dialog || dialog === 'form') return;
    const enter = Animated.parallel([dialogProgress, scrimProgress].map(value => Animated.timing(value, {
      toValue: 1, duration: 240, easing: Easing.out(Easing.cubic), useNativeDriver: true,
    })));
    enter.start();
    return () => enter.stop();
  }, [dialog, dialogProgress, scrimProgress]);

  useEffect(() => () => {
    if (editorEntryFrame.current !== null) cancelAnimationFrame(editorEntryFrame.current);
    editorProgress.stopAnimation();
  }, [editorProgress]);

  const revealEditor = () => {
    if (editorEntryStarted.current) return;
    editorEntryStarted.current = true;
    editorEntryFrame.current = requestAnimationFrame(() => {
      editorEntryFrame.current = null;
      Animated.timing(editorProgress, {
        toValue: 1, duration: 180, easing: Easing.out(Easing.quad), useNativeDriver: true, isInteraction: false,
      }).start();
    });
  };

  const changeDialog = useCallback((next: PlanDialog | null) => {
    if (animatingDialog.current || next === dialog) return;
    setDialogError(null);
    if (next === 'form') {
      editorEntryStarted.current = false;
      editorProgress.setValue(0);
      scrimProgress.setValue(1);
      setDialog(next);
      return;
    }
    if (!dialog) {
      dialogProgress.setValue(0);
      setDialog(next);
      return;
    }
    Keyboard.dismiss();
    if (editorEntryFrame.current !== null) {
      cancelAnimationFrame(editorEntryFrame.current);
      editorEntryFrame.current = null;
    }
    animatingDialog.current = true;
    const outgoing = dialog === 'form' ? editorProgress : dialogProgress;
    const layers = next ? [outgoing] : [outgoing, scrimProgress];
    Animated.parallel(layers.map(value => Animated.timing(value, {
      toValue: 0, duration: 160, easing: Easing.in(Easing.quad), useNativeDriver: true,
    }))).start(({ finished }) => {
      animatingDialog.current = false;
      if (finished) {
        if (dialog === 'form') dialogProgress.setValue(0);
        setDialog(next);
      }
    });
  }, [dialog, dialogProgress, editorProgress, scrimProgress]);

  const loadDayPasses = useCallback(async () => {
    const { data, error: dayPassLoadError } = await supabase.from('day_pass_plans').select(dayPassColumns)
      .is('archived_at', null).order('active', { ascending: false }).order('duration_mins', { nullsFirst: false }).order('name');
    const missingCatalog = ['42P01', '42703', 'PGRST204', 'PGRST205'].includes(dayPassLoadError?.code ?? '');
    setDayPassError(dayPassLoadError
      ? missingCatalog ? 'Day Pass plans will be available after the database update.' : 'Day Pass plans couldn’t load. Pull to refresh.'
      : null);
    if (!dayPassLoadError) setDayPasses((data ?? []) as DayPassPlan[]);
  }, []);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    const [plansResult, partyResult, countResult] = await Promise.all([
      supabase.from('membership_plans').select('id,name,description,plan_type,event_date,event_dates,code,validity_value,validity_unit,hours_per_visit,max_visits,allowed_weekdays,min_age,max_age,price,active').order('created_at', { ascending: false }),
      supabase.from('party_plans').select('id,name,description,price,kids_count,adults_count,includes_cake,includes_snacks,decorations_type,duration_minutes,area_type,active').order('created_at', { ascending: false }),
      supabase.rpc('admin_plan_member_counts'),
      loadDayPasses(),
    ]);
    const problem = plansResult.error ?? partyResult.error ?? countResult.error;
    if (problem) setError(`${problem.message}${problem.code ? ` (${problem.code})` : ''}`);
    else {
      setPlans((plansResult.data as Plan[] | null) ?? []);
      setPartyPlans((partyResult.data as PartyPlan[] | null) ?? []);
      const next: Record<string, number> = {};
      for (const row of (countResult.data ?? []) as { plan_id: string; member_count: number }[]) next[row.plan_id] = Number(row.member_count);
      setCounts(next);
    }
    setLoading(false);
    setLoadedOnce(true);
  }, [loadDayPasses]);
  useEffect(() => { void load(); }, [load]);

  const refresh = async () => {
    setRefreshing(true);
    try {
      await load();
    } finally {
      setRefreshing(false);
    }
  };


  const entries = useMemo<PlanSelection[]>(() => [
    ...plans.map((plan): PlanSelection => plan.plan_type === 'recurring' ? { kind: 'recurring', plan } : { kind: 'special', plan }),
    ...(dayPasses ?? []).map(plan => ({ kind: 'dayPass' as const, plan })),
    ...partyPlans.map(plan => ({ kind: 'party' as const, plan })),
  ], [plans, dayPasses, partyPlans]);
  const selectedItem = entries.find(item => item.kind === selection?.kind && item.plan.id === selection.plan.id) ?? selection;

  const openDetails = useCallback((item: PlanSelection) => {
    setSelection(item);
    setDialogError(null);
    changeDialog('detail');
  }, [changeDialog]);
  const openForm = (nextKind: PlanKind, item?: PlanSelection) => {
    setEditingId(item?.plan.id ?? null);
    setFormKind(nextKind);
    if (item?.kind === 'party') {
      const plan = item.plan;
      setPartyForm({ name: plan.name, description: plan.description ?? '', price: String(plan.price), kids: String(plan.kids_count), adults: String(plan.adults_count), cake: plan.includes_cake, snacks: plan.includes_snacks, decorations: plan.decorations_type ?? '', duration: String(plan.duration_minutes), area: plan.area_type, active: plan.active });
    } else if (item?.kind === 'recurring' || item?.kind === 'special') {
      const plan = item.plan;
      setPlanForm({ name: plan.name, description: plan.description ?? '', eventDates: planDates(plan), code: plan.code ?? '', validityValue: String(plan.validity_value), validityUnit: plan.validity_unit, hours: String(plan.hours_per_visit), maxVisits: plan.max_visits == null ? '' : String(plan.max_visits), weekdays: plan.allowed_weekdays ?? [], minAge: plan.min_age == null ? '' : String(plan.min_age), maxAge: plan.max_age == null ? '' : String(plan.max_age), price: String(plan.price), active: plan.active });
    } else if (nextKind === 'party') setPartyForm(emptyParty);
    else if (nextKind === 'dayPass') setDayForm(dayPassDraft(item?.kind === 'dayPass' ? item.plan : undefined));
    else setPlanForm(emptyPlan(nextKind));
    setDialogError(null);
    changeDialog('form');
  };

  const savePlan = async () => {
    if (formKind !== 'recurring' && formKind !== 'special') return;
    const eventDates = [...new Set(planForm.eventDates)].sort();
    if (!planForm.name.trim()) { setDialogError('Plan name is required.'); return; }
    if (formKind === 'special' && (!eventDates.length || !eventDates.every(isPlanEventDate) || !/^[A-Z0-9]{2,10}$/i.test(planForm.code.trim()))) {
      setDialogError('Special-day plans need valid event dates and a 2–10 character code.');
      return;
    }
    if (formKind === 'recurring' && !planForm.weekdays.length) { setDialogError('Choose at least one allowed weekday.'); return; }
    const ages = planAgeRange(planForm.minAge, planForm.maxAge);
    if (typeof ages === 'string') { setDialogError(ages); return; }
    const price = planPrice(planForm.price);
    if (price === undefined) { setDialogError('Enter a non-negative price with up to eight digits and two decimal places.'); return; }
    const hours = planVisitHours(planForm.hours);
    if (hours === undefined) { setDialogError('Hours per visit must be at least 0.5.'); return; }
    const validity = formKind === 'special' ? 1 : planWholeNumber(planForm.validityValue, 1);
    if (validity === undefined) { setDialogError('Validity must be a positive whole number.'); return; }
    const maxVisits = formKind === 'recurring' && planForm.maxVisits.trim() ? planWholeNumber(planForm.maxVisits, 1) : null;
    if (maxVisits === undefined) { setDialogError('Enter a positive whole-number visit limit, or leave it blank for unlimited visits.'); return; }
    const payload = {
      name: planForm.name.trim(), description: planForm.description.trim() || null,
      plan_type: formKind, event_date: formKind === 'special' ? eventDates[0] : null,
      event_dates: formKind === 'special' ? eventDates : [],
      code: formKind === 'special' ? planForm.code.trim().toUpperCase() : null,
      validity_value: validity,
      validity_unit: formKind === 'special' ? 'weeks' : planForm.validityUnit,
      hours_per_visit: hours,
      max_visits: maxVisits,
      allowed_weekdays: formKind === 'special' ? [...new Set(eventDates.map(date => new Date(date + 'T00:00:00Z').getUTCDay()))].sort() : planForm.weekdays,
      ...ages,
      price, active: planForm.active,
    };
    await saveTo('membership_plans', payload);
  };

  const saveTo = async (tableName: 'membership_plans' | 'party_plans' | 'day_pass_plans', payload: Record<string, unknown>) => {
    if (mutationPending.current || animatingDialog.current) return;
    mutationPending.current = true;
    setSaving(true);
    setDialogError(null);
    try {
      if (tableName === 'party_plans' && payload.active && typeof payload.duration_minutes === 'number') {
        const { data: bookingHours } = await supabase.from('app_settings').select('party_booking_open_time,party_booking_close_time').eq('id', true).maybeSingle();
        const window = bookingHours && partyBookingWindow(bookingHours.party_booking_open_time, bookingHours.party_booking_close_time);
        if (window != null && payload.duration_minutes > window) {
          setDialogError(`An active package must fit within the ${window}-minute party booking window.`);
          return;
        }
      }
      const table = supabase.from(tableName);
      const operation = editingId ? table.update(payload).eq('id', editingId) : table.insert(payload);
      const { data, error: saveError } = await operation.select('id').maybeSingle();
      if (saveError || !data) { setDialogError(saveError?.message ?? 'Couldn’t save the plan.'); return; }
      await load();
      changeDialog(editingId ? 'detail' : null);
    } catch {
      setDialogError('Couldn’t save the plan. Try again.');
    } finally {
      mutationPending.current = false;
      setSaving(false);
    }
  };

  const saveForm = async () => {
    if (formKind === 'dayPass') {
      const payload = dayPassPayload(dayForm);
      if (typeof payload === 'string') { setDialogError(payload); return; }
      await saveTo('day_pass_plans', payload);
    } else if (formKind === 'party') {
      if (!partyForm.name.trim()) { setDialogError('Package name is required.'); return; }
      const price = planPrice(partyForm.price);
      const kids = planWholeNumber(partyForm.kids, 0);
      const adults = planWholeNumber(partyForm.adults, 0);
      const duration = planWholeNumber(partyForm.duration, 1);
      if (price === undefined) { setDialogError('Enter a valid non-negative package price with up to two decimal places.'); return; }
      if (kids === undefined || adults === undefined) { setDialogError('Guest counts must be whole numbers of 0 or more.'); return; }
      if (duration === undefined) { setDialogError('Duration must be a positive whole number of minutes.'); return; }
      await saveTo('party_plans', {
        name: partyForm.name.trim(), description: partyForm.description.trim() || null,
        price, kids_count: kids, adults_count: adults,
        includes_cake: partyForm.cake, includes_snacks: partyForm.snacks, decorations_type: partyForm.decorations.trim() || null,
        duration_minutes: duration, area_type: partyForm.area, active: partyForm.active,
      });
    } else await savePlan();
  };

  const deletePlan = async () => {
    if (!selectedItem || mutationPending.current || animatingDialog.current) return;
    mutationPending.current = true;
    setSaving(true);
    setDialogError(null);
    try {
      const { kind: selectedKind, plan } = selectedItem;
      const operation = selectedKind === 'dayPass'
        ? supabase.from('day_pass_plans').update({ archived_at: new Date().toISOString(), active: false })
        : supabase.from(selectedKind === 'party' ? 'party_plans' : 'membership_plans').delete();
      const { data, error: deleteError } = await operation.eq('id', plan.id).select('id').maybeSingle();
      if (deleteError || !data) { setDialogError(deleteError?.message ?? 'Couldn’t delete the plan.'); return; }
      changeDialog(null);
      void load();
    } catch {
      setDialogError('Couldn’t delete the plan. Try again.');
    } finally {
      mutationPending.current = false;
      setSaving(false);
    }
  };

  const removeSpecialPass = async (member: RosterMember) => {
    if (!member.pass_id || removingPassId) return;
    if (removeArmedId !== member.pass_id) { setRemoveArmedId(member.pass_id); return; }
    setRemovingPassId(member.pass_id);
    setDialogError('');
    const { error: removeError } = await supabase.rpc('admin_remove_special_pass', { p_pass_id: member.pass_id });
    setRemovingPassId(null);
    setRemoveArmedId(null);
    if (removeError) {
      // play_sessions keeps a link to a pass that was used for a check-in.
      setDialogError(removeError.code === '23503'
        ? `${member.child_name} already checked in with this pass, so it can't be removed.`
        : removeError.message);
      return;
    }
    setRoster(current => current.filter(item => item.pass_id !== member.pass_id));
    void load();
  };

  const openRoster = async (plan: Plan) => {
    setRoster([]);
    setRemoveArmedId(null);
    setRosterLoading(true);
    changeDialog('roster');
    const { data, error: rosterError } = await supabase.rpc('admin_list_plan_members');
    if (rosterError) setDialogError(rosterError.message);
    else {
      const all = (data as { plan_id: string; members: RosterMember[] }[] | null) ?? [];
      setRoster(all.find(row => row.plan_id === plan.id)?.members ?? []);
    }
    setRosterLoading(false);
  };
  const dismissDialog = () => {
    if (eventPickerOpen) { setEventPickerOpen(false); return; }
    if (mutationPending.current) return;
    if (dialog === 'delete') changeDialog('form');
    else if (dialog === 'roster' || (dialog === 'form' && editingId)) changeDialog('detail');
    else changeDialog(null);
  };

  const titleStyle = [headline, { color: palette.text }];
  const bodyStyle = { color: palette.text, fontSize: 14, ...(fontsLoaded ? { fontFamily: 'InstrumentMedium' } : {}) };
  const muted = { color: palette.textMuted };
  const availability = (<>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: availabilityOpen }}
          onPress={() => setAvailabilityOpen(open => !open)}
          style={[styles.row, styles.pill, { backgroundColor: palette.surfaceLow }]}>
          <Text style={{ color: palette.text, fontWeight: '600' }}>Party booking availability</Text>
          <Text style={{ color: palette.textMuted }}>{availabilityOpen ? '−' : '+'}</Text>
        </Pressable>
        {availabilityOpen ? <AdminPartyAvailability /> : null}
      </>);

  const modalTitle = dialog === 'create' ? 'New Plan' :
    dialog === 'form' ? editingId ? 'Edit Plan' : 'New Plan' :
    dialog === 'delete' ? 'Delete plan?' : dialog === 'roster' ? 'Member Roster' : selectedItem?.plan.name;
  const editorOpen = dialog === 'form';
  const ContentFrame = editorOpen ? SafeAreaView : View;

  return (
    <View style={[styles.root, { backgroundColor: palette.bg }]}>
      <ScrollView contentContainerStyle={styles.screenContent} showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={palette.primary} />}>
        <View style={styles.row}>
          <Text accessibilityRole="header" style={[titleStyle, styles.heading]}>Plans</Text>
          <Pressable accessibilityRole="button" onPress={() => changeDialog('create')} style={[form.save, styles.newPlan]}>
            <Icon name="plus" size={14} color={form.saveText.color} />
            <Text style={form.saveText}>New Plan</Text>
          </Pressable>
        </View>
        <View accessibilityRole="tablist" style={[styles.filters, { backgroundColor: palette.surface }]}>
          <SlidingTabIndicator index={filters.findIndex(item => item.key === kind)} count={filters.length}
            inset={4} gap={3} color={palette.surfaceHighest} />
          {filters.map(item => (
            <Pressable key={item.key} accessibilityRole="tab" accessibilityState={{ selected: kind === item.key }}
              onPress={() => {
                if (kind === item.key) return;
                filterTransition.setValue(0);
                setKind(item.key);
              }} style={styles.filter}>
              <Text numberOfLines={1} adjustsFontSizeToFit style={[bodyStyle, styles.caption, kind !== item.key && muted]}>{item.label}</Text>
            </Pressable>
          ))}
        </View>
        {error ? <Text accessibilityRole="alert" style={{ color: palette.crimson }}>{error}</Text> : null}
        <Animated.View style={{ opacity: filterTransition, transform: [{
          translateY: filterTransition.interpolate({ inputRange: [0, 1], outputRange: [6, 0] }),
        }] }}>
          {kind === 'party' && initialAvailabilityOpen ? availability : null}
          {loadedOnce && categories.filter(category => kind === 'all' || kind === category.key).map(category => {
            const items = entries.filter(item => item.kind === category.key);
            const pending = category.key === 'dayPass' && dayPassError;
            const subtitle = category.key === 'recurring'
              ? items.reduce((total, item) => total + (counts[item.plan.id] ?? 0), 0) + ' registrations'
              : category.key === 'party' ? 'Private rooms' : category.key === 'special' ? 'Single entry' : 'Walk-ins';
            return (
              <View key={category.key} style={styles.section}>
                <StaggeredEntrance>
                  <View style={styles.sectionHeading}>
                    <View style={styles.row}>
                      <Text accessibilityRole="header" style={[titleStyle, styles.sectionTitle]}>{category.heading}</Text>
                      <Text style={[bodyStyle, styles.caption, muted]}>{subtitle}</Text>
                    </View>
                    {pending ? <Text style={[bodyStyle, muted]}>{pending}</Text> : null}
                    {!pending && !loading && items.length === 0 ? (
                      <Text style={[bodyStyle, muted]}>No {category.heading.toLowerCase()} yet.</Text>
                    ) : null}
                  </View>
                </StaggeredEntrance>
                {items.map((item, index) => (
                  <PlanListCard key={item.plan.id} item={item} index={index}
                    count={counts[item.plan.id] ?? 0} fontsLoaded={fontsLoaded} onPress={openDetails} />
                ))}
              </View>
            );
          })}
          {kind === 'party' && !initialAvailabilityOpen ? availability : null}
        </Animated.View>
      </ScrollView>

      <Modal visible={dialog !== null} transparent animationType="none" onRequestClose={dismissDialog}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[styles.modalFrame, editorOpen && styles.editorFrame]}>
          <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.scrim, { opacity: scrimProgress }]} />
          {!editorOpen ? <Pressable accessible={false} onPress={dismissDialog} style={StyleSheet.absoluteFill} /> : null}
          <Animated.View key={editorOpen ? 'editor' : 'dialog'} accessibilityViewIsModal style={[
            editorOpen ? styles.editorScreen : styles.dialog,
            { backgroundColor: editorOpen ? palette.bg : palette.surface, borderColor: palette.outline },
            !editorOpen && { opacity: dialogProgress, transform: [
              { translateY: dialogProgress.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) },
              { scale: dialogProgress.interpolate({ inputRange: [0, 1], outputRange: [0.97, 1] }) },
            ] },
          ]}>
            {dialog === 'detail' && selectedItem ? (
              <ScrollView bounces={false} showsVerticalScrollIndicator={false}>
                <PlanSurface kind={selectedItem.kind}>
                  <PlanSummary item={selectedItem} count={counts[selectedItem.plan.id] ?? 0} fontsLoaded={fontsLoaded} detail
                    onClose={dismissDialog}
                    onQr={selectedItem.kind === 'special' && selectedItem.plan.code ? () => setQrPlan(selectedItem.plan as Plan) : undefined} />
                  <PlanDetails item={selectedItem} fontsLoaded={fontsLoaded} />
                  {selectedItem.kind === 'recurring' || selectedItem.kind === 'special' ? (
                    <Pressable accessibilityRole="button" onPress={() => void openRoster(selectedItem.plan)} style={[styles.row, styles.rosterButton]}>
                      <Text style={bodyStyle}>View member roster</Text><Icon name="chevronRight" size={16} color={palette.text} />
                    </Pressable>
                  ) : null}
                  <Pressable accessibilityRole="button" onPress={() => openForm(selectedItem.kind, selectedItem)} style={form.save}>
                    <Text style={form.saveText}>Edit Plan</Text>
                  </Pressable>
                </PlanSurface>
              </ScrollView>
            ) : (
              <ContentFrame style={editorOpen ? styles.editorSafeArea : styles.dialogBody}
                accessibilityElementsHidden={eventPickerOpen}
                importantForAccessibility={eventPickerOpen ? 'no-hide-descendants' : 'auto'}>
                <View style={[styles.row, styles.dialogHeader, editorOpen && styles.editorHeader]}>
                  <Pressable accessibilityRole="button" accessibilityLabel={editingId && dialog === 'form' ? 'Back to plan details' : 'Close plan dialog'}
                    onPress={dismissDialog} disabled={saving} style={[styles.closeButton, { backgroundColor: palette.surfaceHigh }]}>
                    <Icon name={dialog === 'form' || dialog === 'roster' || dialog === 'delete' ? 'chevronLeft' : 'close'} size={18} color={palette.text} />
                  </Pressable>
                  <Text accessibilityRole="header" numberOfLines={1} style={[titleStyle, styles.heading, styles.grow]}>{modalTitle}</Text>
                  {dialog === 'form' && formKind ? <Text style={[bodyStyle, styles.badge, { backgroundColor: palette.purpleBg }]}>{categoryFor(formKind).badge}</Text> : null}
                </View>
                <Animated.ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
                  onLayout={editorOpen ? revealEditor : undefined}
                  automaticallyAdjustKeyboardInsets={!editorOpen} style={editorOpen && [styles.editorScroll, { opacity: editorProgress }]}
                  contentContainerStyle={[styles.dialogContent, editorOpen && styles.editorContent]}>
                  {dialog === 'create' ? categories.map(category => (
                    <Pressable key={category.key} accessibilityRole="button" disabled={category.key === 'dayPass' && (!dayPasses || !!dayPassError)}
                      onPress={() => openForm(category.key)}
                      style={[styles.row, styles.createOption, { backgroundColor: palette.surfaceLow },
                        category.key === 'dayPass' && (!dayPasses || !!dayPassError) && styles.pressed]}>
                      <Text style={bodyStyle}>{category.badge}</Text>
                      <Icon name="chevronRight" size={16} color={palette.textMuted} />
                    </Pressable>
                  )) : null}
                  {dialog === 'form' && formKind ? (
                    <>
                      {formKind === 'party' ? (
                        <>
                          <Field label="Plan name" value={partyForm.name} onChangeText={name => setPartyForm(current => ({ ...current, name }))} />
                          <FormGroup title="Pricing">
                            <StepField label="Price (₹)" value={partyForm.price} onChangeText={price => setPartyForm(current => ({ ...current, price }))} decimal />
                          </FormGroup>
                          <FormGroup title="Package details">
                            <Field label="Children included" value={partyForm.kids} onChangeText={kids => setPartyForm(current => ({ ...current, kids }))} keyboardType="number-pad" />
                            <Field label="Adults included" value={partyForm.adults} onChangeText={adults => setPartyForm(current => ({ ...current, adults }))} keyboardType="number-pad" />
                            <Field label="Duration in minutes" value={partyForm.duration} onChangeText={duration => setPartyForm(current => ({ ...current, duration }))} keyboardType="number-pad" />
                            <ChoiceRow label="Area" options={[['party_room', 'Party room'], ['entire_play_area', 'Entire play area']]} value={partyForm.area} onSelect={value => setPartyForm(current => ({ ...current, area: value as PartyForm['area'] }))} />
                            <BooleanRow label="Includes cake" value={partyForm.cake} onChange={cake => setPartyForm(current => ({ ...current, cake }))} />
                            <BooleanRow label="Includes snacks" value={partyForm.snacks} onChange={snacks => setPartyForm(current => ({ ...current, snacks }))} />
                            <Field label="Decoration details" value={partyForm.decorations} onChangeText={decorations => setPartyForm(current => ({ ...current, decorations }))} />
                          </FormGroup>
                          <Field label="Perks & summary" value={partyForm.description} onChangeText={description => setPartyForm(current => ({ ...current, description }))} multiline />
                        </>
                      ) : formKind === 'dayPass' ? (
                        <>
                          <Field label="Plan name" value={dayForm.name} onChangeText={name => setDayForm(current => ({ ...current, name }))} maxLength={80} />
                          <FormGroup title="Pricing">
                            <StepField label="Price (₹)" value={dayForm.price} onChangeText={price => setDayForm(current => ({ ...current, price }))} decimal />
                          </FormGroup>
                          <FormGroup title="Duration">
                            <BooleanRow label="Unlimited play" value={dayForm.unlimited} onChange={unlimited => setDayForm(current => ({ ...current, unlimited }))} />
                            {!dayForm.unlimited ? <StepField label="Duration in minutes" value={dayForm.minutes} minimum={1}
                              step={15} onChangeText={minutes => setDayForm(current => ({ ...current, minutes }))} /> : null}
                          </FormGroup>
                        </>
                      ) : formKind === 'recurring' ? (
                        <RecurringPlanEditor value={planForm} setValue={setPlanForm} />
                      ) : (
                        <>
                          <Field label="Plan name" value={planForm.name} onChangeText={name => setPlanForm(current => ({ ...current, name }))} />
                          <FormGroup title="Pricing">
                            <StepField label="Price (₹)" value={planForm.price} onChangeText={price => setPlanForm(current => ({ ...current, price }))} decimal />
                          </FormGroup>
                          <FormGroup title="Age range">
                            <StepField label="Minimum age (optional)" value={planForm.minAge} onChangeText={minAge => setPlanForm(current => ({ ...current, minAge }))} />
                            <StepField label="Maximum age (optional)" value={planForm.maxAge} onChangeText={maxAge => setPlanForm(current => ({ ...current, maxAge }))} />
                          </FormGroup>
                          {formKind === 'special' ? (
                            <FormGroup title="Event">
                              <Pressable accessibilityRole="button" accessibilityLabel="Choose event dates"
                                accessibilityState={{ expanded: eventPickerOpen }}
                                disabled={saving} onPress={() => { Keyboard.dismiss(); setEventPickerOpen(true); }}
                                style={[form.input, styles.row]}>
                                <Text numberOfLines={2} style={[bodyStyle, styles.grow, !planForm.eventDates.length && muted]}>
                                  {planForm.eventDates.length ? planForm.eventDates.map(formatEventDate).join(' · ') : 'Choose event dates'}
                                </Text>
                                <Icon name="calendar" size={18} color={palette.primary} />
                              </Pressable>
                              <Field label="Special-day code · 2–10 letters/numbers" value={planForm.code} onChangeText={code => setPlanForm(current => ({ ...current, code: code.toUpperCase() }))} />
                              <Field label="Hours per visit" value={planForm.hours} onChangeText={hours => setPlanForm(current => ({ ...current, hours }))} keyboardType="decimal-pad" />
                            </FormGroup>
                          ) : (
                            <>
                              <FormGroup title="Validity">
                                <Field label="Validity amount" value={planForm.validityValue} onChangeText={validityValue => setPlanForm(current => ({ ...current, validityValue }))} keyboardType="number-pad" />
                                <ChoiceRow label="Validity unit" options={[['days', 'Days'], ['weeks', 'Weeks'], ['months', 'Months']]} value={planForm.validityUnit} onSelect={value => setPlanForm(current => ({ ...current, validityUnit: value as PlanForm['validityUnit'] }))} />
                              </FormGroup>
                              <FormGroup title="Visits">
                                <Field label="Hours per visit" value={planForm.hours} onChangeText={hours => setPlanForm(current => ({ ...current, hours }))} keyboardType="decimal-pad" />
                                <Field label="Maximum visits · blank for unlimited" value={planForm.maxVisits} onChangeText={maxVisits => setPlanForm(current => ({ ...current, maxVisits }))} keyboardType="number-pad" />
                              </FormGroup>
                              <FormGroup title="Available days">
                                <View style={styles.weekdays}>{weekdays.map((day, index) => {
                                  const available = planForm.weekdays.includes(index);
                                  return (
                                    <Pressable key={day} accessibilityRole="checkbox" accessibilityState={{ checked: available }}
                                      onPress={() => setPlanForm(current => ({ ...current, weekdays: available ? current.weekdays.filter(item => item !== index) : [...current.weekdays, index].sort() }))}
                                      style={[form.weekday, available && form.selected]}>
                                      <Text style={[form.optionText, available && form.selectedText]}>{day}</Text>
                                    </Pressable>
                                  );
                                })}</View>
                              </FormGroup>
                            </>
                          )}
                          <Field label="Perks & summary" value={planForm.description} onChangeText={description => setPlanForm(current => ({ ...current, description }))} multiline />
                        </>
                      )}
                      <FormGroup title="Availability">
                        <BooleanRow accentColor={palette.primary} label={(formKind === 'party' ? partyForm.active : formKind === 'dayPass' ? dayForm.active : planForm.active) ? 'Active' : 'Inactive'}
                          value={formKind === 'party' ? partyForm.active : formKind === 'dayPass' ? dayForm.active : planForm.active}
                          onChange={active => {
                            if (formKind === 'party') setPartyForm(current => ({ ...current, active }));
                            else if (formKind === 'dayPass') setDayForm(current => ({ ...current, active }));
                            else setPlanForm(current => ({ ...current, active }));
                          }} />
                      </FormGroup>
                      {editingId ? (
                        <Pressable accessibilityRole="button" disabled={saving} onPress={() => changeDialog('delete')}
                          style={[styles.dangerButton, { borderColor: palette.crimson }]}>
                          <Text style={[bodyStyle, { color: palette.crimson }]}>Delete plan</Text>
                        </Pressable>
                      ) : null}
                    </>
                  ) : null}
                  {dialog === 'delete' && selectedItem ? (
                    <Text style={[bodyStyle, muted]}>
                      {selectedItem.kind === 'dayPass'
                        ? `${selectedItem.plan.name} will be removed from Plans and check-in. Previous visits keep their recorded details.`
                        : `Delete ${selectedItem.plan.name}? This removes it from the available plans.`}
                    </Text>
                  ) : null}
                  {dialog === 'roster' ? (
                    rosterLoading ? <ActivityIndicator color={palette.primary} /> :
                    roster.length === 0 && !dialogError ? <Text style={[bodyStyle, muted]}>No registrations for this plan.</Text> :
                    roster.map((member, index) => (
                      <View key={`${member.child_id}-${index}`} style={[styles.createOption, { backgroundColor: palette.surfaceLow }, member.pass_id ? styles.rosterPassRow : null]}>
                        <View style={styles.rosterPassText}>
                          <Text style={bodyStyle}>{member.child_name}</Text>
                          <Text style={[bodyStyle, styles.caption, muted]}>{member.parent_name} · {member.phone}</Text>
                          <Text style={[bodyStyle, styles.caption, muted]}>{member.event_date ? `Event ${member.event_date}` : `${member.started_on ?? '—'} to ${member.expires_on ?? 'No expiry'}`}</Text>
                        </View>
                        {member.pass_id ? (
                          member.attendance_status && member.attendance_status !== 'not_attended' ? (
                            <Text style={[bodyStyle, styles.caption, muted]}>{member.attendance_status === 'on_site' ? 'On site' : 'Attended'}</Text>
                          ) : (
                            <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${member.child_name} from this pass`}
                              disabled={Boolean(removingPassId)} onPress={() => void removeSpecialPass(member)}
                              style={[styles.rosterRemove, { backgroundColor: palette.crimsonBg }]}>
                              {removingPassId === member.pass_id ? <ActivityIndicator size="small" color={palette.crimson} /> :
                                <Text style={[bodyStyle, styles.rosterRemoveText, { color: palette.crimson }]}>{removeArmedId === member.pass_id ? 'Tap to confirm' : 'Remove'}</Text>}
                            </Pressable>
                          )
                        ) : null}
                      </View>
                    ))
                  ) : null}
                  {dialogError ? <Text accessibilityRole="alert" style={{ color: palette.crimson }}>{dialogError}</Text> : null}
                </Animated.ScrollView>
                {dialog === 'form' || dialog === 'delete' ? (
                  <View style={[styles.actions, { borderColor: palette.outline }, editorOpen && styles.editorActions]}>
                    <Pressable accessibilityRole="button" disabled={saving} onPress={dismissDialog}
                      style={[form.option, editorOpen && styles.editorCancel]}>
                      <Text style={form.optionText}>Cancel</Text>
                    </Pressable>
                    <Pressable accessibilityRole="button" disabled={saving}
                      onPress={() => void (dialog === 'delete' ? deletePlan() : saveForm())}
                      style={[form.save, editorOpen && styles.editorSave, editorOpen && dialog === 'form' && { backgroundColor: palette.primary }, dialog === 'delete' && { backgroundColor: palette.crimsonBg }]}>
                      {saving ? <ActivityIndicator color={dialog === 'delete' ? palette.crimson : palette.onPrimary} /> :
                        <Text style={dialog === 'delete' ? [form.saveText, { color: palette.crimson }] : [form.saveText, editorOpen && dialog === 'form' && { color: palette.onPrimary }]}>
                          {dialog === 'delete' ? 'Delete plan' : editingId ? 'Save Changes' : 'Create Plan'}
                        </Text>}
                    </Pressable>
                  </View>
                ) : null}
              </ContentFrame>
            )}
            {editorOpen && eventPickerOpen ? (
              <EventDatePicker selectedDates={planForm.eventDates} onCancel={() => setEventPickerOpen(false)}
                onApply={eventDates => {
                  setPlanForm(current => ({ ...current, eventDates }));
                  setEventPickerOpen(false);
                }} />
            ) : null}
          </Animated.View>
        </KeyboardAvoidingView>
      </Modal>
      <SpecialDayQr open={qrPlan !== null} name={qrPlan?.name ?? ''} code={qrPlan?.code ?? ''}
        dates={qrPlan ? compactDates(planDates(qrPlan)) : ''} fontsLoaded={fontsLoaded} onClose={() => setQrPlan(null)} />
    </View>
  );
}

function Field({ label, value, onChangeText, keyboardType, multiline = false, maxLength }: { label: string; value: string; onChangeText: (value: string) => void; keyboardType?: 'number-pad' | 'decimal-pad' | 'default'; multiline?: boolean; maxLength?: number }) {
  const form = usePlanFormTheme();
  return <><Text style={form.label}>{label}</Text><TextInput accessibilityLabel={label} value={value} onChangeText={onChangeText} keyboardType={keyboardType ?? 'default'} multiline={multiline} maxLength={maxLength} placeholder={label} placeholderTextColor={form.optionText.color} style={[form.input, multiline && styles.multilineInput]} /></>;
}
function BooleanRow({ label, value, onChange, accentColor }: { label: string; value: boolean; onChange: (value: boolean) => void; accentColor?: string }) {
  const form = usePlanFormTheme();
  const { palette } = useAppTheme();
  return <View style={styles.booleanRow}><Text style={form.label}>{label}</Text><Switch accessibilityLabel={label} value={value} onValueChange={onChange} trackColor={{ false: form.option.borderColor, true: accentColor ?? form.save.backgroundColor }} thumbColor={value ? (accentColor ? palette.onPrimary : form.saveText.color) : form.input.color} /></View>;
}
function ChoiceRow({ label, value, options, onSelect, accentColor }: { label: string; value: string; options: string[][]; onSelect: (value: string) => void; accentColor?: string }) {
  const form = usePlanFormTheme();
  return <View><Text style={form.label}>{label}</Text><View style={styles.choiceRow}>{options.map(([option, text]) => { const selected = value === option; return <Pressable key={option} accessibilityRole="radio" accessibilityState={{ selected }} onPress={() => onSelect(option)} style={[form.option, selected && form.selected, selected && accentColor && { borderColor: accentColor, backgroundColor: accentColor + '22' }]}><Text style={[form.optionText, selected && form.selectedText, selected && accentColor && { color: accentColor }]}>{text}</Text></Pressable>; })}</View></View>;
}

function RecurringPlanEditor({ value, setValue }: { value: PlanForm; setValue: React.Dispatch<React.SetStateAction<PlanForm>> }) {
  const { palette } = useAppTheme();
  const form = usePlanFormTheme();
  const [customValidity, setCustomValidity] = useState(() => !validityPresets.some(([amount, unit]) => amount === value.validityValue && unit === value.validityUnit));
  const accent = palette.primary;
  const selectedDays = value.weekdays;
  const presets: Array<{ label: string; days: number[] }> = [
    { label: 'All', days: [0, 1, 2, 3, 4, 5, 6] },
    { label: 'Weekdays', days: [1, 2, 3, 4, 5] },
    { label: 'Weekends', days: [0, 6] },
  ];
  const setPresetDays = (days: number[]) => setValue(current => ({ ...current, weekdays: [...days] }));
  const stepNumber = (field: 'price' | 'minAge' | 'maxAge' | 'maxVisits', direction: number, amount = 1) => {
    setValue(current => {
      const existing = Number(current[field].replace(',', '.'));
      const start = Number.isFinite(existing) ? existing : 0;
      const next = Math.max(0, Math.round((start + direction * amount) * 100) / 100);
      const text = next === 0 && (field === 'minAge' || field === 'maxAge') && direction < 0 ? '' : String(next);
      return { ...current, [field]: text };
    });
  };
  const presetSelected = (amount: string, unit: PlanForm['validityUnit']) => value.validityValue === amount && value.validityUnit === unit;
  const selectValidity = (amount: string, unit: PlanForm['validityUnit']) => {
    setValue(current => ({ ...current, validityValue: amount, validityUnit: unit }));
    setCustomValidity(false);
  };
  const durationChoices: Array<{ label: string; amount: string; unit: PlanForm['validityUnit'] }> = [
    { label: '1 day', amount: '1', unit: 'days' },
    { label: '7 days', amount: '7', unit: 'days' },
    { label: '30 days', amount: '30', unit: 'days' },
    { label: '90 days', amount: '90', unit: 'days' },
    { label: '1 year', amount: '12', unit: 'months' },
  ];
  const dayLabels = [{ label: 'Mon', day: 1 }, { label: 'Tue', day: 2 }, { label: 'Wed', day: 3 }, { label: 'Thu', day: 4 }, { label: 'Fri', day: 5 }, { label: 'Sat', day: 6 }, { label: 'Sun', day: 0 }];
  const cardStyle = [styles.recurringCard, { backgroundColor: palette.surface, borderColor: palette.outline }];
  const headingStyle = [styles.recurringTitle, { color: palette.text, fontFamily: 'LexendBold' as const }];
  const quietStyle = [styles.recurringQuiet, { color: palette.textMuted }];
  const choice = (active: boolean) => [styles.recurringChip, { backgroundColor: active ? accent : palette.surfaceLow, borderColor: active ? accent : palette.outline }];
  const choiceText = (active: boolean) => [styles.recurringChipText, { color: active ? palette.onPrimary : palette.textMuted }];
  const stepButton = (label: string, onPress: () => void, disabled = false) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} disabled={disabled}
      style={[styles.recurringStepButton, { backgroundColor: palette.surfaceHigh, opacity: disabled ? 0.45 : 1 }]}>
      <Text style={{ color: palette.text, fontSize: 20, lineHeight: 22 }}>{label.startsWith('Increase') ? '+' : '−'}</Text>
    </Pressable>
  );
  const ageControl = (label: string, field: 'minAge' | 'maxAge') => (
    <View style={[styles.ageCard, { backgroundColor: palette.surfaceLow, borderColor: palette.outline }]}>
      <Text style={[styles.recurringQuiet, { color: palette.textMuted }]}>{label}</Text>
      <View style={styles.ageValueRow}>
        {stepButton(`Decrease ${label}`, () => stepNumber(field, -1), !value[field] || Number(value[field]) <= 0)}
        <Text style={[styles.ageValue, { color: palette.text }]}>{value[field] ? `${value[field]} yrs` : 'Any'}</Text>
        {stepButton(`Increase ${label}`, () => stepNumber(field, 1))}
      </View>
    </View>
  );
  return (
    <>
      <TextInput accessibilityLabel="Plan name" value={value.name} onChangeText={name => setValue(current => ({ ...current, name }))}
        placeholder="Membership Plan Name" placeholderTextColor={palette.textMuted}
        style={[form.input, styles.recurringName, { fontFamily: 'InstrumentMedium' }]} />
      <View style={cardStyle}>
        <Text style={quietStyle}>Price</Text>
        <View style={styles.recurringPriceRow}>
          <Text style={[styles.currency, { color: palette.text }]}>₹</Text>
          <TextInput accessibilityLabel="Price" value={value.price} onChangeText={price => setValue(current => ({ ...current, price }))}
            keyboardType="decimal-pad" placeholder="0" placeholderTextColor={palette.textMuted}
            style={[styles.recurringPriceInput, { color: palette.text, fontFamily: 'LexendBold' }]} />
          {stepButton('Decrease price', () => stepNumber('price', -1, 5), Number(value.price || 0) < 5)}
          {stepButton('Increase price', () => stepNumber('price', 1, 5))}
        </View>
      </View>
      <View style={cardStyle}>
        <Text style={headingStyle}>Age Range (Years)</Text>
        <View style={styles.ageCards}>{ageControl('Min', 'minAge')}{ageControl('Max', 'maxAge')}</View>
      </View>
      <View style={cardStyle}>
        <Text style={headingStyle}>Validity</Text>
        <View style={styles.recurringChipRow}>
          {durationChoices.map(item => {
            const active = presetSelected(item.amount, item.unit);
            return <Pressable key={item.label} accessibilityRole="radio" accessibilityState={{ selected: active }}
              onPress={() => selectValidity(item.amount, item.unit)} style={choice(active)}>
              <Text style={choiceText(active)}>{item.label}</Text>
            </Pressable>;
          })}
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: customValidity }}
            onPress={() => setCustomValidity(open => !open)} style={choice(customValidity)}>
            <Text style={choiceText(customValidity)}>Custom</Text>
          </Pressable>
        </View>
        {customValidity ? <View style={styles.customValidity}>
          <TextInput accessibilityLabel="Validity amount" value={value.validityValue}
            onChangeText={validityValue => setValue(current => ({ ...current, validityValue }))}
            keyboardType="number-pad" placeholder="Amount" placeholderTextColor={palette.textMuted}
            style={[form.input, styles.validityInput]} />
          <ChoiceRow accentColor={accent} label="Unit" options={[["days", "Days"], ["weeks", "Weeks"], ["months", "Months"]]}
            value={value.validityUnit} onSelect={unit => setValue(current => ({ ...current, validityUnit: unit as PlanForm['validityUnit'] }))} />
        </View> : null}
      </View>
      <View style={cardStyle}>
        <Text style={headingStyle}>Visit Limit</Text>
        <View style={styles.recurringChipRow}>
          {(['unlimited', 'capped'] as const).map(option => {
            const active = option === 'unlimited' ? !value.maxVisits : !!value.maxVisits;
            return <Pressable key={option} accessibilityRole="radio" accessibilityState={{ selected: active }}
              onPress={() => setValue(current => ({ ...current, maxVisits: option === 'unlimited' ? '' : current.maxVisits || '4' }))}
              style={[choice(active), styles.visitOption]}>
              <Text style={choiceText(active)}>{option === 'unlimited' ? 'Unlimited' : 'Set Cap'}</Text>
            </Pressable>;
          })}
        </View>
        {!!value.maxVisits ? <View style={styles.limitRow}>
          <Text style={[styles.recurringQuiet, { color: palette.textMuted }]}>Max visits per cycle</Text>
          <View style={styles.ageValueRow}>
            {stepButton('Decrease maximum visits', () => stepNumber('maxVisits', -1), Number(value.maxVisits) <= 1)}
            <TextInput accessibilityLabel="Maximum visits" value={value.maxVisits}
              onChangeText={maxVisits => setValue(current => ({ ...current, maxVisits }))}
              keyboardType="number-pad" style={[styles.limitInput, { color: palette.text }]} />
            {stepButton('Increase maximum visits', () => stepNumber('maxVisits', 1))}
          </View>
        </View> : null}
        <View style={styles.extraField}>
          <Text style={form.label}>Hours per visit</Text>
          <TextInput accessibilityLabel="Hours per visit" value={value.hours}
            onChangeText={hours => setValue(current => ({ ...current, hours }))}
            keyboardType="decimal-pad" style={form.input} />
        </View>
      </View>
      <View style={cardStyle}>
        <View style={styles.daysHeading}>
          <Text style={headingStyle}>Available Days</Text>
          <View style={styles.quickDays}>
            {presets.map(item => {
              const active = item.days.length === selectedDays.length && item.days.every(day => selectedDays.includes(day));
              return <Pressable key={item.label} accessibilityRole="button" accessibilityState={{ selected: active }}
                onPress={() => setPresetDays(item.days)} style={choice(active)}>
                <Text style={choiceText(active)}>{item.label}</Text>
              </Pressable>;
            })}
          </View>
        </View>
        <View style={styles.recurringDays}>
          {dayLabels.map(({ label, day }) => {
            const active = selectedDays.includes(day);
            return <Pressable key={day} accessibilityRole="checkbox" accessibilityState={{ checked: active }}
              onPress={() => setValue(current => ({ ...current, weekdays: active ? current.weekdays.filter(item => item !== day) : [...current.weekdays, day].sort((a, b) => a - b) }))}
              style={[styles.recurringDay, { backgroundColor: active ? accent : palette.surfaceLow, borderColor: active ? accent : palette.outline }]}>
              <Text style={[styles.recurringDayText, { color: active ? palette.onPrimary : palette.textMuted }]}>{label}</Text>
            </Pressable>;
          })}
        </View>
      </View>
      <View style={cardStyle}>
        <Text style={headingStyle}>Perks & Summary</Text>
        <TextInput accessibilityLabel="Perks and summary" value={value.description}
          onChangeText={description => setValue(current => ({ ...current, description }))}
          multiline placeholder="Describe the membership perks" placeholderTextColor={palette.textMuted}
          style={[form.input, styles.multilineInput, styles.recurringSummary]} />
      </View>
    </>
  );
}

const validityPresets: Array<[string, PlanForm['validityUnit']]> = [['1', 'days'], ['7', 'days'], ['30', 'days'], ['90', 'days'], ['12', 'months']];

/** "12–14 Dec 2026 · 20 Dec 2026" style: days of one month grouped, consecutive days joined into ranges. */
function compactDates(dates: string[]) {
  const months = new Map<string, number[]>();
  [...new Set(dates)].filter(date => /^\d{4}-\d{2}-\d{2}$/.test(date)).sort().forEach(date => {
    const key = date.slice(0, 7);
    months.set(key, [...(months.get(key) ?? []), Number(date.slice(8, 10))]);
  });
  const monthName = (key: string) => new Intl.DateTimeFormat('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(key + '-01T00:00:00Z'));
  return [...months.entries()].map(([key, days]) => {
    const parts: string[] = [];
    let start = days[0], previous = days[0];
    for (const day of [...days.slice(1), Number.NaN]) {
      if (day === previous + 1) { previous = day; continue; }
      parts.push(start === previous ? String(start) : previous === start + 1 ? `${start}, ${previous}` : `${start}–${previous}`);
      start = day; previous = day;
    }
    return `${parts.join(', ')} ${monthName(key)}`;
  }).join(' · ');
}

function planDates(plan: Plan) {
  return (plan.event_dates?.length ? plan.event_dates : plan.event_date ? [plan.event_date] : []).map(cleanDate);
}

const eventDateFormat = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
});
const eventMonthFormat = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const eventWeekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function formatEventDate(date: string) {
  return eventDateFormat.format(new Date(date + 'T00:00:00Z'));
}

function EventDatePicker({ selectedDates, onCancel, onApply }: {
  selectedDates: string[];
  onCancel: () => void;
  onApply: (dates: string[]) => void;
}) {
  const { palette } = useAppTheme();
  const form = usePlanFormTheme();
  const [draft, setDraft] = useState(() => new Set(selectedDates));
  const [month, setMonth] = useState(() => {
    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date());
    const dates = [...selectedDates].sort();
    const initial = dates.find(date => date >= today) ?? dates.at(-1) ?? today;
    return new Date(initial.slice(0, 7) + '-01T00:00:00Z');
  });
  const offset = (month.getUTCDay() + 6) % 7;
  const daysInMonth = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 0)).getUTCDate();
  const changeMonth = (step: number) => {
    setMonth(current => new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth() + step, 1)));
  };
  const toggleDate = (date: string) => {
    setDraft(current => {
      const next = new Set(current);
      if (next.has(date)) next.delete(date);
      else next.add(date);
      return next;
    });
  };

  return (
    <View style={[StyleSheet.absoluteFill, styles.eventCalendarOverlay]}>
      <Pressable accessible={false} onPress={onCancel} style={StyleSheet.absoluteFill} />
      <View accessibilityViewIsModal style={[styles.eventCalendarPopup, { backgroundColor: palette.surface, borderColor: palette.outline }]}>
        <Text accessibilityRole="header" style={[styles.heading, { color: palette.text }]}>Event dates</Text>
        <ScrollView bounces={false} contentContainerStyle={styles.eventCalendarContent}>
          <View style={styles.row}>
            <Pressable accessibilityRole="button" accessibilityLabel="Previous month" onPress={() => changeMonth(-1)} style={styles.closeButton}>
              <Icon name="chevronLeft" size={18} color={palette.text} />
            </Pressable>
            <Text style={[styles.sectionTitle, { color: palette.text }]}>{eventMonthFormat.format(month)}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Next month" onPress={() => changeMonth(1)} style={styles.closeButton}>
              <Icon name="chevronRight" size={18} color={palette.text} />
            </Pressable>
          </View>
          <View style={styles.eventCalendarGrid}>
            {eventWeekdays.map(day => (
              <Text key={day} style={[styles.eventCalendarSlot, styles.eventCalendarWeekday, { color: palette.textMuted }]}>{day}</Text>
            ))}
            {Array.from({ length: offset + daysInMonth }, (_, index) => {
              const day = index - offset + 1;
              if (day < 1) return <View key={`empty-${index}`} style={styles.eventCalendarSlot} />;
              const date = month.toISOString().slice(0, 7) + '-' + String(day).padStart(2, '0');
              const selected = draft.has(date);
              return (
                <View key={date} style={styles.eventCalendarSlot}>
                  <Pressable accessibilityRole="checkbox" accessibilityLabel={formatEventDate(date)}
                    accessibilityState={{ checked: selected }} onPress={() => toggleDate(date)}
                    style={[styles.eventCalendarDay, { backgroundColor: selected ? palette.primary : palette.surfaceLow }]}>
                    <Text style={{ color: selected ? palette.onPrimary : palette.text }}>{day}</Text>
                  </Pressable>
                </View>
              );
            })}
          </View>
          <Text accessibilityLiveRegion="polite" style={[styles.caption, { color: palette.textMuted }]}>
            {draft.size} {draft.size === 1 ? 'date' : 'dates'} selected
          </Text>
        </ScrollView>
        <View style={styles.eventCalendarActions}>
          <Pressable accessibilityRole="button" onPress={onCancel} style={form.option}><Text style={form.optionText}>Cancel</Text></Pressable>
          <Pressable accessibilityRole="button" onPress={() => onApply([...draft].sort())} style={form.save}>
            <Text style={form.saveText}>Apply dates</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const cardTints = {
  recurring: { dark: ['#543468', '#281E38'], light: ['#F0E1FB', '#E4D2F0'] },
  dayPass: { dark: ['#35416C', '#242940'], light: ['#E3EBFF', '#D3DCFA'] },
  special: { dark: ['#275B4F', '#1D3736'], light: ['#DDEFE3', '#CAE4DC'] },
  party: { dark: ['#5C4613', '#2A210E'], light: ['#FCF1CC', '#EFD58C'] },
};

const PlanListCard = memo(function PlanListCard({ item, index, count, fontsLoaded, onPress }: {
  item: PlanSelection;
  index: number;
  count: number;
  fontsLoaded: boolean;
  onPress: (item: PlanSelection) => void;
}) {
  return (
    <StaggeredEntrance index={index}>
      <Pressable accessibilityRole="button" accessibilityHint="Opens plan details"
        onPress={() => onPress(item)} style={({ pressed }) => pressed && styles.pressed}>
        <PlanSurface kind={item.kind}>
          <PlanSummary item={item} count={count} fontsLoaded={fontsLoaded} />
        </PlanSurface>
      </Pressable>
    </StaggeredEntrance>
  );
});

function PlanSurface({ kind, children }: { kind: PlanKind; children: React.ReactNode }) {
  const { palette } = useAppTheme();
  const [from, to] = cardTints[kind][palette.mode];
  return (
    <View style={[styles.planSurface, { backgroundColor: to, borderColor: palette.glassBorder }]}>
      <View style={StyleSheet.absoluteFill} accessible={false} pointerEvents="none">
        <Svg width="100%" height="100%" accessible={false}>
          <Defs>
            <LinearGradient id="planSurface" x1="0%" y1="0%" x2="100%" y2="100%">
              <Stop offset="0%" stopColor={from} />
              <Stop offset="100%" stopColor={to} />
            </LinearGradient>
          </Defs>
          <Rect width="100%" height="100%" fill="url(#planSurface)" />
        </Svg>
      </View>
      <View style={styles.planSurfaceContent}>{children}</View>
    </View>
  );
}

function PlanSummary({ item, count, fontsLoaded, detail = false, onClose, onQr }: {
  item: PlanSelection;
  count: number;
  fontsLoaded: boolean;
  detail?: boolean;
  onClose?: () => void;
  onQr?: () => void;
}) {
  const { palette } = useAppTheme();
  const { plan, kind } = item;
  const body = fontsLoaded ? styles.bodyFont : null;
  const heading = fontsLoaded ? styles.headlineFont : null;
  const badgeColor = kind === 'recurring' ? palette.primary : kind === 'special' ? palette.emerald :
    kind === 'party' ? palette.mode === 'dark' ? palette.accentYellow : '#755B00' : palette.mode === 'dark' ? '#C7D2FE' : '#394B99';
  const badgeBackground = kind === 'recurring' ? palette.purpleBg : kind === 'special' ? palette.emeraldBg :
    kind === 'party' ? palette.amberBg : palette.indigoBg;
  const meta = !plan.active ? 'Inactive' : item.kind === 'recurring' || item.kind === 'special' ? `${count} registrations` :
    item.kind === 'dayPass' ? dayPassDuration(item.plan.duration_mins) : `Up to ${item.plan.kids_count} children`;
  const description = item.kind === 'dayPass' ? null : item.plan.description?.trim();
  const summary = description || (item.kind === 'party'
    ? `${dayPassDuration(item.plan.duration_minutes)} · ${item.plan.area_type === 'party_room' ? 'Party room' : 'Entire play area'}`
    : item.kind === 'dayPass' ? dayPassDuration(item.plan.duration_mins)
    : item.kind === 'special' ? compactDates(planDates(item.plan))
    : `${item.plan.validity_value} ${item.plan.validity_unit} · ${item.plan.hours_per_visit}h per visit`);
  const suffix = item.kind === 'dayPass' || item.kind === 'special' ? '/visit' :
    item.kind === 'recurring' && item.plan.validity_value === 1 && item.plan.validity_unit === 'months' ? '/mo' : '';
  return (
    <View style={styles.summary}>
      <View style={styles.row}>
        <Text style={[styles.badge, body, { color: badgeColor, backgroundColor: badgeBackground }]}>{categoryFor(kind).badge}</Text>
        <Text numberOfLines={1} style={[styles.caption, body, { color: palette.textMuted, flexShrink: 1 }]}>{meta}</Text>
      </View>
      <View style={[styles.row, styles.summaryHeading]}>
        <Text accessibilityRole={detail ? 'header' : undefined} numberOfLines={detail ? undefined : 2}
          style={[styles.heading, styles.grow, heading, { color: palette.text }]}>{plan.name}</Text>
        {onQr ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Show registration QR code" onPress={onQr}
            style={[styles.closeButton, { backgroundColor: palette.glassBorder }]}>
            <Icon name="qr" size={17} color={palette.text} />
          </Pressable>
        ) : null}
        {onClose ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Close plan details" onPress={onClose}
            style={[styles.closeButton, { backgroundColor: palette.glassBorder }]}>
            <Icon name="close" size={18} color={palette.text} />
          </Pressable>
        ) : null}
        {!detail ? (
          <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.price, heading, { color: palette.text }]}>
            {formatRevenue(Number(plan.price))}<Text style={[styles.suffix, body, { color: palette.textMuted }]}>{suffix}</Text>
          </Text>
        ) : null}
      </View>
      {detail ? <Text style={[styles.price, heading, { color: palette.text }]}>
        {formatRevenue(Number(plan.price))}<Text style={[styles.suffix, body, { color: palette.textMuted }]}>{suffix}</Text>
      </Text> : null}
      {summary ? <Text numberOfLines={detail ? undefined : 2} style={[styles.summaryText, body, { color: palette.textMuted }]}>{summary}</Text> : null}
    </View>
  );
}

function PlanDetails({ item, fontsLoaded }: { item: PlanSelection; fontsLoaded: boolean }) {
  const { palette } = useAppTheme();
  const body = fontsLoaded ? styles.bodyFont : null;
  const facts = item.kind === 'party' ? [
    { icon: 'customers', label: 'Children', value: String(item.plan.kids_count) },
    { icon: 'staff', label: 'Adults', value: String(item.plan.adults_count) },
    { icon: 'clock', label: 'Duration', value: dayPassDuration(item.plan.duration_minutes) },
  ] as const : item.kind === 'dayPass' ? [
    { icon: 'clock', label: 'Duration', value: dayPassDuration(item.plan.duration_mins) },
    { icon: 'check', label: 'Status', value: item.plan.active ? 'Active' : 'Inactive' },
  ] as const : [
    { icon: 'customers', label: 'Age', value: planAge(item.plan) },
    { icon: 'calendar', label: item.kind === 'special' ? 'Event dates' : 'Validity',
      value: item.kind === 'special' ? compactDates(planDates(item.plan)) || 'Not set' : `${item.plan.validity_value} ${item.plan.validity_unit}` },
    { icon: 'workClock', label: 'Per visit', value: `${item.plan.hours_per_visit}h` },
  ] as const;
  const recurring = item.kind === 'recurring' ? item.plan : null;
  return (
    <View style={styles.detailContent}>
      <View style={[styles.facts, { borderColor: palette.glassBorder }]}>
        {facts.map(fact => (
          <View key={fact.label} style={styles.fact}>
            <View style={styles.factLabel}>
              <Icon name={fact.icon} size={15} color={palette.textMuted} />
              <Text style={[styles.caption, body, { color: palette.textMuted }]}>{fact.label}</Text>
            </View>
            <Text style={[styles.factValue, body, { color: palette.text }]}>{fact.value}</Text>
          </View>
        ))}
      </View>
      {recurring ? (
        <>
          <View style={styles.row}>
            <Text style={[body, { color: palette.text }]}>Available days</Text>
            <Text style={[styles.caption, body, { color: palette.textMuted }]}>{recurring.max_visits == null ? 'Unlimited visits' : `${recurring.max_visits} visits`}</Text>
          </View>
          <View style={styles.weekdays}>
            {[1, 2, 3, 4, 5, 6, 0].map(index => {
              const enabled = recurring.allowed_weekdays?.includes(index);
              return (
                <View key={index} style={[styles.day, { backgroundColor: enabled ? palette.primary : palette.glassBorder }]}>
                  <Text style={[styles.caption, body, { color: enabled ? palette.onPrimary : palette.textMuted }]}>{weekdays[index]}</Text>
                </View>
              );
            })}
          </View>
        </>
      ) : null}
      {item.kind === 'party' ? (
        <Text style={[styles.summaryText, body, { color: palette.textMuted }]}>
          {[
            item.plan.area_type === 'party_room' ? 'Party room' : 'Entire play area',
            item.plan.includes_cake && 'Cake included',
            item.plan.includes_snacks && 'Snacks included',
            item.plan.decorations_type,
          ].filter(Boolean).join(' · ')}
        </Text>
      ) : null}
    </View>
  );
}

function planAge(plan: Plan) {
  if (plan.min_age == null && plan.max_age == null) return 'All ages';
  if (plan.max_age == null) return `${plan.min_age}+ years`;
  if (plan.min_age == null) return `Up to ${plan.max_age} years`;
  return `${plan.min_age}–${plan.max_age} years`;
}

function FormGroup({ title, children }: { title: string; children: React.ReactNode }) {
  const form = usePlanFormTheme();
  const { palette } = useAppTheme();
  return (
    <View style={[styles.formGroup, { backgroundColor: palette.surfaceLow, borderColor: palette.outline }]}>
      <Text accessibilityRole="header" style={form.label}>{title}</Text>
      {children}
    </View>
  );
}

function StepField({ label, value, onChangeText, step = 1, minimum = 0, decimal = false }: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  step?: number;
  minimum?: number;
  decimal?: boolean;
}) {
  const form = usePlanFormTheme();
  const { palette } = useAppTheme();
  const change = (direction: number) => {
    const parsed = Number(value.replace(',', '.'));
    const next = Math.max(minimum, (Number.isFinite(parsed) ? parsed : minimum) + direction * step);
    onChangeText(String(Math.round(next * 100) / 100));
  };
  return (
    <>
      <Text style={form.label}>{label}</Text>
      <View style={styles.row}>
        <Pressable accessibilityRole="button" accessibilityLabel={`Decrease ${label}`} onPress={() => change(-1)}
          style={[styles.closeButton, { backgroundColor: palette.surfaceHighest }]}>
          <Text style={{ color: palette.text, fontSize: 20 }}>−</Text>
        </Pressable>
        <TextInput accessibilityLabel={label} value={value} onChangeText={onChangeText}
          keyboardType={decimal ? 'decimal-pad' : 'number-pad'} style={[form.input, styles.stepInput]} />
        <Pressable accessibilityRole="button" accessibilityLabel={`Increase ${label}`} onPress={() => change(1)}
          style={[styles.closeButton, { backgroundColor: palette.surfaceHighest }]}>
          <Icon name="plus" size={18} color={palette.text} />
        </Pressable>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  rosterPassRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  rosterPassText: { flex: 1, minWidth: 0 },
  rosterRemove: { minHeight: 32, paddingHorizontal: 14, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  rosterRemoveText: { fontSize: 13, fontWeight: '700' },
  root: { flex: 1 },
  screenContent: { flexGrow: 1, width: '100%', maxWidth: 600, alignSelf: 'center', paddingTop: 4, paddingBottom: 28 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  grow: { flex: 1, minWidth: 0 },
  heading: { fontSize: 20, lineHeight: 25, fontWeight: '700' },
  sectionTitle: { fontSize: 18, lineHeight: 24 },
  newPlan: { flexDirection: 'row', gap: 5, minHeight: 36, paddingHorizontal: 12 },
  pill: { borderRadius: 24, minHeight: 44, paddingHorizontal: 14 },
  filters: { flexDirection: 'row', gap: 3, borderRadius: 999, padding: 4, marginVertical: 14 },
  filter: { flex: 1, minHeight: 36, paddingHorizontal: 3, alignItems: 'center', justifyContent: 'center' },
  section: { gap: 10, marginBottom: 24 },
  sectionHeading: { gap: 10 },
  pressed: { opacity: 0.72 },
  planSurface: { borderRadius: 24, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  planSurfaceContent: { padding: 19, gap: 12 },
  summary: { gap: 9 },
  summaryHeading: { alignItems: 'flex-start' },
  badge: { fontSize: 12, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, overflow: 'hidden' },
  caption: { fontSize: 12, lineHeight: 16 },
  headlineFont: { fontFamily: 'LexendBold', fontWeight: 'normal' },
  bodyFont: { fontFamily: 'InstrumentMedium' },
  price: { fontSize: 22, lineHeight: 26, fontWeight: '700', flexShrink: 1, fontVariant: ['tabular-nums'] },
  suffix: { fontSize: 12, fontWeight: 'normal' },
  summaryText: { fontSize: 13, lineHeight: 19 },
  modalFrame: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 26 },
  editorFrame: { paddingHorizontal: 0, paddingVertical: 0 },
  editorScreen: { width: '100%', flex: 1 },
  editorSafeArea: { flex: 1, width: '100%', maxWidth: 600, alignSelf: 'center' },
  editorHeader: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 12 },
  editorScroll: { flex: 1 },
  editorContent: { paddingTop: 8, paddingBottom: 24, gap: 16 },
  editorActions: { paddingHorizontal: 16, paddingVertical: 12 },
  editorCancel: { flex: 1 },
  editorSave: { flex: 2 },
  eventCalendarOverlay: { justifyContent: 'center', alignItems: 'center', padding: 16, backgroundColor: '#0009' },
  eventCalendarPopup: { width: '100%', maxWidth: 400, maxHeight: '86%', borderWidth: StyleSheet.hairlineWidth, borderRadius: 24, padding: 16, gap: 10 },
  eventCalendarContent: { gap: 6 },
  eventCalendarGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  eventCalendarSlot: { width: '14.285%', padding: 2 },
  eventCalendarWeekday: { textAlign: 'center', fontSize: 11, lineHeight: 18 },
  eventCalendarDay: { minHeight: 38, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  eventCalendarActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
  scrim: { backgroundColor: 'rgba(0,0,0,0.7)' },
  dialog: { width: '100%', maxWidth: 390, maxHeight: '100%', borderRadius: 24, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  dialogBody: { flexShrink: 1, minHeight: 0 },
  dialogHeader: { paddingHorizontal: 16, paddingTop: 15, paddingBottom: 9 },
  dialogContent: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 16, gap: 8 },
  closeButton: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  createOption: { paddingHorizontal: 12, paddingVertical: 10, minHeight: 44, borderRadius: 14 },
  detailContent: { gap: 10 },
  facts: { flexDirection: 'row', gap: 10, borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 11 },
  fact: { flex: 1, gap: 5 },
  factLabel: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 4 },
  factValue: { fontSize: 14 },
  weekdays: { flexDirection: 'row', gap: 4 },
  day: { flex: 1, minHeight: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  rosterButton: { minHeight: 38 },
  formGroup: { gap: 4, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, padding: 12 },
  stepInput: { flex: 1, textAlign: 'center' },
  multilineInput: { minHeight: 76, paddingTop: 9, textAlignVertical: 'top' },
  recurringCard: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 18, padding: 16, gap: 12 },
  recurringTitle: { fontSize: 16, lineHeight: 22, fontWeight: '700' },
  recurringQuiet: { fontSize: 13, lineHeight: 18, fontFamily: 'InstrumentMedium' },
  recurringName: { minHeight: 52, borderRadius: 14, paddingHorizontal: 16, fontSize: 16 },
  recurringPriceRow: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8 },
  currency: { fontSize: 26, lineHeight: 32, fontFamily: 'LexendBold' },
  recurringPriceInput: { flex: 1, minWidth: 40, paddingVertical: 0, fontSize: 28, lineHeight: 36 },
  recurringStepButton: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  ageCards: { flexDirection: 'row', gap: 10 },
  ageCard: { flex: 1, minWidth: 0, borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, padding: 10, gap: 8 },
  ageValueRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4 },
  ageValue: { flex: 1, textAlign: 'center', fontSize: 15, fontWeight: '700' },
  recurringChipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  recurringChip: { minHeight: 38, borderWidth: 1, borderRadius: 22, paddingHorizontal: 13, alignItems: 'center', justifyContent: 'center' },
  recurringChipText: { fontSize: 12, fontWeight: '600', fontFamily: 'InstrumentMedium' },
  customValidity: { gap: 8, paddingTop: 4 },
  validityInput: { flex: 1 },
  visitOption: { flex: 1 },
  limitRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingTop: 4 },
  limitInput: { width: 48, minHeight: 40, textAlign: 'center', fontSize: 16, fontWeight: '700' },
  extraField: { gap: 2 },
  daysHeading: { gap: 10 },
  quickDays: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  recurringDays: { flexDirection: 'row', gap: 5 },
  recurringDay: { flex: 1, minWidth: 0, minHeight: 38, borderWidth: 1, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  recurringDayText: { fontSize: 11, fontWeight: '600', fontFamily: 'InstrumentMedium' },
  recurringSummary: { minHeight: 96, borderRadius: 12 },
  booleanRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  choiceRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  dangerButton: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 24, alignItems: 'center', justifyContent: 'center', minHeight: 44, marginTop: 8 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, padding: 12, borderTopWidth: StyleSheet.hairlineWidth },
});
