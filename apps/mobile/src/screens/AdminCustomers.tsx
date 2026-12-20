import { ConfirmationLayer, useConfirmation } from '../components/ThemedConfirmation';
import { usePlanFormTheme } from '../theme/planFormTheme';
import Svg, { G, Path } from 'react-native-svg';
import { Collapsible, PopIn, TurningChevron } from '../components/Motion';
import StaggeredEntrance from '../components/StaggeredEntrance';
import { useFonts } from 'expo-font';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Easing,
  FlatList,
  LayoutAnimation,
  Switch,
  Linking,
  KeyboardAvoidingView,
  Platform,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  UIManager,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { supabase } from '../lib/supabase';
import { dateInputProps, fromDmyInput, toDmy } from '../lib/dateInput';
import { dayPassDuration, type DayPassOptions } from '../lib/dayPass';
import { formatRevenue } from '../lib/revenue';
import { useAppTheme, type StitchPalette } from '../theme/ThemeContext';
import Icon from '../components/Icon';
import ChildActionPicker from '../components/ChildActionPicker';
import { noVisit, visitMode, type ChildChoice } from '../lib/childVisit';
import SlidingTabIndicator from '../components/SlidingTabIndicator';
import NativeMessageComposer from '../components/NativeMessageComposer';
import type { MessageTemplateValues } from '../lib/messageTemplates';

const INITIAL_PAGE_SIZE = 15;
const NEXT_PAGE_SIZE = 10;

type ChildSummary = {
  id: string; name: string; age: number; subscription_active: boolean;
  subscription_started_on: string | null; subscription_expires_on: string | null;
  plan_name: string | null; plan_id?: string | null; special_plan_ids?: string[]; max_visits?: number | null; visits_used?: number;
  currently_checked_in: boolean; active_session_id: string | null;
};
type Customer = {
  customer_id: string; parent_name: string; phone: string; secondary_phone: string | null;
  created_at: string; any_active_subscription: boolean; children: ChildSummary[] | null;
  currently_checked_in: boolean;
};
type CustomerDirectoryCacheEntry = { rows: Customer[]; offset: number; hasMore: boolean };
type ChildDetail = { date_of_birth: string; address: string | null; allergies: string | null; medical_conditions: string | null; special_instructions: string | null };
type ExistingFamilyForAdd = { customerId: string; parentName: string; phone: string; children: Array<{ id: string; name: string; dateOfBirth: string }>; summary: Customer | null };
type CustomerContact = { phone: string; secondary_phone: string | null; whatsapp_consent: boolean; photo_consent: boolean; how_heard: string | null };
type VisitRow = { visit_day: string; checked_in_at: string; checked_out_at: string | null; actual_duration_mins: number | null };
type MembershipHistoryRow = {
  id: string; receipt_number: string; registration_type: 'new' | 'renewal'; reviewed_at: string | null; submitted_at: string;
  reviewed_by: string | null; plan_name_snapshot: string | null; estimated_plan_price: number | string | null;
  membership_started_on: string | null; membership_expires_on: string | null; plan: { name: string } | null;
  plan_id: string | null; edited_at?: string | null; edited_by?: string | null;
};
type ReceiptEdit = {
  childId: string; registrationId: string; planId: string | null; registrationType: 'new' | 'renewal';
  receipt: string; price: string; start: string; end: string; addedOn: string;
};
type PlanOption = { id: string; name: string; plan_type: 'recurring' | 'special'; event_date: string | null; active?: boolean; created_at?: string; description?: string | null; price?: number };
type MembershipFilter = 'all' | 'active' | 'expiring' | 'expired' | 'noPlan';
type MembershipEdit = { customerId: string; childId: string; childName: string; start: string; end: string; maxVisits: number | null; visitsUsed: number; expired: boolean };
type EditingDetails = { customerId: string; childId: string; parentName: string; phone: string; secondaryPhone: string; childName: string; dateOfBirth: string; address: string; allergies: string; medicalConditions: string; specialInstructions: string };
type CustomerMessageDraft = { phone: string; parentName: string; childName: string; dateOfBirth?: string; values: MessageTemplateValues };
type CheckInChoice = { customerId: string; child: ChildSummary; mode: 'membership' | 'passes'; options?: DayPassOptions };
type FamilyFollowupStage = { kind: 'plan' | 'membership-checkin' | 'day-pass-checkin'; plan?: PlanOption; passId?: string; customer: Customer; child: ChildSummary };
type FamilyFollowup = { id: number; stages: FamilyFollowupStage[]; index: number };

const phoneDigits = (value: string) => value.replace(/\D/g, '');
const normalizedChildName = (value: string) => value.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
const whatsappDigits = (value: string) => { const digits = phoneDigits(value); return digits.length === 10 ? `91${digits}` : digits; };
const emptyNewChild = (): ChildChoice & {name:string; dateOfBirth:string} => ({ name: '', dateOfBirth: '', ...noVisit });

function CheckInPassChoices({ customerId, childId, busy, initialOptions, onSelect, fontsLoaded = false }: {
  fontsLoaded?: boolean;
  customerId: string;
  childId: string;
  busy: boolean;
  initialOptions?: DayPassOptions;
  onSelect: (passId: string | null, legacyDuration?: number | null) => void;
}) {
  const { palette } = useAppTheme();
  const [options, setOptions] = useState<DayPassOptions | null>(initialOptions ?? null);
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (initialOptions) { setOptions(initialOptions); return; }
    let live = true;
    void supabase.rpc('checkin_day_pass_options', { p_customer_id: customerId, p_child_ids: [childId] })
      .then(({ data, error }) => {
        if (!live) return;
        if (error?.code === 'PGRST202') {
          setOptions({ plans: [], covered_child_ids: [], catalog_configured: false });
        } else if (error || !data) setFailed(true);
        else setOptions(data as DayPassOptions);
      });
    return () => { live = false; };
  }, [customerId, childId, attempt, initialOptions]);
  const font = fontsLoaded ? { fontFamily: 'InstrumentMedium', fontWeight: 'normal' as const } : null;
  const heading = fontsLoaded ? { fontFamily: 'LexendBold', fontWeight: 'normal' as const } : null;
  const row = (index: number) => ({ minHeight: 64, paddingVertical: 12, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12,
    borderTopWidth: index ? StyleSheet.hairlineWidth : 0, borderTopColor: palette.outline, opacity: busy ? 0.55 : 1 });
  if (failed) return (
    <Pressable accessibilityRole="button" onPress={() => { setFailed(false); retry(value => value + 1); }}>
      <Text style={[{ color: palette.primary, fontSize: 14 }, font]}>Couldn’t load passes. Retry</Text>
    </Pressable>
  );
  if (!options) return <ActivityIndicator color={palette.primary} />;
  if (options.catalog_configured === false) return (
    <ScrollView style={{ maxHeight: 300 }} keyboardShouldPersistTaps="handled">
      {[60, 120, null].map((duration, index) => (
        <Pressable key={duration ?? 'unlimited'} accessibilityRole="button" disabled={busy}
          onPress={() => onSelect(null, duration)} style={({ pressed }) => [row(index), pressed && { opacity: 0.6 }]}>
          <Text style={[{ flex: 1, color: palette.text, fontSize: 16, fontWeight: '700' }, heading]}>{dayPassDuration(duration)}</Text>
          <Icon name="chevronRight" size={15} color={palette.textMuted} />
        </Pressable>
      ))}
    </ScrollView>
  );
  const choices = options.covered_child_ids.includes(childId)
    ? []
    : options.plans.map(pass => ({
      id: pass.id, name: pass.name, duration: dayPassDuration(pass.duration_mins), price: formatRevenue(Number(pass.price)),
    }));
  return (
    <ScrollView style={{ maxHeight: 300 }} keyboardShouldPersistTaps="handled">
      {choices.length ? choices.map((choice, index) => (
        <Pressable key={choice.id ?? 'existing'} accessibilityRole="button" disabled={busy}
          onPress={() => onSelect(choice.id)} style={({ pressed }) => [row(index), pressed && { opacity: 0.6 }]}>
          <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
            <Text numberOfLines={2} style={[{ color: palette.text, fontSize: 16, fontWeight: '700' }, heading]}>{choice.name}</Text>
            <Text style={[{ color: palette.textMuted, fontSize: 13 }, font]}>{choice.duration}</Text>
          </View>
          <Text style={[{ color: palette.mode === 'dark' ? palette.accentYellow : palette.primary, fontSize: 16, fontWeight: '800', flexShrink: 0 }, heading]}>{choice.price}</Text>
          <Icon name="chevronRight" size={15} color={palette.textMuted} />
        </Pressable>
      )) : <Text style={[{ color: palette.textMuted, fontSize: 14 }, font]}>No day passes are available.</Text>}
    </ScrollView>
  );
}

function ageFromDate(value: string) {
  const birth = new Date(`${value.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(birth.getTime())) return 0;
  const now = new Date();
  let age = now.getFullYear() - birth.getFullYear();
  if (now.getMonth() < birth.getMonth() || (now.getMonth() === birth.getMonth() && now.getDate() < birth.getDate())) age -= 1;
  return age;
}

type BirthDateDraft = { day: number; month: number; year: number };
const BIRTH_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MAX_FAMILY_CHILDREN = 10;
const defaultBirthDate = () => {
  const date = new Date();
  date.setFullYear(date.getFullYear() - 5);
  return { day: date.getDate(), month: date.getMonth() + 1, year: date.getFullYear() };
};
const dateKey = ({ year, month, day }: BirthDateDraft) => `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
const parseBirthDate = (value: string): BirthDateDraft => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return defaultBirthDate();
  const result = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
  const date = new Date(result.year, result.month - 1, result.day);
  return date.getFullYear() === result.year && date.getMonth() === result.month - 1 && date.getDate() === result.day
    ? result : defaultBirthDate();
};

function BirthDateDial({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { palette } = useAppTheme();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<'day' | 'month' | 'year'>('day');
  const [draft, setDraft] = useState<BirthDateDraft>(() => parseBirthDate(value));
  const currentYear = new Date().getFullYear();
  const selectedLabel = value ? new Date(`${value}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Tap to choose a birth date';
  const dateIsValid = draft.month >= 1 && draft.month <= 12 && draft.day >= 1
    && draft.day <= new Date(draft.year, draft.month, 0).getDate();
  const commit = () => {
    if (!dateIsValid || draft.year > currentYear) return;
    onChange(dateKey(draft));
    setOpen(false);
  };

  return <View>
    <Text style={{ color: palette.textMuted, fontSize: 11, marginBottom: 5 }}>Date of birth</Text>
    <Pressable accessibilityRole="button" accessibilityLabel="Choose child date of birth" accessibilityState={{ expanded: open }}
      onPress={() => { setDraft(parseBirthDate(value)); setStep('day'); setOpen(current => !current); }}
      style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 11, borderRadius: 10, borderWidth: 1, borderColor: palette.outline, backgroundColor: palette.surface }}>
      <Text style={{ color: value ? palette.text : palette.textMuted, fontSize: 12 }}>{selectedLabel}</Text>
      <Icon name="calendar" size={17} color={palette.textMuted} />
    </Pressable>
    {open ? <View style={{ marginTop: 8, padding: 10, borderRadius: 14, borderWidth: 1, borderColor: palette.outline, backgroundColor: palette.surfaceLow }}>
      <View style={{ flexDirection: 'row', gap: 7 }}>
        {([
          { key: 'day', label: 'Day', value: String(draft.day).padStart(2, '0') },
          { key: 'month', label: 'Month', value: BIRTH_MONTHS[draft.month - 1] },
          { key: 'year', label: 'Year', value: String(draft.year) },
        ] as const).map(part => <Pressable key={part.key} accessibilityRole="button" onPress={() => setStep(part.key)}
          style={{ flex: 1, alignItems: 'center', paddingVertical: 7, borderRadius: 9, backgroundColor: step === part.key ? palette.primary : palette.surface, borderWidth: step === part.key ? 0 : 1, borderColor: palette.outline }}>
          <Text style={{ color: step === part.key ? '#FFFFFF' : palette.textMuted, fontSize: 9 }}>{part.label}</Text>
          <Text style={{ color: step === part.key ? '#FFFFFF' : palette.text, fontSize: 12, fontWeight: '700' }}>{part.value}</Text>
        </Pressable>)}
      </View>
      <Text style={{ color: palette.text, fontWeight: '700', fontSize: 12, marginTop: 12, marginBottom: 8 }}>
        {step === 'day' ? 'Pick the day' : step === 'month' ? 'Pick the month' : 'Pick the year'}
      </Text>
      {step === 'day' ? <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {Array.from({ length: new Date(draft.year, draft.month, 0).getDate() }, (_, index) => index + 1).map(day => <Pressable key={day} accessibilityRole="button" accessibilityLabel={`Day ${day}`} accessibilityState={{ selected: draft.day === day }}
          onPress={() => { setDraft(current => ({ ...current, day })); setStep('month'); }}
          style={{ width: '14.2857%', minHeight: 35, alignItems: 'center', justifyContent: 'center', borderRadius: 9, backgroundColor: draft.day === day ? palette.primary : palette.surface, borderWidth: 1, borderColor: draft.day === day ? palette.primary : palette.outline }}>
          <Text style={{ color: draft.day === day ? '#FFFFFF' : palette.text, fontSize: 11, fontWeight: '600' }}>{day}</Text>
        </Pressable>)}
      </View> : null}
      {step === 'month' ? <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {BIRTH_MONTHS.map((month, index) => <Pressable key={month} accessibilityRole="button" onPress={() => { setDraft(current => ({ ...current, month: index + 1 })); setStep('year'); }}
          style={{ width: '33.3333%', minHeight: 36, padding: 2, alignItems: 'center', justifyContent: 'center', borderRadius: 9, backgroundColor: draft.month === index + 1 ? palette.primary : palette.surface, borderWidth: 1, borderColor: draft.month === index + 1 ? palette.primary : palette.outline }}>
          <Text style={{ color: draft.month === index + 1 ? '#FFFFFF' : palette.text, fontSize: 11, fontWeight: '600' }}>{month}</Text>
        </Pressable>)}
      </View> : null}
      {step === 'year' ? <ScrollView style={{ maxHeight: 176 }} contentContainerStyle={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7 }} showsVerticalScrollIndicator={false}>
        {Array.from({ length: 18 }, (_, index) => currentYear - index).map(year => <Pressable key={year} accessibilityRole="button" accessibilityState={{ selected: draft.year === year }} onPress={() => setDraft(current => ({ ...current, year }))}
          style={{ width: '31.5%', minHeight: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 9, backgroundColor: draft.year === year ? palette.primary : palette.surface, borderWidth: 1, borderColor: draft.year === year ? palette.primary : palette.outline }}>
          <Text style={{ color: draft.year === year ? '#FFFFFF' : palette.text, fontSize: 11, fontWeight: '600' }}>{year}</Text>
        </Pressable>)}
      </ScrollView> : null}
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
        <Pressable accessibilityRole="button" onPress={() => { setOpen(false); setStep('day'); }} style={{ flex: 1, minHeight: 38, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: palette.outline, borderRadius: 9 }}>
          <Text style={{ color: palette.textMuted, fontSize: 11, fontWeight: '700' }}>Cancel</Text>
        </Pressable>
        <Pressable accessibilityRole="button" disabled={!dateIsValid || draft.year > currentYear} onPress={commit}
          style={{ flex: 1, minHeight: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 9, backgroundColor: palette.primary, opacity: !dateIsValid || draft.year > currentYear ? 0.5 : 1 }}>
          <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '700' }}>Use date</Text>
        </Pressable>
      </View>
    </View> : null}
  </View>;
}

export default function AdminCustomers({ initialQuery = '', initialCustomerId, initialChildId, initialCheckIn = false, onInitialCheckInHandled, onCloseProfile, onMembershipChanged, staffMode = false }: { onBack: () => void; staffMode?: boolean; onCloseProfile?: () => void; onMembershipChanged?: () => void; onInitialCheckInHandled?: () => void; initialQuery?: string; initialCustomerId?: string; initialChildId?: string; initialCheckIn?: boolean }) {
  const { confirm, dismissConfirmation } = useConfirmation();
  /** One-button notice in the app's own themed popup, instead of the system alert. */
  const notify = useCallback((title: string, message: string) => confirm(title, message, [{ text: 'OK' }]), [confirm]);
  const { palette } = useAppTheme();
  useEffect(() => {
    if (Platform.OS === 'android') UIManager.setLayoutAnimationEnabledExperimental?.(true);
  }, []);
  const { C, styles } = useMemo(() => makeStyles(palette), [palette]);
  const [fontsLoaded] = useFonts({ LexendBold: require('../../assets/Lexend-Bold.ttf'), InstrumentMedium: require('../../assets/InstrumentSans-Medium.ttf'), ArchivoBlack: require('../../assets/Archivo-Black.ttf') });
  const headline = fontsLoaded ? styles.lexend : null;
  const [query, setQuery] = useState(initialQuery);
  // Members by default; a search opened from elsewhere (initialQuery) looks across everyone.
  const [membershipFilter, setMembershipFilter] = useState<MembershipFilter>(initialQuery.trim() ? 'all' : 'active');
  const [planFilter, setPlanFilter] = useState<string | null>(null);
  const [planFilterOptions, setPlanFilterOptions] = useState<PlanOption[]>([]);
  const [planFilterLoading, setPlanFilterLoading] = useState(false);
  const [planFilterOpen, setPlanFilterOpen] = useState(false);
  const filterPopupProgress = useRef(new Animated.Value(0)).current;
  const [filterDraft, setFilterDraft] = useState<{ expired: boolean; planId: string | null }>({ expired: false, planId: null });
  const [membershipEdit, setMembershipEdit] = useState<MembershipEdit | null>(null);
  const [membershipSaving, setMembershipSaving] = useState(false);
  const [visitsRemaining, setVisitsRemaining] = useState('');
  const [receiptEdit, setReceiptEdit] = useState<ReceiptEdit | null>(null);
  const [receiptSaving, setReceiptSaving] = useState(false);
  const [receiptError, setReceiptError] = useState<string | null>(null);
  const [receiptPlans, setReceiptPlans] = useState<{ id: string; name: string; price: number | null; active: boolean }[]>([]);
  const [rows, setRows] = useState<Customer[]>([]);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [planPrice, setPlanPrice] = useState<{ planId: string; price: number } | null>(null);
  const [visitCounts, setVisitCounts] = useState<{ childId: string; activatedOn: string; count: number | null } | null>(null);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const profileMenuProgress = useRef(new Animated.Value(0)).current;
  const [detail, setDetail] = useState<{ customerId: string; childId: string | null } | null>(null);
  const [counts, setCounts] = useState<{ total: number | null; active: number | null }>({ total: null, active: null });
  const [detailsByChild, setDetailsByChild] = useState<Record<string, ChildDetail>>({});
  const [contactsByCustomer, setContactsByCustomer] = useState<Record<string, CustomerContact>>({});
  const [detailLoading, setDetailLoading] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyChildId, setBusyChildId] = useState<string | null>(null);
  useEffect(() => {
    const animation = Animated.timing(profileMenuProgress, {
      toValue: profileMenuOpen ? 1 : 0,
      duration: 180,
      easing: profileMenuOpen ? Easing.out(Easing.cubic) : Easing.in(Easing.cubic),
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [profileMenuOpen, profileMenuProgress]);
  useEffect(() => {
    if (!planFilterOpen) return;
    filterPopupProgress.setValue(0);
    const frame = requestAnimationFrame(() => {
      Animated.timing(filterPopupProgress, {
        toValue: 1, duration: 190, easing: Easing.out(Easing.cubic), useNativeDriver: true,
      }).start();
    });
    return () => cancelAnimationFrame(frame);
  }, [filterPopupProgress, planFilterOpen]);
  const [durationChild, setDurationChild] = useState<CheckInChoice | null>(null);
  const [historyByChild, setHistoryByChild] = useState<Record<string, VisitRow[]>>({});
  const [historyHasMore, setHistoryHasMore] = useState<Record<string, boolean>>({});
  const historyRequests = useRef(new Map<string, symbol>());
  const [historyOpenId, setHistoryOpenId] = useState<string | null>(null);
  const [historyLoadingId, setHistoryLoadingId] = useState<string | null>(null);
  const [membershipHistoryByChild, setMembershipHistoryByChild] = useState<Record<string, MembershipHistoryRow[]>>({});
  const [membershipHistoryOpenId, setMembershipHistoryOpenId] = useState<string | null>(null);
  const membershipHistoryChevron = useRef(new Animated.Value(0)).current;
  const [membershipHistoryLoadingId, setMembershipHistoryLoadingId] = useState<string | null>(null);
  const [membershipReviewers, setMembershipReviewers] = useState<Record<string, string>>({});
  const membershipHistoryRequests = useRef(new Set<string>());
  const customerForm = usePlanFormTheme();
  const [addFamilyOpen, setAddFamilyOpen] = useState(false);
  const [addCustomerStep, setAddCustomerStep] = useState<'phone' | 'existing' | 'new'>('phone');
  const [lookingUpAddPhone, setLookingUpAddPhone] = useState(false);
  const [existingFamilyForAdd, setExistingFamilyForAdd] = useState<ExistingFamilyForAdd | null>(null);
  const pendingAddCustomerProfile = useRef<{ customer: Customer; child: ChildSummary } | null>(null);
  const returnToMatchedFamilyAfterProfile = useRef(false);
  const [addingChildToExisting, setAddingChildToExisting] = useState(false);
  const followupRequestedPlan = useRef(false);
  const addCustomerLookupKey = useRef(`admin-customer-add-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
  const [parentName, setParentName] = useState('');
  const [parentPhone, setParentPhone] = useState('');
  const [newChildren, setNewChildren] = useState<ReturnType<typeof emptyNewChild>[]>([emptyNewChild()]);
  const [savingFamily, setSavingFamily] = useState(false);
  const [familyFollowup, setFamilyFollowup] = useState<FamilyFollowup | null>(null);
  const [existingActions, setExistingActions] = useState<Record<string, ChildChoice>>({});
  const familyFollowupId = useRef(0);
  const familyFollowupStarted = useRef<string | null>(null);
  const [editing, setEditing] = useState<EditingDetails | null>(null);
  const [savingDetails, setSavingDetails] = useState(false);
  const [deletingChildId, setDeletingChildId] = useState<string | null>(null);
  const [deletingCustomer, setDeletingCustomer] = useState(false);
  const [planOptions, setPlanOptions] = useState<PlanOption[]>([]);
  const [planOptionsLoading, setPlanOptionsLoading] = useState(false);
  const [planForChild, setPlanForChild] = useState<{ customerId: string; phone: string; child: ChildSummary } | null>(null);
  const [pendingPlan, setPendingPlan] = useState<PlanOption | null>(null);
  const [applyingPlan, setApplyingPlan] = useState(false);
  const [messageDraft, setMessageDraft] = useState<CustomerMessageDraft | null>(null);


  const directoryRequest = useRef<AbortController | null>(null);
  const directoryCache = useRef(new Map<string, CustomerDirectoryCacheEntry>());
  const clearDirectoryCache = () => {
    directoryCache.current.clear();
    directoryRequest.current?.abort();
    directoryRequest.current = null;
    setLoading(false);
  };
  const listReveal = useRef(new Animated.Value(0)).current;
  const directoryRevealStyle = useMemo(() => ({
    opacity: listReveal,
    transform: [{ translateY: listReveal.interpolate({ inputRange: [0, 1], outputRange: [6, 0] }) }],
  }), [listReveal]);
  const [listVersion, setListVersion] = useState(0);
  useEffect(() => {
    if (!listVersion) return;
    const animation = Animated.timing(listReveal, {
      toValue: 1, duration: 250, easing: Easing.out(Easing.cubic), useNativeDriver: true, isInteraction: false,
    });
    animation.start();
    return () => animation.stop();
  }, [listVersion, listReveal]);
  const search = useCallback(async (nextOffset = 0, append = false, queryOverride?: string, filterOverride?: MembershipFilter, planOverride?: string | null, allowBrowse = false) => {
    const normalized = (queryOverride ?? query).trim();
    const activeFilter = filterOverride ?? membershipFilter;
    const activePlanId = planOverride !== undefined ? planOverride : planFilter;
    const cacheKey = JSON.stringify([normalized.toLocaleLowerCase(), activeFilter, activePlanId]);
    if (normalized.length < 2 && activeFilter === 'all' && !activePlanId && !allowBrowse) {
      setError('Enter at least two characters or choose a membership filter.');
      return;
    }
    if (!append) {
      const cached = directoryCache.current.get(cacheKey);
      if (cached) {
        directoryRequest.current?.abort();
        directoryRequest.current = null;
        setError(null);
        setLoading(false);
        setRows(cached.rows);
        setOffset(cached.offset);
        setHasMore(cached.hasMore);
        listReveal.setValue(1);
        return cached.rows;
      }
    }
    if (append && directoryRequest.current) return;
    directoryRequest.current?.abort();
    const controller = new AbortController();
    directoryRequest.current = controller;
    const pageSize = append ? NEXT_PAGE_SIZE : INITIAL_PAGE_SIZE;
    setLoading(true);
    setError(null);
    const todayIst = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const expiryCutoff = new Date(`${todayIst}T00:00:00Z`); expiryCutoff.setUTCDate(expiryCutoff.getUTCDate() + 7);
    const request = activeFilter === 'expired'
      ? supabase.rpc('directory_browse_expired_customers_with_plans', { p_query: normalized.length >= 2 ? normalized : null, p_limit: pageSize, p_offset: nextOffset })
      : supabase.rpc('directory_browse_customers_with_plans', {
        p_query: normalized.length >= 2 ? normalized : null,
        p_plan_id: activePlanId,
        p_members_only: activeFilter === 'active' && !activePlanId,
        p_created_since: null,
        p_expiring_before: activeFilter === 'expiring' ? expiryCutoff.toISOString().slice(0, 10) : null,
        p_on_site_first: false,
        p_limit: pageSize,
        p_offset: nextOffset,
      });
    const { data, error: requestError } = await request.abortSignal(controller.signal);
    if (controller.signal.aborted) return;
    directoryRequest.current = null;
    setLoading(false);
    if (!append) {
      listReveal.setValue(0);
      setListVersion(version => version + 1);
    }
    if (requestError) {
      setError(`${requestError.message}${requestError.code ? ` (${requestError.code})` : ''}`);
      if (!append) setRows([]);
      return;
    }
    const page = (data as Customer[] | null) ?? [];
    const previousRows = append ? directoryCache.current.get(cacheKey)?.rows ?? [] : [];
    const existingIds = new Set(previousRows.map(row => row.customer_id));
    const mergedRows = append
      ? [...previousRows, ...page.filter(row => !existingIds.has(row.customer_id))]
      : page;
    const hasMoreRows = page.length === pageSize;
    const entry = { rows: mergedRows, offset: nextOffset + page.length, hasMore: hasMoreRows };
    if (!directoryCache.current.has(cacheKey) && directoryCache.current.size >= 24) {
      const oldestKey = directoryCache.current.keys().next().value;
      if (oldestKey) directoryCache.current.delete(oldestKey);
    }
    directoryCache.current.delete(cacheKey);
    directoryCache.current.set(cacheKey, entry);
    setRows(mergedRows);
    setOffset(entry.offset);
    setHasMore(entry.hasMore);
    return mergedRows;
  }, [membershipFilter, planFilter, query, listReveal]);

  useEffect(() => {
    void search(0, false, initialQuery, initialQuery.trim() ? 'all' : 'active', null, true);
    let alive = true;
    void Promise.all([
      supabase.from('children').select('id', { count: 'exact', head: true }),
      staffMode ? Promise.resolve({ data: null, error: true }) : supabase.rpc('admin_membership_status_counts'),
    ]).then(([children, members]) => {
      if (alive) setCounts({ total: children.count, active: members.error ? null : Number(members.data?.active ?? 0) });
    });
    return () => {
      alive = false;
      directoryRequest.current?.abort();
      directoryRequest.current = null;
    };
  }, []);
  const loadChildDetails = useCallback(async (customerId: string, childId: string) => {
    if (detailsByChild[childId]) return detailsByChild[childId];
    setDetailLoading(childId);
    setError(null);
    const { data, error: requestError } = await supabase.rpc('directory_child_details', {
      p_customer_id: customerId,
      p_child_id: childId,
    });
    setDetailLoading(null);
    if (requestError) {
      setError(`${requestError.message}${requestError.code ? ` (${requestError.code})` : ''}`);
      return null;
    }
    if (!data) return null;
    const details = data as ChildDetail;
    setDetailsByChild((current) => ({ ...current, [childId]: details }));
    return details;
  }, [detailsByChild]);

  const loadCustomerContact = useCallback(async (customerId: string) => {
    if (contactsByCustomer[customerId]) return contactsByCustomer[customerId];
    const { data, error: contactError } = await supabase.from('customers')
      .select('phone,secondary_phone,whatsapp_consent,photo_consent,how_heard')
      .eq('id', customerId).maybeSingle();
    if (contactError || !data) {
      setError(contactError ? `${contactError.message}${contactError.code ? ` (${contactError.code})` : ''}` : 'Contact details were not found.');
      return null;
    }
    const contact = data as CustomerContact;
    setContactsByCustomer((current) => ({ ...current, [customerId]: contact }));
    setRows((current) => current.map((row) => row.customer_id === customerId ? { ...row, phone: contact.phone, secondary_phone: contact.secondary_phone } : row));
    return contact;
  }, [contactsByCustomer]);

  const initialDetailOpened = useRef(false);
  // Check-in from search goes straight to the check-in popup, without opening the profile.
  const quickCheckIn = useRef(initialCheckIn);
  useEffect(() => {
    if (quickCheckIn.current || initialDetailOpened.current || (!initialCustomerId && !initialChildId)) return;
    const family = rows.find(row => initialCustomerId ? row.customer_id === initialCustomerId : row.children?.some(child => child.id === initialChildId));
    if (!family) return;
    initialDetailOpened.current = true;
    const childId = initialChildId ?? family.children?.[0]?.id ?? null;
    setDetail({ customerId: family.customer_id, childId });
    void loadCustomerContact(family.customer_id);
    if (childId) void loadChildDetails(family.customer_id, childId);
  }, [initialCustomerId, initialChildId, rows, loadCustomerContact, loadChildDetails]);
  const openPhone = async (phone: string) => {
    try { await Linking.openURL(`tel:${phoneDigits(phone)}`); }
    catch { setError('This device could not open the phone dialer.'); }
  };

  const openWhatsAppDraft = async (customer: Customer, focusedChild?: ChildSummary) => {
    const contact = contactsByCustomer[customer.customer_id] ?? await loadCustomerContact(customer.customer_id);
    if (!contact) return;
    const number = whatsappDigits(contact.phone);
    if (number.length < 11 || number.length > 15) { setError('The primary phone number is not valid for WhatsApp.'); return; }
    const child = focusedChild ?? customer.children?.[0];
    const details = child ? detailsByChild[child.id] ?? await loadChildDetails(customer.customer_id, child.id) : null;
    setMessageDraft({ phone: number, parentName: customer.parent_name, childName: child?.name ?? '', dateOfBirth: details?.date_of_birth, values: { parent_name: customer.parent_name, child_name: child?.name ?? '', date_of_birth: details?.date_of_birth, business_name: 'QureoCity' } });
  };

  const invalidateVisitHistory = (childId: string) => {
    historyRequests.current.delete(childId);
    setHistoryLoadingId(current => current === childId ? null : current);
    setHistoryByChild(current => {
      const next = { ...current };
      delete next[childId];
      return next;
    });
    setHistoryOpenId(current => current === childId ? null : current);
  };

  const checkIn = async (customer: Customer, child: ChildSummary, dayPassId: string | null, legacyDuration?: number | null, membershipDuration?: 60 | 120) => {
    setBusyChildId(child.id); setError(null);
    const args = {
      p_customer_id: customer.customer_id,
      p_child_ids: [child.id],
      p_client_key: `admin-mobile-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
    };
    const { data, error: actionError } = await (membershipDuration !== undefined
      ? supabase.rpc('checkin_create_member_sessions', { ...args, p_duration_mins: membershipDuration })
      : legacyDuration === undefined
        ? supabase.rpc('checkin_create_day_pass_sessions', { ...args, p_day_pass_id: dayPassId })
        : supabase.rpc('checkin_create_sessions', { ...args, p_duration_mins: legacyDuration, p_status: 'active' }));
    setBusyChildId(null); setDurationChild(null);
    if (actionError) {
      setError(`${actionError.message}${actionError.code ? ` (${actionError.code})` : ''}`);
      if (familyFollowup?.stages[familyFollowup.index]?.child.id === child.id) setFamilyFollowup(null);
      return;
    }
    clearDirectoryCache();
    invalidateVisitHistory(child.id);
    const sessionId = data?.sessions?.[0]?.session_id ?? null;
    setRows((current) => current.map((row) => {
      if (row.customer_id !== customer.customer_id) return row;
      const children = (row.children ?? []).map((item) => item.id === child.id ? { ...item, currently_checked_in: true, active_session_id: sessionId } : item);
      return { ...row, currently_checked_in: children.some((item) => item.currently_checked_in), children };
    }));
    if (familyFollowup?.stages[familyFollowup.index]?.child.id === child.id) {
      setFamilyFollowup(current => current ? { ...current, index: current.index + 1 } : current);
    }
  };

  const beginCheckIn = async (customer: Customer, child: ChildSummary, selectedPass?: string) => {
    if (child.subscription_active) {
      setDurationChild({ customerId: customer.customer_id, child, mode: 'membership' });
      return;
    }
    setBusyChildId(child.id); setError(null);
    const { data, error: optionsError } = await supabase.rpc('checkin_day_pass_options', {
      p_customer_id: customer.customer_id,
      p_child_ids: [child.id],
    });
    setBusyChildId(null);
    if (optionsError?.code === 'PGRST202') {
      setDurationChild({ customerId: customer.customer_id, child, mode: 'passes', options: { plans: [], covered_child_ids: [], catalog_configured: false } });
      return;
    }
    if (optionsError || !data) {
      setError(optionsError ? `${optionsError.message}${optionsError.code ? ` (${optionsError.code})` : ''}` : 'Could not load check-in options.');
      if (familyFollowup?.stages[familyFollowup.index]?.child.id === child.id) setFamilyFollowup(null);
      return;
    }
    const options = data as DayPassOptions;
    if (options.covered_child_ids.includes(child.id)) {
      void checkIn(customer, child, null);
      return;
    }
    // Revalidate the preselected pass after registration and honour existing coverage first.
    if (selectedPass && options.plans.some(plan => plan.id === selectedPass)) {
      await checkIn(customer, child, selectedPass);
      return;
    }
    setDurationChild({ customerId: customer.customer_id, child, mode: 'passes', options });
  };

  const checkOut = (customer: Customer, child: ChildSummary) => {
    if (!child.active_session_id) return;
    confirm('Check this child out?', `${child.name} · ${customer.parent_name}`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Check out', onPress: () => { void applyCheckOut(customer, child); } },
    ]);
  };
  const applyCheckOut = async (customer: Customer, child: ChildSummary) => {
    setBusyChildId(child.id); setError(null);
    const { error: actionError } = await supabase.rpc('checkout_session', { p_session_id: child.active_session_id });
    setBusyChildId(null);
    if (actionError) { setError(`${actionError.message}${actionError.code ? ` (${actionError.code})` : ''}`); return; }
    clearDirectoryCache();
    invalidateVisitHistory(child.id);
    setRows((current) => current.map((row) => {
      if (row.customer_id !== customer.customer_id) return row;
      const children = (row.children ?? []).map((item) => item.id === child.id ? { ...item, currently_checked_in: false, active_session_id: null } : item);
      return { ...row, currently_checked_in: children.some((item) => item.currently_checked_in), children };
    }));
  };

  const loadVisitPage = async (customerId: string, childId: string, offset: number) => {
    if (historyRequests.current.has(childId)) return;
    const request = Symbol();
    historyRequests.current.set(childId, request);
    setHistoryLoadingId(childId);
    setError(null);
    const { data, error: historyError } = await supabase.from('play_sessions')
      .select('start_time,ended_at,end_time,children!inner(customer_id)')
      .eq('children.customer_id', customerId).eq('child_id', childId)
      .order('start_time', { ascending: false }).order('id', { ascending: false }).range(offset, offset + 4);
    if (historyRequests.current.get(childId) !== request) return;
    historyRequests.current.delete(childId);
    setHistoryLoadingId(current => current === childId ? null : current);
    if (historyError) { setError(historyError.message); return; }
    const page = (data ?? []).map(visit => {
      const end = visit.ended_at ?? visit.end_time;
      return {
        checked_in_at: visit.start_time,
        checked_out_at: end,
        visit_day: visit.start_time.slice(0, 10),
        actual_duration_mins: end ? Math.max(0, Math.floor((Date.parse(end) - Date.parse(visit.start_time)) / 60_000)) : null,
      };
    });
    setHistoryByChild(current => ({ ...current, [childId]: [...(offset ? current[childId] ?? [] : []), ...page] }));
    setHistoryHasMore(current => ({ ...current, [childId]: page.length === 5 }));
  };
  const toggleHistory = (customerId: string, childId: string) => {
    if (historyOpenId === childId) { setHistoryOpenId(null); return; }
    setHistoryOpenId(childId);
    if (!historyByChild[childId]) void loadVisitPage(customerId, childId, 0);
  };

  const loadMembershipHistory = async (childId: string, force = false) => {
    if (membershipHistoryRequests.current.has(childId) || (!force && membershipHistoryByChild[childId])) return;
    membershipHistoryRequests.current.add(childId);
    setMembershipHistoryLoadingId(childId);
    const baseColumns = 'id,receipt_number,registration_type,reviewed_at,submitted_at,reviewed_by,plan_id,plan_name_snapshot,estimated_plan_price,membership_started_on,membership_expires_on,plan:membership_plans(name)';
    const historyQuery = (columns: string) => supabase.from('membership_registrations')
      .select(columns)
      .eq('status', 'confirmed').in('registration_type', ['new', 'renewal'])
      .or(`child_id.eq.${childId},renewal_child_id.eq.${childId}`)
      .order('reviewed_at', { ascending: false, nullsFirst: false })
      .order('submitted_at', { ascending: false });
    let { data, error: historyError } = await historyQuery(`${baseColumns},edited_at,edited_by`);
    // Before migration 0145 the edit columns don't exist yet.
    if (historyError?.code === '42703') ({ data, error: historyError } = await historyQuery(baseColumns));
    membershipHistoryRequests.current.delete(childId);
    setMembershipHistoryLoadingId(current => current === childId ? null : current);
    if (historyError) { setError(historyError.message); return; }
    const memberships = (data ?? []) as unknown as MembershipHistoryRow[];
    setMembershipHistoryByChild(current => ({ ...current, [childId]: memberships }));
    const reviewerIds = [...new Set(memberships.flatMap(item => [item.reviewed_by, item.edited_by]).filter((id): id is string => Boolean(id)))];
    if (reviewerIds.length) {
      const { data: reviewerRows, error: reviewerError } = await supabase.from('employees').select('id,name').in('id', reviewerIds);
      if (!reviewerError) setMembershipReviewers(current => ({ ...current, ...Object.fromEntries((reviewerRows ?? []).map(employee => [employee.id, employee.name])) }));
    }
  };

  const openReceiptEdit = async (childId: string, record: MembershipHistoryRow) => {
    const added = new Date(record.reviewed_at ?? record.submitted_at).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    setReceiptError(null);
    setReceiptEdit({
      childId, registrationId: record.id, planId: record.plan_id, registrationType: record.registration_type,
      receipt: record.receipt_number, price: record.estimated_plan_price == null ? '' : String(Number(record.estimated_plan_price)),
      start: record.membership_started_on ?? '', end: record.membership_expires_on ?? '', addedOn: added,
    });
    if (receiptPlans.length) return;
    const { data, error: plansError } = await supabase.from('membership_plans')
      .select('id,name,price,active').eq('plan_type', 'recurring').order('active', { ascending: false }).order('name');
    if (plansError) { setReceiptError(plansError.message); return; }
    setReceiptPlans(((data ?? []) as { id: string; name: string; price: number | string | null; active: boolean | null }[])
      .map(plan => ({ id: plan.id, name: plan.name, price: plan.price == null ? null : Number(plan.price), active: plan.active !== false })));
  };

  const saveReceiptEdit = async () => {
    if (!receiptEdit || receiptSaving) return;
    const { childId, registrationId, planId, registrationType, receipt, price, start, end, addedOn } = receiptEdit;
    const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(new Date(value + 'T00:00:00Z').getTime());
    if (!planId) { setReceiptError('Choose a plan.'); return; }
    if (!receipt.trim()) { setReceiptError('Enter a receipt number.'); return; }
    const priceValue = price.trim() ? Number(price) : null;
    if (priceValue !== null && (!Number.isFinite(priceValue) || priceValue < 0)) { setReceiptError('Enter a price of 0 or more, or leave it empty.'); return; }
    if (!isDay(start)) { setReceiptError('Enter the start date as DD-MM-YYYY.'); return; }
    if (end.trim() && !isDay(end)) { setReceiptError('Enter the expiry date as DD-MM-YYYY, or leave it empty for no expiry.'); return; }
    if (end.trim() && end < start) { setReceiptError('The expiry date cannot be before the start date.'); return; }
    if (!isDay(addedOn)) { setReceiptError('Enter the date it was added as DD-MM-YYYY.'); return; }
    setReceiptSaving(true); setReceiptError(null);
    const { error: saveError } = await supabase.rpc('admin_update_membership_receipt', {
      p_registration_id: registrationId, p_plan_id: planId, p_registration_type: registrationType,
      p_receipt_number: receipt.trim(), p_estimated_price: priceValue, p_started_on: start,
      p_expires_on: end.trim() || null, p_reviewed_on: addedOn,
    });
    setReceiptSaving(false);
    if (saveError) {
      setReceiptError(saveError.code === 'PGRST202'
        ? 'Editing needs migration 0145. Run it in the Supabase SQL editor first.'
        : saveError.message);
      return;
    }
    setReceiptEdit(null);
    void loadMembershipHistory(childId, true);
  };

  const toggleMembershipHistory = (childId: string) => {
    const opening = membershipHistoryOpenId !== childId;
    setMembershipHistoryOpenId(opening ? childId : null);
    if (opening && !membershipHistoryByChild[childId]) void loadMembershipHistory(childId);
  };

  const closePlanFilter = () => {
    Animated.timing(filterPopupProgress, {
      toValue: 0, duration: 150, easing: Easing.in(Easing.cubic), useNativeDriver: true,
    }).start(() => setPlanFilterOpen(false));
  };

  const lookupAddCustomerPhone = async () => {
    const digits = phoneDigits(parentPhone);
    if (digits.length !== 10) { setError('Enter a 10-digit phone number.'); return; }
    setLookingUpAddPhone(true); setError(null); setParentPhone(digits);
    try {
      const { data, error: lookupError } = await supabase.rpc('checkin_lookup', {
        p_phone: digits, p_client_key: addCustomerLookupKey.current,
      });
      if (lookupError) { setError(`${lookupError.message}${lookupError.code ? ` (${lookupError.code})` : ''}`); return; }
      if (!data?.found) {
        setExistingFamilyForAdd(null); setAddCustomerStep('new');
        return;
      }
      const { data: childRows, error: childrenError } = await supabase.from('children')
        .select('id,name,date_of_birth').eq('customer_id', data.customer_id).order('created_at');
      if (childrenError) { setError(`${childrenError.message}${childrenError.code ? ` (${childrenError.code})` : ''}`); return; }
      // Load the family's current status (on site, membership) so the admin can pick actions per child.
      const matches = await search(0, false, digits, 'all', null);
      setQuery(digits); setMembershipFilter('all'); setPlanFilter(null);
      const summary = matches?.find(row => row.customer_id === data.customer_id) ?? null;
      setExistingFamilyForAdd({
        customerId: data.customer_id,
        parentName: data.parent_name,
        phone: digits,
        children: (childRows ?? []).map(child => ({ id: child.id, name: child.name, dateOfBirth: child.date_of_birth })),
        summary,
      });
      setExistingActions({});
      setAddingChildToExisting(false);
      setNewChildren([emptyNewChild()]);
      setAddCustomerStep('existing');
    } catch {
      setError('Couldn’t check the phone number. Try again.');
    } finally {
      setLookingUpAddPhone(false);
    }
  };

  const followupStagesFor = (customer: Customer, child: ChildSummary, choice: ChildChoice): FamilyFollowupStage[] => {
    const stages: FamilyFollowupStage[] = [];
    if (choice.membership) stages.push({ kind: 'plan', customer, child, plan: choice.plan });
    const mode = visitMode(choice, child.subscription_active, staffMode);
    if (!child.currently_checked_in && (mode === 'membership' || mode === 'day-pass')) {
      stages.push({ kind: mode === 'membership' ? 'membership-checkin' : 'day-pass-checkin', customer, child, passId: choice.passId });
    }
    return stages;
  };

  const existingActionCount = existingFamilyForAdd
    ? Object.values(existingActions).filter(action => action.checkIn || action.membership).length
      + (addingChildToExisting && (newChildren[0]?.checkIn || newChildren[0]?.membership) ? 1 : 0)
    : 0;

  const continueWithExistingFamily = async () => {
    if (!existingFamilyForAdd) return;
    const family = existingFamilyForAdd;
    const customer: Customer = family.summary ?? {
      customer_id: family.customerId, parent_name: family.parentName, phone: family.phone, secondary_phone: null,
      created_at: new Date().toISOString(), any_active_subscription: false, currently_checked_in: false, children: [],
    };
    const stages: FamilyFollowupStage[] = [];
    let addedName: string | null = null;

    if (addingChildToExisting) {
      const draft = newChildren[0];
      const name = draft?.name.trim().replace(/\s+/g, ' ') ?? '';
      if (!name || !draft?.dateOfBirth) { setError('Enter the child’s name and date of birth.'); return; }
      const duplicate = family.children.some(existing =>
        normalizedChildName(existing.name) === normalizedChildName(name) && existing.dateOfBirth === draft.dateOfBirth,
      );
      if (duplicate) { setError('This child with the same date of birth is already listed in the family.'); return; }
      if (family.children.length >= MAX_FAMILY_CHILDREN) { setError(`A family can have up to ${MAX_FAMILY_CHILDREN} children.`); return; }
      setSavingFamily(true); setError(null);
      const { data, error: createError } = staffMode
        ? await supabase.rpc('checkin_add_child', {
          p_customer_id: family.customerId, p_name: name, p_date_of_birth: draft.dateOfBirth, p_client_key: addCustomerLookupKey.current,
        })
        : await supabase.rpc('admin_add_child_to_existing_family', {
          p_customer_id: family.customerId, p_name: name, p_date_of_birth: draft.dateOfBirth,
        });
      setSavingFamily(false);
      if (createError) { setError(`${createError.message}${createError.code ? ` (${createError.code})` : ''}`); return; }
      addedName = data?.name ?? name;
      if (data?.id) {
        const added: ChildSummary = {
          id: String(data.id), name: addedName ?? name, age: ageFromDate(draft.dateOfBirth), subscription_active: false,
          subscription_started_on: null, subscription_expires_on: null, plan_name: null, plan_id: null,
          currently_checked_in: false, active_session_id: null,
        };
        stages.push(...followupStagesFor(customer, added, draft));
      }
    }

    for (const child of customer.children ?? []) {
      const action = existingActions[child.id];
      if (action) stages.push(...followupStagesFor(customer, child, action));
    }

    if (!addedName && !stages.length) { setError('Choose what to do for at least one child, or add a new child.'); return; }

    const phone = family.phone;
    clearDirectoryCache();
    setAddFamilyOpen(false); setExistingFamilyForAdd(null); setAddingChildToExisting(false); setExistingActions({});
    setParentPhone(''); setParentName(''); setNewChildren([emptyNewChild()]); setAddCustomerStep('phone');
    setQuery(phone); setMembershipFilter('all'); setPlanFilter(null);
    void search(0, false, phone, 'all', null).then(() => {
      if (stages.length) {
        familyFollowupStarted.current = null; followupRequestedPlan.current = false;
        setFamilyFollowup({ id: ++familyFollowupId.current, stages, index: 0 });
      } else if (addedName) {
        notify('Child added', `${addedName} was added to the family.`);
      }
    });
  };

  const cancelFamilyFollowup = () => {
    const current = familyFollowup;
    setFamilyFollowup(null);
    if (!current) return;
    const remaining = [...new Set(current.stages.slice(current.index).map(stage => stage.child.name))];
    if (remaining.length) setError(`Stopped before finishing. Still to do for ${remaining.join(', ')}: open the child below to check in or add a membership.`);
  };

  const addFamily = async () => {
    const digits = phoneDigits(parentPhone);
    if (!parentName.trim() || digits.length !== 10) {
      setError('Enter the guardian name and a 10-digit phone number.'); return;
    }
    if (newChildren.some(child => !child.name.trim() || !child.dateOfBirth)) {
      setError('Enter each child’s name and date of birth.'); return;
    }
    const childKeys = new Set<string>();
    for (const child of newChildren) {
      const key = `${normalizedChildName(child.name)}\u0000${child.dateOfBirth}`;
      if (childKeys.has(key)) { setError('The same child name and date of birth appear more than once. Remove the duplicate before continuing.'); return; }
      childKeys.add(key);
    }
    setSavingFamily(true); setError(null);
    const { data, error: createError } = await supabase.rpc('checkin_register', {
      p_phone: digits, p_parent_name: parentName.trim(),
      p_children: newChildren.map(child => ({ name: child.name.trim().replace(/\s+/g, ' '), date_of_birth: child.dateOfBirth })),
      p_client_key: addCustomerLookupKey.current,
    });
    if (createError) { setSavingFamily(false); setError(`${createError.message}${createError.code ? ` (${createError.code})` : ''}`); return; }
    if (!data?.customer_id) { setSavingFamily(false); setError('Customer could not be created. Refresh and try again.'); return; }
    const { data: childRows, error: childRowsError } = await supabase.from('children')
      .select('id,name,date_of_birth').eq('customer_id', data.customer_id);
    setSavingFamily(false);
    const registeredChildren = (childRows ?? []) as Array<{ id: string; name: string; date_of_birth: string }>;
    const createdCustomer: Customer = {
      customer_id: String(data.customer_id), parent_name: parentName.trim(), phone: digits, secondary_phone: null,
      created_at: new Date().toISOString(), any_active_subscription: false, currently_checked_in: false, children: [],
    };
    const stages: FamilyFollowupStage[] = [];
    newChildren.forEach((draft, index) => {
      if (!draft.checkIn && !draft.membership) return;
      const registered = registeredChildren.find(row =>
        normalizedChildName(row.name) === normalizedChildName(draft.name) && row.date_of_birth === draft.dateOfBirth,
      );
      if (!registered?.id) return;
      const child: ChildSummary = {
        id: registered.id, name: registered.name, age: ageFromDate(registered.date_of_birth), subscription_active: false,
        subscription_started_on: null, subscription_expires_on: null, plan_name: null, plan_id: null,
        currently_checked_in: false, active_session_id: null,
      };
      stages.push(...followupStagesFor(createdCustomer, child, draft));
    });
    const hasRequestedActions = newChildren.some(child => child.checkIn || child.membership);
    const requestedActionMissingChild = hasRequestedActions && (Boolean(childRowsError)
      || newChildren.some(child => (child.checkIn || child.membership) && !registeredChildren.some(row =>
        normalizedChildName(row.name) === normalizedChildName(child.name) && row.date_of_birth === child.dateOfBirth,
      )));
    clearDirectoryCache();
    setAddFamilyOpen(false); setParentName(''); setParentPhone(''); setNewChildren([emptyNewChild()]);
    setAddCustomerStep('phone'); setQuery(digits); setMembershipFilter('all'); setPlanFilter(null);
    void search(0, false, digits, 'all', null).then(() => {
      if (requestedActionMissingChild) {
        setError('The family was created, but the child records could not be loaded for the selected actions. Open the family and complete them there.');
      } else if (stages.length) {
        familyFollowupStarted.current = null; followupRequestedPlan.current = false;
        setFamilyFollowup({ id: ++familyFollowupId.current, stages, index: 0 });
      }
    });
  };

  const beginEdit = async (customer: Customer, child: ChildSummary) => {
    const details = await loadChildDetails(customer.customer_id, child.id);
    if (!details) return;
    const contact = await loadCustomerContact(customer.customer_id);
    if (!contact) return;
    setEditing({ customerId: customer.customer_id, childId: child.id, parentName: customer.parent_name, phone: contact.phone, secondaryPhone: contact.secondary_phone ?? '', childName: child.name, dateOfBirth: details.date_of_birth, address: details.address ?? '', allergies: details.allergies ?? '', medicalConditions: details.medical_conditions ?? '', specialInstructions: details.special_instructions ?? '' });
  };

  const saveDetails = async () => {
    if (!editing) return;
    const phone = phoneDigits(editing.phone);
    const secondaryPhone = phoneDigits(editing.secondaryPhone);
    if (phone.length < 10 || phone.length > 15) { setError('Primary phone must have 10 to 15 digits.'); return; }
    if (secondaryPhone && (secondaryPhone.length < 10 || secondaryPhone.length > 15)) { setError('Secondary phone must have 10 to 15 digits or be blank.'); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(editing.dateOfBirth)) { setError('Enter the date of birth as DD-MM-YYYY.'); return; }
    setSavingDetails(true); setError(null);
    const { error: saveError } = await supabase.rpc('admin_update_customer_record_mobile', {
      p_customer_id: editing.customerId, p_child_id: editing.childId,
      p_parent_name: editing.parentName, p_phone: phone, p_secondary_phone: secondaryPhone || null,
      p_child_name: editing.childName,
      p_date_of_birth: editing.dateOfBirth, p_address: editing.address,
      p_allergies: editing.allergies, p_medical_conditions: editing.medicalConditions,
      p_special_instructions: editing.specialInstructions,
    });
    setSavingDetails(false);
    if (saveError) { setError(`${saveError.message}${saveError.code ? ` (${saveError.code})` : ''}`); return; }
    clearDirectoryCache();
    setRows((current) => current.map((row) => row.customer_id !== editing.customerId ? row : {
      ...row, parent_name: editing.parentName.trim(), phone, secondary_phone: secondaryPhone || null, children: (row.children ?? []).map((child) => child.id !== editing.childId ? child : { ...child, name: editing.childName.trim(), age: ageFromDate(editing.dateOfBirth) }),
    }));
    setContactsByCustomer((current) => ({ ...current, [editing.customerId]: { ...(current[editing.customerId] ?? { whatsapp_consent: false, photo_consent: false, how_heard: null }), phone, secondary_phone: secondaryPhone || null } }));
    setDetailsByChild((current) => ({ ...current, [editing.childId]: { date_of_birth: editing.dateOfBirth, address: editing.address.trim() || null, allergies: editing.allergies.trim() || null, medical_conditions: editing.medicalConditions.trim() || null, special_instructions: editing.specialInstructions.trim() || null } }));
    setEditing(null);
  };

  const deleteCustomer = (customer: Customer) => confirm('Delete this family?', `${customer.parent_name} and all child records will be removed. Historical registration records are preserved. This cannot be undone.`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete family', style: 'destructive', onPress: () => { void applyDelete(customer); } },
  ]);
  const applyDelete = async (customer: Customer) => {
    setDeletingCustomer(true); setError(null);
    const { error: deleteError } = await supabase.rpc('admin_delete_customer', { p_customer_id: customer.customer_id });
    setDeletingCustomer(false);
    if (deleteError) { setError(`${deleteError.message}${deleteError.code ? ` (${deleteError.code})` : ''}`); return; }
    clearDirectoryCache();
    setRows((current) => current.filter((row) => row.customer_id !== customer.customer_id));
    if (detail?.customerId === customer.customer_id) setDetail(null);
  };

  const deleteChildFromFamily = (customer: Customer, child: ChildSummary) => confirm(
    'Remove child from family?',
    `${child.name} and their child profile, visit, and membership records will be permanently removed from ${customer.parent_name}’s family. A current visit or active membership must be resolved first. Registration history is preserved.`,
    [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove child', style: 'destructive', onPress: () => { void applyDeleteChild(customer, child); } },
    ],
  );
  const applyDeleteChild = async (customer: Customer, child: ChildSummary) => {
    setDeletingChildId(child.id); setError(null);
    const { error: deleteError } = await supabase.rpc('admin_remove_child_from_family', { p_child_id: child.id });
    setDeletingChildId(null);
    if (deleteError) { setError(`${deleteError.message}${deleteError.code ? ` (${deleteError.code})` : ''}`); return; }
    clearDirectoryCache();
    setRows(current => current.map(row => row.customer_id !== customer.customer_id ? row : {
      ...row,
      children: (row.children ?? []).filter(item => item.id !== child.id),
    }));
    if (detail?.childId === child.id) setDetail({ customerId: customer.customer_id, childId: null });
    setHistoryOpenId(current => current === child.id ? null : current);
  };

  const openPlanPicker = async (customer: Customer, child: ChildSummary) => {
    setPlanForChild({ customerId: customer.customer_id, phone: customer.phone, child });
    if (planOptions.length) return;
    setPlanOptionsLoading(true);
    const { data, error: plansError } = await supabase.from('membership_plans')
      .select('id,name,plan_type,event_date').eq('active', true).order('plan_type').order('name');
    setPlanOptionsLoading(false);
    if (plansError) { setError(`${plansError.message}${plansError.code ? ` (${plansError.code})` : ''}`); if (familyFollowup) cancelFamilyFollowup(); return; }
    setPlanOptions((data as PlanOption[] | null) ?? []);
  };

  useEffect(() => {
    if (!familyFollowup) { familyFollowupStarted.current = null; return; }
    if (familyFollowup.index >= familyFollowup.stages.length) {
      setFamilyFollowup(null);
      if (followupRequestedPlan.current) {
        followupRequestedPlan.current = false;
        notify('All done', 'Everything selected is done. Plan requests are waiting for an admin to approve them.');
      } else notify('All done', 'Every selected check-in and membership action is complete.');
      return;
    }
    const token = `${familyFollowup.id}:${familyFollowup.index}`;
    if (familyFollowupStarted.current === token) return;
    familyFollowupStarted.current = token;
    const stage = familyFollowup.stages[familyFollowup.index];
    if (stage.kind === 'plan') {
      setPendingPlan(stage.plan ?? null);
      if (stage.plan) {
        setPlanForChild({customerId:stage.customer.customer_id, phone:stage.customer.phone, child:stage.child});
      } else void openPlanPicker(stage.customer, stage.child);
    } else if (stage.kind === 'membership-checkin') {
      setDurationChild({ customerId: stage.customer.customer_id, child: { ...stage.child, subscription_active: true }, mode: 'membership' });
    } else {
      void beginCheckIn(stage.customer, stage.child, stage.passId);
    }
  }, [familyFollowup]);

  const assignPlan = async (plan: PlanOption) => {
    if (!planForChild) return;
    setApplyingPlan(true); setError(null);
    // Staff can't assign plans: they send a request that an admin approves in Requests.
    const requestKey = `staff-plan-request-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const { data, error: assignError } = staffMode
      ? await supabase.rpc(plan.plan_type === 'special' ? 'submit_special_renewal' : 'submit_membership_renewal', {
        p_phone: planForChild.phone, p_child_id: planForChild.child.id, p_plan_id: plan.id, p_client_key: requestKey,
      })
      : plan.plan_type === 'recurring'
      ? await supabase.rpc('admin_apply_plan_to_child', { p_child_id: planForChild.child.id, p_plan_id: plan.id })
      : await supabase.rpc('admin_add_child_special_pass', { p_child_id: planForChild.child.id, p_plan_id: plan.id });
    setApplyingPlan(false);
    if (assignError) { setError(`${assignError.message}${assignError.code ? ` (${assignError.code})` : ''}`); return; }
    if (staffMode) {
      setPlanForChild(null);
      setPendingPlan(null);
      const requestedFor = planForChild.child;
      const inFollowup = familyFollowup?.stages[familyFollowup.index]?.kind === 'plan'
        && familyFollowup.stages[familyFollowup.index]?.child.id === requestedFor.id;
      if (inFollowup) {
        followupRequestedPlan.current = true;
        setFamilyFollowup(current => current ? { ...current, index: current.index + 1 } : current);
        return;
      }
      notify('Request sent', `${plan.name} for ${requestedFor.name} is waiting for an admin to approve it.${data?.receipt_number ? ` Receipt ${data.receipt_number}.` : ''}`);
      return;
    }
    clearDirectoryCache();
    setMembershipHistoryByChild(current => {
      const next = { ...current };
      delete next[planForChild.child.id];
      return next;
    });
    setPlanForChild(null);
    setPendingPlan(null);
    if (familyFollowup?.stages[familyFollowup.index]?.kind === 'plan'
      && familyFollowup.stages[familyFollowup.index]?.child.id === planForChild.child.id) {
      setFamilyFollowup(current => current ? { ...current, index: current.index + 1 } : current);
    }
    const customer = rows.find((row) => row.customer_id === planForChild.customerId);
    if (!familyFollowup) notify(data?.already_assigned ? 'Already assigned' : 'Plan assigned', `${plan.name}${plan.plan_type === 'recurring' && data?.receipt_number ? ` · Receipt ${data.receipt_number}` : ''}`);
    if (customer) void search(0, false, query || customer.phone);
  };

  const planOptionsForPicker = familyFollowup
    ? planOptions.filter(plan => plan.plan_type === 'recurring')
    : planOptions;

  const openPlanFilter = async () => {
    setFilterDraft({ expired: membershipFilter === 'expired', planId: planFilter });
    setPlanFilterOpen(true);
    if (planFilterOptions.length || planFilterLoading) return;
    setError(null);
    setPlanFilterLoading(true);
    const { data, error: plansError } = await supabase.from('membership_plans').select('id,name,plan_type,event_date,active').order('active',{ascending:false}).order('plan_type').order('name');
    setPlanFilterLoading(false);
    if (plansError) { setError(`${plansError.message}${plansError.code ? ` (${plansError.code})` : ''}`); return; }
    setPlanFilterOptions((data ?? []) as PlanOption[]);
  };

  const choosePlanFilter = (planId: string | null, filter: MembershipFilter) => {
    setMembershipFilter(filter); setPlanFilter(planId); closePlanFilter();
    setQuery('');
    void search(0, false, '', filter, planId, true);
  };

  const cancelMembership = () => {
    if (!membershipEdit || membershipSaving) return;
    const { childId, childName } = membershipEdit;
    confirm('Cancel membership?', `This ends membership access for ${childName} immediately.`, [
      { text: 'Keep membership', style: 'cancel' },
      { text: 'Cancel membership', style: 'destructive', onPress: async () => {
        setMembershipSaving(true);
        setError(null);
        const { data: cancelledRows, error: cancellationError } = await supabase.from('child_subscriptions')
          .update({ active: false, updated_at: new Date().toISOString() })
          .eq('child_id', childId).eq('active', true).select('child_id').maybeSingle();
        setMembershipSaving(false);
        if (cancellationError || !cancelledRows) {
          setError(cancellationError?.message ?? 'This membership is no longer active.');
          return;
        }
        clearDirectoryCache();
        setMembershipEdit(null);
        setRows(current => current.map(customer => ({
          ...customer,
          children: customer.children?.map(child => child.id === childId ? { ...child, subscription_active: false } : child) ?? null,
        })));
        await search(0, false, undefined, undefined, undefined, true);
      } },
    ]);
  };

  const removeMembershipAssignment = () => {
    if (!membershipEdit || membershipSaving) return;
    const { childId, childName, customerId } = membershipEdit;
    confirm('Remove accidental membership?', `This permanently removes ${childName}’s current membership assignment and its linked registration receipt, as if it had never been assigned. Use this only for a mistaken assignment. Memberships with recorded visits cannot be removed; cancel those instead.`, [
      { text: 'Keep membership', style: 'cancel' },
      { text: 'Remove assignment', style: 'destructive', onPress: async () => {
        setMembershipSaving(true);
        setError(null);
        const { error: removalError } = await supabase.rpc('admin_remove_child_membership_assignment', { p_child_id: childId });
        setMembershipSaving(false);
        if (removalError) {
          setError(`${removalError.message}${removalError.code ? ` (${removalError.code})` : ''}`);
          return;
        }
        clearDirectoryCache();
        setMembershipEdit(null);
        const customer = rows.find(row => row.customer_id === customerId);
        if (customer) void search(0, false, query || customer.phone);
        onMembershipChanged?.();
      } },
    ]);
  };

  const saveMembership = async () => {
    if (!membershipEdit) return;
    const { start, end, maxVisits } = membershipEdit;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) { setError('Choose a valid membership start and end date.'); return; }
    if (end < start) { setError('End date cannot be before the start date.'); return; }
    const remaining = maxVisits === null ? null : Number(visitsRemaining);
    if (maxVisits !== null && (!visitsRemaining.trim() || !Number.isInteger(remaining) || remaining! < 0)) { setError('Enter a whole number of visits remaining, 0 or more.'); return; }
    setMembershipSaving(true); setError(null);
    const { error: updateError } = await supabase.rpc('admin_update_child_membership_details', { p_child_id: membershipEdit.childId, p_started_on: start, p_expires_on: end, p_visits_remaining: remaining });
    setMembershipSaving(false);
    if (updateError) { setError(`${updateError.message}${updateError.code ? ` (${updateError.code})` : ''}`); return; }
    clearDirectoryCache();
    const customerId = membershipEdit.customerId; setMembershipEdit(null);
    const customer = rows.find((row) => row.customer_id === customerId);
    if (customer) void search(0, false, query || customer.phone);
  };

  const detailCustomer = rows.find(customer => customer.customer_id === detail?.customerId);
  const detailChild = detailCustomer?.children?.find(child => child.id === detail?.childId);
  const initialCheckInHandled = useRef(false);
  useEffect(() => {
    if (!quickCheckIn.current || initialCheckInHandled.current) return;
    const family = rows.find(row => initialCustomerId ? row.customer_id === initialCustomerId : row.children?.some(child => child.id === initialChildId));
    const child = family?.children?.find(row => row.id === (initialChildId ?? family.children?.[0]?.id));
    if (!family || !child) return;
    initialCheckInHandled.current = true;
    onInitialCheckInHandled?.();
    if (child.currently_checked_in) { notify('Already on site', `${child.name} is checked in already.`); return; }
    void beginCheckIn(family, child);
  }, [beginCheckIn, rows, initialCustomerId, initialChildId, notify, onInitialCheckInHandled]);
  const detailPlanId = detailChild?.plan_id;
  useEffect(() => {
    if (!detailPlanId) return;
    let active = true;
    void supabase.from('membership_plans').select('price').eq('id', detailPlanId).maybeSingle().then(({ data, error }) => {
      if (active && !error && data?.price != null) {
        setPlanPrice({ planId: detailPlanId, price: Number(data.price) });
      }
    });
    return () => { active = false; };
  }, [detailPlanId]);
  const detailAge = detailChild?.age != null ? detailChild.age + ' yrs' : null;
  const detailSafety = detailChild ? detailsByChild[detailChild.id] : null;
  const detailVisits = detailChild ? historyByChild[detailChild.id] : undefined;
  const profileChildId = detailChild?.id;
  const activatedOn = detailChild?.subscription_started_on;
  const membershipHistoryIsOpen = Boolean(detailChild && membershipHistoryOpenId === detailChild.id);
  useEffect(() => {
    const animation = Animated.timing(membershipHistoryChevron, {
      toValue: membershipHistoryIsOpen ? 1 : 0, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [membershipHistoryChevron, membershipHistoryIsOpen]);
  // Load the receipts with the profile so the count shows straight away and opening never waits on the network.
  const historyChildId = detailChild && (detailChild.plan_id || detailChild.plan_name || detailChild.subscription_started_on) ? detailChild.id : null;
  useEffect(() => {
    if (historyChildId) void loadMembershipHistory(historyChildId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [historyChildId]);
  useEffect(() => {
    if (!profileChildId || !activatedOn) return;
    let live = true;
    const start = new Date(activatedOn.slice(0, 10) + 'T00:00:00+05:30').toISOString();
    void supabase.from('play_sessions').select('id', { count: 'exact', head: true })
      .eq('child_id', profileChildId).in('status', ['active', 'completed', 'expired'])
      .gte('start_time', start)
      .then(({ count, error: requestError }) => {
        if (live) setVisitCounts({ childId: profileChildId, activatedOn, count: requestError ? null : count });
      });
    return () => { live = false; };
  }, [profileChildId, activatedOn, detailChild?.active_session_id]);
  const displayedVisits = visitCounts?.childId === profileChildId && visitCounts?.activatedOn === activatedOn ? visitCounts : null;

  const noPlan = useCallback((child: ChildSummary) => !child.plan_id && !child.plan_name && !child.subscription_started_on, []);
  const filterAccent = palette.mode === 'dark' ? palette.accentYellow : palette.primary;
  const membersSelected = membershipFilter === 'active' || membershipFilter === 'expired';
  const specialSelected = planFilterOptions.some(plan => plan.id === planFilter && plan.plan_type === 'special');
  const customerEntries = useMemo(() => rows.flatMap<{ customer: Customer; child: ChildSummary | null }>(customer => {
    const children = customer.children ?? [];
    return children.length ? children
      .filter(child => {
        if (membershipFilter === 'noPlan') return noPlan(child);
        if (!membersSelected) return true;
        if (specialSelected) return child.special_plan_ids?.includes(planFilter!) ?? false;
        return (membershipFilter === 'expired' || child.subscription_active) && (!planFilter || child.plan_id === planFilter);
      })
      .map(child => ({ customer, child }))
      : membershipFilter === 'all' || membershipFilter === 'noPlan' ? [{ customer, child: null }] : [];
  }), [rows, membershipFilter, membersSelected, specialSelected, planFilter, noPlan]);
  const listHeight = useRef(0);
  const viewportHeight = useRef(0);
  const loadNextPage = () => {
    if (!loading && !error && hasMore) void search(offset, true, undefined, undefined, undefined, true);
  };
  useEffect(() => {
    if (customerEntries.length === 0 || (viewportHeight.current > 0 && listHeight.current <= viewportHeight.current)) loadNextPage();
  }, [customerEntries.length, offset, hasMore, loading, error]);
  const closeCustomerDetail = () => {
    setProfileMenuOpen(false);
    setHistoryOpenId(null);
    setDetail(null);
    if (returnToMatchedFamilyAfterProfile.current) {
      if (Platform.OS !== 'ios') {
        setTimeout(() => {
          returnToMatchedFamilyAfterProfile.current = false;
          setAddFamilyOpen(true);
        }, 350);
      }
      return;
    }
    if (onCloseProfile) {
      onCloseProfile();
      return;
    }
    if (query) {
      setQuery('');
      void search(0, false, '', membershipFilter, planFilter, true);
    }
  };
  const openMembershipAction = (customer: Customer, child: ChildSummary) => {
    setError(null);
    if (!child.subscription_active || staffMode) {
      void openPlanPicker(customer, child);
      return;
    }
    setMembershipEdit({
      customerId: customer.customer_id, childId: child.id, childName: child.name,
      start: child.subscription_started_on ?? '', end: child.subscription_expires_on ?? '',
      maxVisits: child.max_visits ?? null, visitsUsed: child.visits_used ?? 0, expired: false,
    });
    setVisitsRemaining(child.max_visits == null ? '' : String(Math.max(child.max_visits - (child.visits_used ?? 0), 0)));
  };

  const openCustomerDetail = useCallback((customer: Customer, child: ChildSummary | null) => {
    setProfileMenuOpen(false);
    setHistoryOpenId(null);
    setDetail({ customerId: customer.customer_id, childId: child?.id ?? null });
    void loadCustomerContact(customer.customer_id);
    if (child) {
      void loadChildDetails(customer.customer_id, child.id);
    }
  }, [loadChildDetails, loadCustomerContact]);
  const openPendingAddCustomerProfile = useCallback(() => {
    const pending = pendingAddCustomerProfile.current;
    if (!pending) return;
    pendingAddCustomerProfile.current = null;
    openCustomerDetail(pending.customer, pending.child);
  }, [openCustomerDetail]);
  useEffect(() => {
    if (!addFamilyOpen && Platform.OS !== 'ios') openPendingAddCustomerProfile();
  }, [addFamilyOpen, openPendingAddCustomerProfile]);

  const openMatchedChild = async (family: ExistingFamilyForAdd, childId: string) => {
    if (lookingUpAddPhone || savingFamily) return;
    setLookingUpAddPhone(true);
    setError(null);
    try {
      const matches = await search(0, false, family.phone, 'all', null);
      const customer = matches?.find(row => row.customer_id === family.customerId);
      const child = customer?.children?.find(row => row.id === childId);
      if (!customer || !child) {
        setError('Couldn’t open this child’s profile. Try again.');
        return;
      }
      setQuery(family.phone);
      setMembershipFilter('all');
      setPlanFilter(null);
      pendingAddCustomerProfile.current = { customer, child };
      returnToMatchedFamilyAfterProfile.current = true;
      setAddFamilyOpen(false);
    } catch {
      setError('Couldn’t open this child’s profile. Try again.');
    } finally {
      setLookingUpAddPhone(false);
    }
  };

  return (
    <View style={styles.root}>
      <FlatList data={customerEntries}
        keyExtractor={({ customer, child }) => child?.id ?? customer.customer_id}
        contentContainerStyle={styles.scroll}
        onLayout={({ nativeEvent }) => { viewportHeight.current = nativeEvent.layout.height; }}
        onContentSizeChange={(_, height) => {
          listHeight.current = height;
          if (viewportHeight.current > 0 && height <= viewportHeight.current) loadNextPage();
        }}
        onEndReached={loadNextPage} onEndReachedThreshold={0.3}
        keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}
        ListHeaderComponent={<>
        <View style={styles.header}>
          <View>
            <Text accessibilityRole="header" style={[styles.title, headline]}>Customers</Text>
            <Text style={[styles.description, fontsLoaded && styles.instrument]}>{counts.total === null ? 'Customer directory' : counts.total + ' total' + (counts.active === null ? '' : ' · ' + counts.active + ' active')}</Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="Add customer" onPress={() => {
            setError(null); setAddCustomerStep('phone'); setExistingFamilyForAdd(null); setExistingActions({}); setAddingChildToExisting(false);
            setParentPhone(''); setParentName(''); setNewChildren([emptyNewChild()]); setAddFamilyOpen(true);
          }} style={styles.directoryAdd}>
            <Icon name="plus" size={22} color={C.ink} />
          </Pressable>
        </View>
        <View style={styles.directoryFilters} accessibilityRole="tablist">
          <SlidingTabIndicator index={membersSelected ? 1 : membershipFilter === 'noPlan' ? 2 : 0}
            count={3} inset={4} gap={3} color={palette.surfaceHighest} />
          {([['all', 'All'], ['active', 'Members'], ['noPlan', 'No Plan']] as const).map(([filter, label]) => {
            const selected = filter === 'active' ? membersSelected : membershipFilter === filter;
            const opensFilters = filter === 'active' && selected;
            return (
              <Pressable key={filter} accessibilityRole="tab" accessibilityState={{ selected }}
                accessibilityHint={opensFilters ? 'Opens member filters' : undefined}
                style={styles.directoryFilter} onPress={() => {
                  if (opensFilters) {
                    void openPlanFilter();
                    return;
                  }
                  if (selected) return;
                  setMembershipFilter(filter);
                  setPlanFilter(null);
                  setQuery('');
                  void search(0, false, '', filter, null, true);
                }}>
                <Text style={[{ color: selected ? palette.text : palette.textMuted }, fontsLoaded && styles.instrument]}>{label}</Text>
                {opensFilters ? (
                  <Svg width={14} height={14} viewBox="0 0 24 24" accessible={false}>
                    <Path d="M4 6h16M7 12h10M10 18h4" fill="none"
                      stroke={planFilter || membershipFilter === 'expired' ? filterAccent : palette.textMuted} strokeWidth={2} strokeLinecap="round" />
                  </Svg>
                ) : null}
              </Pressable>
            );
          })}
        </View>
        {error && !detail ? <View accessibilityRole="alert" style={styles.errorBox}><Text style={styles.errorText}>{error}</Text></View> : null}
        {!loading && !hasMore && customerEntries.length === 0 ? <Text style={styles.directoryEmpty}>No customers found</Text> : null}
        </>}
        renderItem={({ item: { customer, child } }) => {
          const active = child?.subscription_active;
          const expired = child && !active && !noPlan(child);
          const badge = child ? active ? child.plan_name ?? 'Member' : expired ? 'Expired' : 'No membership' : 'Family';
          const statusColor = active ? palette.emerald : expired ? palette.crimson : palette.textMuted;
          return <Animated.View style={directoryRevealStyle}><Pressable accessibilityRole="button"
            onPress={() => openCustomerDetail(customer, child)} style={[styles.directoryRow, staffMode && styles.staffDirectoryRow]}>
            <View style={{ flex: 1, gap: 4 }}>
              <View style={styles.directoryIdentity}>
                <Text style={[styles.directoryName, headline]}>{child?.name ?? customer.parent_name}</Text>
                {child ? <Text style={[styles.directoryMeta, fontsLoaded && styles.instrument]}>Age {child.age}</Text> : null}
              </View>
              <Text style={[styles.directoryMeta, fontsLoaded && styles.instrument]}>{child ? 'Parent: ' + customer.parent_name : customer.phone}</Text>
            </View>
            <View style={staffMode && child ? styles.staffRowSide : styles.directoryBadgeGroupWrap}>
            <View style={styles.directoryBadgeGroup}>
              <View style={[styles.directoryStatusDot, { backgroundColor: statusColor }]} />
              <Text numberOfLines={1} style={[styles.directoryBadge, { color: statusColor }, fontsLoaded && styles.instrument]}>{badge}</Text>
            </View>
            {staffMode && child ? (() => {
              const onSite = Boolean(child.currently_checked_in && child.active_session_id);
              const busy = busyChildId === child.id;
              return <Pressable accessibilityRole="button" accessibilityLabel={`${onSite ? 'Check out' : 'Check in'} ${child.name}`} disabled={busy} hitSlop={6}
                onPress={() => onSite ? checkOut(customer, child) : void beginCheckIn(customer, child)}
                style={({ pressed }) => [styles.rowAction, { backgroundColor: onSite ? palette.crimsonBg : palette.emeraldBg }, (pressed || busy) && styles.disabled]}>
                <Text style={[styles.rowActionText, { color: onSite ? palette.crimson : palette.emerald }, fontsLoaded && styles.instrument]}>{busy ? '…' : onSite ? 'Check out' : 'Check in'}</Text>
              </Pressable>;
            })() : null}
            </View>
          </Pressable></Animated.View>;
        }}
      />
      <Modal visible={Boolean(detailCustomer)} animationType="slide" presentationStyle="fullScreen"
        onDismiss={() => {
          if (returnToMatchedFamilyAfterProfile.current) {
            returnToMatchedFamilyAfterProfile.current = false;
            setError(null);
            setAddFamilyOpen(true);
          }
        }}
        onRequestClose={() => { if (!dismissConfirmation()) closeCustomerDetail(); }}>
        {detailCustomer ? <SafeAreaView edges={['top', 'bottom']} style={styles.editModalRoot}>
          <View style={styles.profileHeader}>
            <Pressable accessibilityRole="button" accessibilityLabel={onCloseProfile ? "Back to Daily Log" : "Back to customers"} onPress={closeCustomerDetail} hitSlop={8}>
              <Icon name="chevronLeft" size={24} color={C.ink} />
            </Pressable>
            <View style={styles.profileIdentity}>
              <Text numberOfLines={1} style={[styles.profileName, headline]}>{detailChild?.name ?? detailCustomer.parent_name}</Text>
              {detailAge ? <Text style={styles.directoryMeta}>{detailAge}</Text> : null}
            </View>
            {detailChild ? (detailChild.currently_checked_in && detailChild.active_session_id ? (
              <Pressable accessibilityRole="button" accessibilityLabel={`Check out ${detailChild.name}`} disabled={busyChildId === detailChild.id}
                onPress={() => checkOut(detailCustomer, detailChild)} hitSlop={8} style={styles.checkOutAction}>
                <Text style={[styles.checkOutText, fontsLoaded && styles.instrument]}>{busyChildId === detailChild.id ? 'Working…' : 'Check out'}</Text>
              </Pressable>
            ) : <Pressable accessibilityRole="button" accessibilityLabel={`Check in ${detailChild.name}`} disabled={busyChildId === detailChild.id}
              onPress={() => void beginCheckIn(detailCustomer, detailChild)} hitSlop={8} style={styles.checkInAction}>
              <Text style={[styles.checkInText, fontsLoaded && styles.instrument]}>{busyChildId === detailChild.id ? 'Working…' : 'Check in'}</Text>
            </Pressable>) : null}
            {staffMode ? null : <Pressable accessibilityRole="button" accessibilityLabel="Customer actions" accessibilityState={{ expanded: profileMenuOpen }}
              onPress={() => setProfileMenuOpen(open => !open)} hitSlop={12}>
              <View style={{ transform: [{ rotate: '90deg' }] }}><Icon name="more" size={22} color={C.ink} /></View>
            </Pressable>}
          </View>
          {profileMenuOpen ? <Pressable accessibilityLabel="Close customer actions" style={styles.profileMenuBackdrop} onPress={() => setProfileMenuOpen(false)} /> : null}
            <Animated.View pointerEvents={profileMenuOpen ? 'auto' : 'none'} accessibilityElementsHidden={!profileMenuOpen}
              importantForAccessibility={profileMenuOpen ? 'auto' : 'no-hide-descendants'}
              style={[styles.profileMenu, {
                opacity: profileMenuProgress,
                transform: [
                  { translateY: profileMenuProgress.interpolate({ inputRange: [0, 1], outputRange: [-7, 0] }) },
                  { scale: profileMenuProgress.interpolate({ inputRange: [0, 1], outputRange: [0.97, 1] }) },
                ],
              }]}>
              {detailChild ? <Pressable accessibilityRole="button" style={styles.profileMenuItem}
                onPress={() => { setProfileMenuOpen(false); void beginEdit(detailCustomer, detailChild); }}>
                <Text style={{ color: C.ink }}>Edit details</Text>
              </Pressable> : null}
              <Pressable accessibilityRole="button" disabled={deletingCustomer} style={styles.profileMenuItem}
                onPress={() => { setProfileMenuOpen(false); deleteCustomer(detailCustomer); }}>
                <Text style={{ color: C.coral }}>Delete family</Text>
              </Pressable>
            </Animated.View>
          <ScrollView contentContainerStyle={styles.profileContent} scrollEventThrottle={32}
            onScroll={({ nativeEvent: { layoutMeasurement, contentOffset, contentSize } }) => {
              if (!detailChild || historyOpenId !== detailChild.id || !detailVisits?.length || !historyHasMore[detailChild.id]
                || error || layoutMeasurement.height + contentOffset.y < contentSize.height - 100) return;
              void loadVisitPage(detailCustomer.customer_id, detailChild.id, detailVisits.length);
            }}>
            {error ? <Text style={styles.errorText}>{error}</Text> : null}
            <StaggeredEntrance key={detailChild?.id ?? detailCustomer.customer_id}>
            {detailChild ? <>
              <View style={[styles.membershipHero, { backgroundColor: palette.mode === 'dark' ? 'rgba(168,85,247,0.28)' : palette.purpleBg }]}>
                <Pressable accessibilityRole="button"
                  accessibilityLabel={staffMode ? 'Request a plan' : detailChild.subscription_active ? 'Edit membership' : noPlan(detailChild) ? 'Assign plan' : 'Renew membership'}
                  onPress={() => openMembershipAction(detailCustomer, detailChild)} style={{ gap: 10 }}>
                  <View style={styles.membershipHeader}>
                    <Text numberOfLines={2} style={[styles.membershipName, headline]}>{detailChild.plan_name ?? 'No membership'}</Text>
                    <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} style={[styles.membershipPrice, fontsLoaded && styles.archivo]}>
                      {planPrice?.planId === detailPlanId && planPrice
                        ? new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2, minimumFractionDigits: 0 }).format(planPrice.price)
                        : '—'}
                    </Text>
                    <Icon name="chevronRight" color={palette.textMuted} size={13} />
                  </View>
                  <View style={styles.membershipStats}>
                    {[
                      { label: 'Visits', value: displayedVisits?.count?.toString() ?? '—', color: palette.text },
                      { label: 'Valid till', value: detailChild.subscription_expires_on ? shortProfileDate(detailChild.subscription_expires_on, false) : '—', color: palette.text },
                      { label: 'Status', value: detailChild.subscription_active ? 'Active' : noPlan(detailChild) ? 'No plan' : 'Inactive', color: detailChild.subscription_active ? palette.emerald : palette.textMuted },
                    ].map(item => <View key={item.label} style={{ flex: 1, gap: 4 }}>
                      <Text style={[styles.membershipStatValue, headline, { color: item.color }]}>{item.value}</Text>
                      <Text style={[styles.membershipStatLabel, fontsLoaded && styles.instrument]}>{item.label}</Text>
                    </View>)}
                  </View>
                </Pressable>
              </View>
              {!noPlan(detailChild) ? <View style={styles.membershipHistorySection}>
                <Pressable accessibilityRole="button" accessibilityState={{ expanded: membershipHistoryOpenId === detailChild.id }}
                  onPress={() => toggleMembershipHistory(detailChild.id)} style={styles.membershipHistoryToggle}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.membershipHistoryTitle, headline]}>Membership history</Text>
                    <Text style={[styles.membershipHistoryHint, fontsLoaded && styles.instrument]}>{membershipCountLabel(membershipHistoryByChild[detailChild.id], Boolean(detailChild.subscription_started_on))}</Text>
                  </View>
                  <Text style={[styles.membershipHistoryAction, fontsLoaded && styles.instrument]}>{membershipHistoryOpenId === detailChild.id ? 'Hide' : 'View'}</Text>
                  <Animated.View style={{ transform: [{ rotate: membershipHistoryChevron.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '90deg'] }) }] }}>
                    <Icon name="chevronRight" color={palette.textMuted} size={16} />
                  </Animated.View>
                </Pressable>
                <Collapsible open={membershipHistoryIsOpen}><View style={styles.membershipHistoryList}>
                  {membershipHistoryLoadingId === detailChild.id ? <ActivityIndicator color={palette.primary} /> : null}
                  {(() => {
                    const records = membershipHistoryByChild[detailChild.id] ?? [];
                    const liveStart = detailChild.subscription_started_on;
                    const first = records[0];
                    // The newest receipt and the live subscription are the same period: show them as one card.
                    const merged = Boolean(liveStart && first && first.plan_id && first.plan_id === detailChild.plan_id
                      && (!first.membership_started_on || first.membership_started_on === liveStart));
                    const text = [styles.membershipHistoryDetail, fontsLoaded && styles.instrument];
                    const day = (value: string) => new Date(value).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });
                    const footer = (record: MembershipHistoryRow) => {
                      const reviewer = record.reviewed_by ? membershipReviewers[record.reviewed_by] ?? 'Reviewer unavailable' : 'Not recorded';
                      const editor = record.edited_by ? membershipReviewers[record.edited_by] ?? 'an admin' : 'an admin';
                      return <>
                        <View style={styles.membershipHistoryFooter}>
                          <Text style={[...text, { flex: 1 }]}>Added {day(record.reviewed_at ?? record.submitted_at)} · By {reviewer}</Text>
                          {staffMode ? null : <Pressable accessibilityRole="button" accessibilityLabel={`Edit receipt ${record.receipt_number}`} hitSlop={10}
                            onPress={() => void openReceiptEdit(detailChild.id, record)}>
                            <Text style={[styles.membershipHistoryEdit, fontsLoaded && styles.instrument]}>Edit</Text>
                          </Pressable>}
                        </View>
                        {record.edited_at ? <Text style={[styles.membershipHistoryHint, fontsLoaded && styles.instrument]}>Edited {day(record.edited_at)} by {editor}</Text> : null}
                      </>;
                    };
                    const receiptLine = (record: MembershipHistoryRow) => {
                      const price = record.estimated_plan_price == null ? 'Not recorded' : formatRevenue(Number(record.estimated_plan_price));
                      return `Receipt ${record.receipt_number} · Estimated price ${price}`;
                    };
                    // The oldest confirmed membership is always the first one, even when it was saved as a renewal
                    // (for example after an accidental assignment was removed).
                    const typeLabel = (record: MembershipHistoryRow) => record.registration_type === 'renewal' && record.id !== records[records.length - 1]?.id ? 'Renewal' : 'First membership';
                    return <>
                      {liveStart ? <View style={[styles.membershipHistoryEntry, styles.membershipCurrentEntry]}>
                        <View style={styles.membershipHistoryEntryTop}>
                          <Text numberOfLines={2} style={[styles.membershipHistoryPlan, headline]}>
                            {merged ? (first!.plan_name_snapshot?.trim() || first!.plan?.name || detailChild.plan_name || 'Plan name unavailable') : 'Latest subscription period'}
                          </Text>
                          <View style={styles.membershipHistoryBadges}>
                            {merged ? <View style={styles.membershipLatestBadge}>
                              <Text style={[styles.membershipLatestBadgeText, fontsLoaded && styles.instrument]}>{typeLabel(first!)}</Text>
                            </View> : null}
                            <Text style={[styles.membershipHistoryType, fontsLoaded && styles.instrument]}>
                              {detailChild.subscription_active ? 'Active' : 'Expired'}
                            </Text>
                          </View>
                        </View>
                        <Text style={text}>
                          {merged ? '' : `${detailChild.plan_name ?? 'Plan name unavailable'} · `}Started {shortProfileDate(liveStart, false)}
                          {detailChild.subscription_expires_on ? ` · Valid until ${shortProfileDate(detailChild.subscription_expires_on, false)}` : ' · No expiry'}
                        </Text>
                        {detailChild.max_visits != null ? <Text style={text}>
                          Visits used {detailChild.visits_used ?? '—'} of {detailChild.max_visits}
                        </Text> : null}
                        {merged ? <>
                          <Text style={text}>{receiptLine(first!)}</Text>
                          {footer(first!)}
                        </> : <Text style={[styles.membershipHistoryHint, fontsLoaded && styles.instrument]}>No receipt matches this period.</Text>}
                      </View> : null}
                      {records.length === 0 && !membershipHistoryLoadingId ? <Text style={[styles.membershipHistoryHint, fontsLoaded && styles.instrument]}>
                        {liveStart ? 'No receipts were found. The current period above is still available.' : 'No saved membership records were found for this child.'}
                      </Text> : null}
                      {records.map((record, recordIndex) => {
                        if (merged && recordIndex === 0) return null;
                        const planName = record.plan_name_snapshot?.trim() || record.plan?.name || 'Plan name unavailable';
                        const dates = record.membership_started_on
                          ? `Started ${shortProfileDate(record.membership_started_on, false)} · ${record.membership_expires_on ? `Valid until ${shortProfileDate(record.membership_expires_on, false)}` : 'No expiry'}`
                          : 'Dates not recorded';
                        return <View key={record.id} style={[styles.membershipHistoryEntry, (liveStart || recordIndex > (merged ? 1 : 0)) && styles.membershipHistoryDivider]}>
                          <View style={styles.membershipHistoryEntryTop}>
                            <Text numberOfLines={2} style={[styles.membershipHistoryPlan, headline]}>{planName}</Text>
                            <View style={styles.membershipHistoryBadges}>
                              {recordIndex === 0 ? <View style={styles.membershipLatestBadge}>
                                <Text style={[styles.membershipLatestBadgeText, fontsLoaded && styles.instrument]}>Latest</Text>
                              </View> : null}
                              <Text style={[styles.membershipHistoryType, fontsLoaded && styles.instrument]}>{typeLabel(record)}</Text>
                            </View>
                          </View>
                          <Text style={text}>{receiptLine(record)}</Text>
                          <Text style={text}>{dates}</Text>
                          {footer(record)}
                        </View>;
                      })}
                    </>;
                  })()}
                </View></Collapsible>
              </View> : null}
              <View style={styles.profileSectionHeader}>
                <Text accessibilityRole="header" style={[styles.profileHeading, headline]}>Child &amp; Safety</Text>
              </View>
              <View>
                {detailLoading === detailChild.id ? <ActivityIndicator color={C.plum} /> : null}
                <ProfileField label="Date of Birth" value={detailSafety?.date_of_birth ? shortProfileDate(detailSafety.date_of_birth, true) + ' (' + detailChild.age + ' yrs)' : '—'} palette={palette} fontsLoaded={fontsLoaded} />
                <ProfileField label="Allergies / Notes" value={detailSafety ? [detailSafety.allergies, detailSafety.medical_conditions, detailSafety.special_instructions].filter(Boolean).join(' · ') || 'No notes recorded' : '—'} palette={palette} fontsLoaded={fontsLoaded} />
              </View>
            </> : null}
            <Text accessibilityRole="header" style={[styles.profileHeading, headline]}>Parent Details</Text>
            <View>
              <ProfileField label="Parent Name" value={detailCustomer.parent_name} palette={palette} fontsLoaded={fontsLoaded} />
              <View style={styles.profilePhoneRow}>
                <Text style={[styles.profilePhoneLabel, fontsLoaded && styles.instrument]}>Mobile</Text>
                <Pressable accessibilityRole="button" accessibilityLabel="Open WhatsApp draft"
                  onPress={() => void openWhatsAppDraft(detailCustomer, detailChild)} hitSlop={7}>
                  <WhatsAppMark color={palette.emerald} />
                </Pressable>
                <Pressable accessibilityRole="link" accessibilityLabel={'Call ' + detailCustomer.phone} onPress={() => void openPhone(detailCustomer.phone)} style={styles.profilePhoneAction}>
                  <Svg width={19} height={19} viewBox="0 0 24 24" fill="none"><Path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.79 19.79 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.12.96.36 1.9.7 2.79a2 2 0 0 1-.45 2.11L8.09 9.89a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.89.34 1.83.58 2.79.7A2 2 0 0 1 22 16.92Z" stroke={palette.text} strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" /></Svg>
                  <Text style={[styles.profilePhoneNumber, fontsLoaded && styles.instrument]}>{detailCustomer.phone}</Text>
                </Pressable>
              </View>
              {detailCustomer.secondary_phone ? <ProfileField label="Secondary Phone" value={detailCustomer.secondary_phone} palette={palette} fontsLoaded={fontsLoaded} onPress={() => void openPhone(detailCustomer.secondary_phone!)} /> : null}
              {detailSafety?.address ? <ProfileField label="Address" value={detailSafety.address} palette={palette} fontsLoaded={fontsLoaded} /> : null}
              {contactsByCustomer[detailCustomer.customer_id] ? <ProfileField label="Consent" palette={palette} fontsLoaded={fontsLoaded}
                value={'WhatsApp ' + (contactsByCustomer[detailCustomer.customer_id].whatsapp_consent ? 'Yes' : 'No') + ' · Photos ' + (contactsByCustomer[detailCustomer.customer_id].photo_consent ? 'Yes' : 'No')} /> : null}
            </View>
            {detailChild ? <>
              <Pressable accessibilityRole="button" accessibilityLabel="Recent Visits"
                accessibilityState={{ expanded: historyOpenId === detailChild.id }}
                onPress={() => void toggleHistory(detailCustomer.customer_id, detailChild.id)} style={styles.profileSectionHeader}>
                <Text style={[styles.profileHeading, headline]}>Recent Visits</Text>
                <TurningChevron open={historyOpenId === detailChild.id}><Icon name="chevronRight" color={palette.textMuted} size={17} /></TurningChevron>
              </Pressable>
              <Collapsible open={historyOpenId === detailChild.id}>
              {detailVisits?.length ? detailVisits.map((visit, index) => (
                <View key={visit.checked_in_at + index} style={styles.profileVisit}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.visitTitle, headline]}>{shortProfileDate(visit.visit_day, false, true)}</Text>
                    <Text style={styles.directoryMeta}>In {visitClock(visit.checked_in_at)}{visit.checked_out_at ? ' · Out ' + visitClock(visit.checked_out_at) : ''}</Text>
                  </View>
                  {visit.actual_duration_mins != null ? <Text style={[styles.visitTotal, fontsLoaded && styles.instrument]}>{formatVisitDuration(visit.actual_duration_mins)}</Text> : null}
                </View>
              )) : historyLoadingId !== detailChild.id && detailVisits ? <Text style={styles.directoryMeta}>No visits recorded yet.</Text> : null}
              {historyLoadingId === detailChild.id ? <ActivityIndicator color={palette.primary} /> : null}
              </Collapsible>
            </> : null}
            {detailChild && !staffMode ? <Pressable accessibilityRole="button" disabled={deletingChildId === detailChild.id}
              onPress={() => deleteChildFromFamily(detailCustomer, detailChild)} style={styles.deleteChildAction}>
              <Text style={styles.deleteChildActionText}>{deletingChildId === detailChild.id ? 'Removing…' : 'Remove child from family'}</Text>
            </Pressable> : null}
            </StaggeredEntrance>
          </ScrollView>
          <ConfirmationLayer active={Boolean(detailCustomer) && !membershipEdit} />
        </SafeAreaView> : null}
      </Modal>
      <Modal visible={durationChild !== null} transparent animationType="fade" onRequestClose={() => { setDurationChild(null); if (familyFollowup) cancelFamilyFollowup(); }}>
        <View style={styles.modalScrim}>
          <Pressable accessibilityRole="button" accessibilityLabel="Dismiss day-pass options"
            disabled={Boolean(busyChildId)} onPress={() => { setDurationChild(null); if (familyFollowup) cancelFamilyFollowup(); }} style={StyleSheet.absoluteFill} />
          <PopIn style={[styles.memberFilterPopup, styles.themedFormPopup]}>
          {durationChild ? (
            <>
              <View style={styles.modalHeader}>
                <Text accessibilityRole="header" style={[customerForm.title, styles.checkInPopupTitle, { flex: 1 }, fontsLoaded && styles.lexend]}>Check in {durationChild.child.name}</Text>
                <Pressable accessibilityRole="button" accessibilityLabel="Close check-in popup"
                  disabled={Boolean(busyChildId)} onPress={() => { setDurationChild(null); if (familyFollowup) cancelFamilyFollowup(); }} hitSlop={10} style={styles.modalClose}>
                  <Icon name="close" size={20} color={palette.textMuted} />
                </Pressable>
              </View>
              <Text style={[styles.checkInPopupCopy, fontsLoaded && styles.instrument]}>{durationChild.mode === 'membership'
                ? 'Choose the visit length. Membership covers this visit at no extra cost.'
                : 'Choose a day pass for this visit.'}</Text>
              {durationChild.mode === 'membership' ? <View>
                {([60, 120] as const).map((minutes, index) => <Pressable key={minutes} accessibilityRole="button"
                  disabled={busyChildId === durationChild.child.id}
                  onPress={() => {
                    const customer = familyFollowup?.stages[familyFollowup.index]?.customer ?? rows.find(row => row.customer_id === durationChild.customerId);
                    if (!customer) {
                      setDurationChild(null);
                      setError('This customer is no longer in the results. Search again.');
                      return;
                    }
                    void checkIn(customer, durationChild.child, null, undefined, minutes);
                  }}
                  style={({ pressed }) => [styles.passChoice, index > 0 && styles.passChoiceDivider, pressed && { opacity: 0.6 }, busyChildId === durationChild.child.id && styles.disabled]}>
                  <View style={{ flex: 1, gap: 3 }}>
                    <Text style={[styles.passChoiceName, fontsLoaded && styles.lexend]}>{minutes === 60 ? '1 hour' : '2 hours'}</Text>
                    <Text style={[styles.passChoiceDuration, fontsLoaded && styles.instrument]}>Included with membership · No extra cost</Text>
                  </View>
                  {busyChildId === durationChild.child.id ? <ActivityIndicator color={palette.primary} /> : <Icon name="chevronRight" size={15} color={palette.textMuted} />}
                </Pressable>)}
              </View> : <CheckInPassChoices key={durationChild.child.id} fontsLoaded={fontsLoaded} customerId={durationChild.customerId} childId={durationChild.child.id}
                initialOptions={durationChild.options}
                busy={busyChildId === durationChild.child.id} onSelect={(passId, legacyDuration) => {
                  const customer = familyFollowup?.stages[familyFollowup.index]?.customer ?? rows.find(row => row.customer_id === durationChild.customerId);
                  if (!customer) {
                    setDurationChild(null);
                    setError('This customer is no longer in the results. Search again.');
                    return;
                  }
                  void checkIn(customer, durationChild.child, passId, legacyDuration);
                }} />}
            </>
          ) : null}
          </PopIn>
        </View>
      </Modal>
      <Modal visible={addFamilyOpen} transparent animationType="fade"
        onDismiss={openPendingAddCustomerProfile}
        onRequestClose={() => { if (!savingFamily && !lookingUpAddPhone) setAddFamilyOpen(false); }}>
        <KeyboardAvoidingView style={styles.modalScrim} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <Pressable accessibilityLabel="Close add customer" style={StyleSheet.absoluteFill} disabled={savingFamily || lookingUpAddPhone}
            onPress={() => { setError(null); setAddFamilyOpen(false); }} />
          <PopIn style={[styles.memberFilterPopup, styles.themedFormPopup]}>
          <View style={styles.addCustomerHeader}>
            <Text accessibilityRole="header" style={[customerForm.title, styles.addCustomerTitle, fontsLoaded && styles.lexend]}>Add Customer</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Close add customer" disabled={savingFamily || lookingUpAddPhone}
              onPress={() => { setError(null); setAddFamilyOpen(false); }} style={styles.addCustomerIcon}>
              <Icon name="close" size={22} color={palette.text} />
            </Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" style={{ flexGrow: 0, flexShrink: 1 }} showsVerticalScrollIndicator={false}>
            {addCustomerStep === 'phone' ? <>
              <Text style={[customerForm.label, fontsLoaded && styles.instrument]}>Parent phone number</Text>
              <TextInput accessibilityLabel="Parent phone number" keyboardType="number-pad" keyboardAppearance={palette.mode}
                autoComplete="tel-national" maxLength={10} editable={!lookingUpAddPhone}
                onChangeText={value => { setError(null); setParentPhone(phoneDigits(value).slice(0, 10)); }}
                placeholder="10-digit phone number" placeholderTextColor={palette.textMuted}
                value={parentPhone} style={[customerForm.input, fontsLoaded && styles.instrument]} />
            </> : null}

            {addCustomerStep === 'existing' && existingFamilyForAdd ? <>
              <View style={[styles.newChildCard, { backgroundColor: palette.surface, borderColor: palette.outline }]}>
                <Text style={[styles.newChildTitle, { color: palette.text }]}>{existingFamilyForAdd.parentName}</Text>
                <Text style={[styles.addCustomerMeta, { marginTop: 5 }]}>{existingFamilyForAdd.phone}</Text>
                <Text style={[customerForm.label, { marginTop: 12 }]}>Children in this family</Text>
                {existingFamilyForAdd.children.length ? existingFamilyForAdd.children.map(child => {
                  const status = existingFamilyForAdd.summary?.children?.find(row => row.id === child.id) ?? null;
                  const onSite = Boolean(status?.currently_checked_in);
                  const member = Boolean(status?.subscription_active);
                  const statusText = onSite ? 'On site now' : member ? (status?.plan_name ?? 'Member') : 'No membership';
                  return <View key={child.id} style={styles.existingChildBlock}>
                    <View style={styles.existingChildRow}>
                      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                        <Text style={styles.matchedChildName} numberOfLines={1}>{child.name}</Text>
                        <Text style={styles.addCustomerMeta} numberOfLines={1}>{displayDate(child.dateOfBirth)} · {statusText}</Text>
                      </View>
                      <Pressable accessibilityRole="button" accessibilityLabel={'Open profile for ' + child.name} hitSlop={10}
                        disabled={savingFamily || lookingUpAddPhone} onPress={() => void openMatchedChild(existingFamilyForAdd, child.id)}
                        style={({ pressed }) => [styles.existingChildOpen, pressed && styles.disabled]}>
                        <Text style={[styles.existingChildOpenText, { color: palette.primary }]}>Profile</Text>
                        <Icon name="chevronRight" size={14} color={palette.primary} />
                      </Pressable>
                    </View>
                    {status ? <ChildActionPicker palette={palette} staff={staffMode} member={member} onSite={onSite}
                      customerId={existingFamilyForAdd.customerId} childId={child.id}
                      value={existingActions[child.id] ?? noVisit} disabled={savingFamily}
                      onChange={action => { setError(null); setExistingActions(current => ({ ...current, [child.id]: action })); }} /> : null}
                  </View>;
                }) : <Text style={styles.addCustomerMeta}>No children are registered yet.</Text>}
              </View>
              {addingChildToExisting ? <View style={[styles.newChildCard, { backgroundColor: palette.surface, borderColor: palette.outline }]}>
                <Text style={[styles.newChildTitle, { color: palette.text, marginBottom: 8 }]}>Add child to this family</Text>
                <TextInput accessibilityLabel="New child name" maxLength={120}
                  onChangeText={name => setNewChildren([{ ...newChildren[0], name }])}
                  placeholder="Child’s full name" placeholderTextColor={palette.textMuted} value={newChildren[0]?.name ?? ''} style={customerForm.input} />
                <BirthDateDial value={newChildren[0]?.dateOfBirth ?? ''}
                  onChange={dateOfBirth => setNewChildren([{ ...newChildren[0], dateOfBirth }])} />
                <ChildActionPicker palette={palette} staff={staffMode} disabled={savingFamily}
                  value={newChildren[0]}
                  onChange={choice => setNewChildren([{name:newChildren[0].name, dateOfBirth:newChildren[0].dateOfBirth, ...choice}])} />
                <Pressable accessibilityRole="button" disabled={savingFamily} hitSlop={8}
                  onPress={() => { setError(null); setAddingChildToExisting(false); setNewChildren([emptyNewChild()]); }}
                  style={styles.cancelNewChild}>
                  <Text style={[styles.removeNewChildText, { color: palette.crimson }]}>Cancel new child</Text>
                </Pressable>
              </View> : null}
              {!addingChildToExisting && existingFamilyForAdd.children.length < MAX_FAMILY_CHILDREN ? <Pressable accessibilityRole="button"
                onPress={() => { setError(null); setNewChildren([emptyNewChild()]); setAddingChildToExisting(true); }}
                style={[styles.addNewChild, { borderColor: palette.primary }]}>
                <Text style={[styles.addNewChildText, { color: palette.primary }]}>+ Add child to existing family</Text>
              </Pressable> : null}
              {existingFamilyForAdd.children.length >= MAX_FAMILY_CHILDREN ? <Text style={styles.addCustomerMeta}>This family already has the maximum of {MAX_FAMILY_CHILDREN} children.</Text> : null}
            </> : null}

            {addCustomerStep === 'new' ? <>
              <Text style={customerForm.label}>Parent or guardian name</Text>
              <TextInput accessibilityLabel="Parent or guardian name" maxLength={120} onChangeText={setParentName}
                placeholder="Full name" placeholderTextColor={palette.textMuted} value={parentName} style={customerForm.input} />
              <Text style={[customerForm.label, { marginTop: 12 }]}>Children</Text>
              {newChildren.map((child, index) => <View key={index} style={[styles.newChildCard, { backgroundColor: palette.surface, borderColor: palette.outline }]}>
                <View style={styles.newChildHeader}>
                  <Text style={[styles.newChildTitle, { color: palette.text }]}>Child {index + 1}</Text>
                  {newChildren.length > 1 ? <Pressable accessibilityRole="button" accessibilityLabel={`Remove child ${index + 1}`} disabled={savingFamily}
                    onPress={() => setNewChildren(current => current.filter((_, childIndex) => childIndex !== index))} style={styles.removeNewChild}>
                    <Text style={[styles.removeNewChildText, { color: palette.crimson }]}>Remove</Text>
                  </Pressable> : null}
                </View>
                <TextInput accessibilityLabel={`Child ${index + 1} name`} maxLength={120}
                  onChangeText={name => setNewChildren(current => current.map((row, childIndex) => childIndex === index ? { ...row, name } : row))}
                  placeholder={`Child ${index + 1} name`} placeholderTextColor={palette.textMuted} value={child.name} style={customerForm.input} />
                <BirthDateDial value={child.dateOfBirth}
                  onChange={dateOfBirth => setNewChildren(current => current.map((row, childIndex) => childIndex === index ? { ...row, dateOfBirth } : row))} />
                <ChildActionPicker palette={palette} staff={staffMode} disabled={savingFamily}
                  value={child}
                  onChange={choice => setNewChildren(current => current.map((row, childIndex) => childIndex === index
                    ? {name:row.name, dateOfBirth:row.dateOfBirth, ...choice} : row))} />
              </View>)}
              {newChildren.length < MAX_FAMILY_CHILDREN ? <Pressable accessibilityRole="button" disabled={savingFamily}
                onPress={() => setNewChildren(current => [...current, emptyNewChild()])} style={[styles.addNewChild, { borderColor: palette.primary }]}>
                <Text style={[styles.addNewChildText, { color: palette.primary }]}>+ Add another child</Text>
              </Pressable> : null}
            </> : null}
            {error ? <Text accessibilityRole="alert" style={[styles.formError, { color: palette.crimson }]}>{error}</Text> : null}
          </ScrollView>
          {addCustomerStep === 'phone' ? <View style={styles.formActions}>
            <Pressable accessibilityRole="button" accessibilityLabel="Continue" disabled={parentPhone.length !== 10 || lookingUpAddPhone}
              accessibilityState={{ disabled: parentPhone.length !== 10 || lookingUpAddPhone, busy: lookingUpAddPhone }}
              onPress={() => void lookupAddCustomerPhone()} style={[styles.addCustomerIcon, parentPhone.length !== 10 && styles.disabled]}>
              {lookingUpAddPhone ? <ActivityIndicator color={palette.text} /> : (
                <Svg width={24} height={24} viewBox="0 0 24 24">
                  <Path d="M4 12h15m-6-6 6 6-6 6" fill="none" stroke={palette.text} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
                </Svg>
              )}
            </Pressable>
          </View> : null}
          {addCustomerStep === 'new' ? <View style={styles.formActions}>
            <Pressable accessibilityRole="button" disabled={savingFamily} onPress={() => { setError(null); setParentName(''); setNewChildren([emptyNewChild()]); setAddCustomerStep('phone'); }} style={customerForm.option}><Text style={customerForm.optionText}>Back</Text></Pressable>
            <Pressable accessibilityRole="button" disabled={savingFamily} onPress={() => void addFamily()} style={[customerForm.save, savingFamily && styles.disabled]}>
              {savingFamily ? <ActivityIndicator color={customerForm.saveText.color} /> : <Text style={customerForm.saveText}>{newChildren.some(child => child.checkIn || child.membership) ? 'Save and continue' : 'Save customer'}</Text>}
            </Pressable>
          </View> : null}
          {addCustomerStep === 'existing' ? <View style={styles.formActions}>
            <Pressable accessibilityRole="button" disabled={savingFamily} onPress={() => { setError(null); setExistingFamilyForAdd(null); setExistingActions({}); setAddingChildToExisting(false); setParentName(''); setNewChildren([emptyNewChild()]); setAddCustomerStep('phone'); }} style={customerForm.option}><Text style={customerForm.optionText}>Different phone</Text></Pressable>
            {(() => {
              const ready = addingChildToExisting || existingActionCount > 0;
              const label = addingChildToExisting && existingActionCount === 0 ? 'Add child' : existingActionCount > 0 ? `Continue · ${existingActionCount}` : 'Continue';
              return <Pressable accessibilityRole="button" accessibilityState={{ disabled: !ready || savingFamily, busy: savingFamily }}
                disabled={!ready || savingFamily} onPress={() => void continueWithExistingFamily()}
                style={[customerForm.save, (!ready || savingFamily) && styles.disabled]}>
                {savingFamily ? <ActivityIndicator color={customerForm.saveText.color} /> : <Text style={customerForm.saveText}>{label}</Text>}
              </Pressable>;
            })()}
          </View> : null}
          </PopIn>
        </KeyboardAvoidingView>
      </Modal>
      <Modal visible={editing !== null} animationType="fade" transparent onRequestClose={() => setEditing(null)}>
        {editing ? <KeyboardAvoidingView style={styles.modalScrim} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <Pressable accessibilityLabel="Close edit details" style={StyleSheet.absoluteFill} disabled={savingDetails} onPress={() => setEditing(null)} />
          <View style={[styles.memberFilterPopup, styles.themedFormPopup]}>
          <Text accessibilityRole="header" style={[customerForm.title, headline]}>Edit family details</Text>
          <Text style={[customerForm.optionText, fontsLoaded && styles.instrument]}>{editing.childName || editing.parentName}</Text>
          <ScrollView style={styles.popupScroll} contentContainerStyle={styles.popupScrollContent}
            keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" showsVerticalScrollIndicator={false}>
          {([
            ['Parent or guardian name', 'parentName'], ['Primary phone', 'phone'], ['Secondary phone · optional', 'secondaryPhone'], ['Child name', 'childName'], ['Date of birth · DD-MM-YYYY', 'dateOfBirth'], ['Address', 'address'], ['Allergies', 'allergies'], ['Medical conditions', 'medicalConditions'], ['Special instructions', 'specialInstructions'],
          ] as const).map(([label, key]) => <View key={key}>
            <Text style={[customerForm.label, fontsLoaded && styles.instrument]}>{label}</Text>
            <TextInput accessibilityLabel={label} keyboardAppearance={palette.mode} keyboardType={key === 'dateOfBirth' ? 'number-pad' : key==='phone'||key==='secondaryPhone'?'phone-pad':'default'} maxLength={key === 'dateOfBirth' ? 10 : key==='phone'||key==='secondaryPhone'?24:1000} multiline={key === 'address' || key === 'allergies' || key === 'medicalConditions' || key === 'specialInstructions'} onChangeText={(value) => setEditing((current) => current ? { ...current, [key]: key === 'dateOfBirth' ? fromDmyInput(value) : value } : current)} placeholder={key === 'dateOfBirth' ? '18-06-2021' : label} placeholderTextColor={palette.textMuted} value={key === 'dateOfBirth' ? toDmy(editing[key]) : editing[key]} style={[customerForm.input, fontsLoaded && styles.instrument, (key === 'address' || key === 'allergies' || key === 'medicalConditions' || key === 'specialInstructions') && styles.multilineInput]} />
          </View>)}
          {error ? <Text accessibilityRole="alert" style={[styles.formError, styles.themedFormError]}>{error}</Text> : null}
          </ScrollView>
          <View style={styles.formActions}>
            <Pressable accessibilityRole="button" disabled={savingDetails} onPress={() => setEditing(null)} style={customerForm.option}>
              <Text style={customerForm.optionText}>Cancel</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={savingDetails} onPress={() => void saveDetails()}
              style={[customerForm.save, styles.membershipSave, savingDetails && styles.disabled]}>
              {savingDetails ? <ActivityIndicator color="#161616" /> :
                <Text style={[customerForm.saveText, { color: '#161616' }]}>Save changes</Text>}
            </Pressable>
          </View>
        </View></KeyboardAvoidingView> : null}
      </Modal>
      <Modal visible={planForChild !== null} animationType="fade" transparent onRequestClose={() => { if (!applyingPlan) { setPendingPlan(null); setPlanForChild(null); if (familyFollowup) cancelFamilyFollowup(); } }}>
        <KeyboardAvoidingView style={styles.modalScrim} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <Pressable accessibilityLabel="Dismiss plan popup" style={StyleSheet.absoluteFill} disabled={applyingPlan} onPress={() => { if (!applyingPlan) { setPendingPlan(null); setPlanForChild(null); if (familyFollowup) cancelFamilyFollowup(); } }} />
        <View style={[styles.memberFilterPopup, styles.themedFormPopup]}>
          <Text accessibilityRole="header" style={[customerForm.title, headline]}>{staffMode ? 'Request a plan' : planForChild?.child.plan_name ? 'Renew or change plan' : 'Assign a plan'}</Text>
          <Text style={[customerForm.optionText, fontsLoaded && styles.instrument]}>{planForChild?.child.name}</Text>
          {pendingPlan ? <>
            <Text style={[customerForm.label, fontsLoaded && styles.instrument]}>{staffMode ? `Send ${pendingPlan.name} for ${planForChild?.child.name ?? 'this child'} to an admin for approval?` : `${pendingPlan.id === planForChild?.child.plan_id ? 'Renew' : 'Assign'} ${pendingPlan.name} for ${planForChild?.child.name}?`}</Text>
            <View style={styles.formActions}>
              <Pressable accessibilityRole="button" disabled={applyingPlan} style={customerForm.option} onPress={() => {
                setPendingPlan(null);
                setError(null);
                const stage = familyFollowup?.stages[familyFollowup.index];
                if (stage?.kind === 'plan' && stage.plan) void openPlanPicker(stage.customer, stage.child);
              }}>
                <Text style={customerForm.optionText}>Back</Text>
              </Pressable>
              <Pressable accessibilityRole="button" disabled={applyingPlan} style={customerForm.save} onPress={() => void assignPlan(pendingPlan)}>
                <Text style={customerForm.saveText}>{applyingPlan ? 'Working…' : staffMode ? 'Send request' : 'Confirm'}</Text>
              </Pressable>
            </View>
          </> : planOptionsLoading ? <ActivityIndicator color={palette.text} style={styles.modalLoading} /> : planOptionsForPicker.length === 0 ? <Text style={customerForm.optionText}>{familyFollowup ? 'No active membership plans are available.' : 'No active plans are available.'}</Text> : <ScrollView style={styles.planList}>
            {[...planOptionsForPicker].sort((a, b) => Number(b.id === planForChild?.child.plan_id) - Number(a.id === planForChild?.child.plan_id)).map(plan => {
              const action = staffMode ? 'Request' : plan.id === planForChild?.child.plan_id ? 'Renew' : 'Assign';
              return <View key={plan.id} style={styles.flatPlanRow}>
                <View style={styles.planOptionText}>
                  <Text style={[styles.flatPlanName, fontsLoaded && styles.instrument]}>{plan.name}</Text>
                  <Text style={[customerForm.optionText, fontsLoaded && styles.instrument]}>
                    {plan.plan_type === 'special' ? `Special day · ${plan.event_date ?? 'Multiple dates'}` : 'Recurring membership'}
                  </Text>
                </View>
                <Pressable accessibilityRole="button" accessibilityLabel={action + ' ' + plan.name} disabled={applyingPlan}
                  onPress={() => { setError(null); setPendingPlan(plan); }}
                  style={({ pressed }) => [styles.flatPlanAction, pressed && styles.disabled]}>
                  <Text style={[styles.flatPlanActionText, fontsLoaded && styles.instrument]}>{action}</Text>
                </Pressable>
              </View>;
            })}
          </ScrollView>}
          {error ? <Text accessibilityRole="alert" style={[styles.formError, styles.themedFormError]}>{error}</Text> : null}
          <Pressable accessibilityRole="button" disabled={applyingPlan} onPress={() => { setPendingPlan(null); setPlanForChild(null); if (familyFollowup) cancelFamilyFollowup(); }}
            style={[customerForm.option, styles.planCancel]}><Text style={customerForm.optionText}>Close</Text></Pressable>
        </View>
        </KeyboardAvoidingView>
      </Modal>
      <Modal visible={planFilterOpen} transparent animationType="fade" onRequestClose={closePlanFilter}>
        <View style={styles.modalScrim}>
          <Pressable accessibilityLabel="Close member filters" style={StyleSheet.absoluteFill} onPress={closePlanFilter} />
          <Animated.View style={[styles.memberFilterPopup, {
            opacity: filterPopupProgress,
            transform: [
              { translateY: filterPopupProgress.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) },
              { scale: filterPopupProgress.interpolate({ inputRange: [0, 1], outputRange: [0.97, 1] }) },
            ],
          }]}>
            <Text accessibilityRole="header" style={[styles.memberFilterTitle, fontsLoaded && styles.lexend]}>Member filters</Text>
            <View style={styles.memberFilterOption}>
              <Text style={[styles.memberFilterName, fontsLoaded && styles.instrument]}>Expired memberships</Text>
              <Switch accessibilityLabel="Show expired memberships" value={filterDraft.expired}
                trackColor={{ false: palette.surfaceHighest, true: filterAccent }}
                thumbColor={filterDraft.expired && palette.mode === 'dark' ? palette.bg : palette.text}
                onValueChange={expired => setFilterDraft(current => ({
                  expired,
                  planId: expired && planFilterOptions.some(plan => plan.id === current.planId && plan.plan_type === 'special')
                    ? null : current.planId,
                }))} />
            </View>
            <ScrollView style={{ maxHeight: 300 }} keyboardShouldPersistTaps="handled">
              <Pressable accessibilityRole="button" accessibilityState={{ selected: !filterDraft.planId }}
                onPress={() => setFilterDraft(current => ({ ...current, planId: null }))}
                style={[styles.memberFilterOption, !filterDraft.planId && styles.memberFilterSelected]}>
                <Text style={[styles.memberFilterName, fontsLoaded && styles.instrument]}>All plans</Text>
                {!filterDraft.planId ? <Icon name="check" size={16} color={filterAccent} /> : null}
              </Pressable>
              {planFilterLoading ? <Text style={{ color: palette.textMuted }}>Loading plans…</Text> : null}
              {planFilterOptions.filter(plan => !filterDraft.expired || plan.plan_type === 'recurring').map(plan => (
                <Pressable key={plan.id} accessibilityRole="button" accessibilityState={{ selected: filterDraft.planId === plan.id }}
                  onPress={() => setFilterDraft(current => ({ ...current, planId: plan.id }))}
                  style={[styles.memberFilterOption, filterDraft.planId === plan.id && styles.memberFilterSelected]}>
                  <View style={styles.planOptionText}>
                    <Text style={[styles.memberFilterName, fontsLoaded && styles.instrument]}>{plan.name}</Text>
                    <Text style={[styles.memberFilterCategory, fontsLoaded && styles.instrument]}>{plan.plan_type === 'special' ? 'Special day' : 'Membership'}</Text>
                  </View>
                  {filterDraft.planId === plan.id ? <Icon name="check" size={16} color={filterAccent} /> : null}
                </Pressable>
              ))}
            </ScrollView>
            <Pressable accessibilityRole="button"
              onPress={() => choosePlanFilter(filterDraft.planId, filterDraft.expired ? 'expired' : 'active')}
              style={styles.memberFilterApply}>
              <Text style={[{ color: palette.onAccentYellow }, fontsLoaded && styles.instrument]}>Apply filters</Text>
            </Pressable>
          </Animated.View>
        </View>
      </Modal>
      <Modal visible={membershipEdit !== null} animationType="fade" transparent onRequestClose={() => { if (!dismissConfirmation() && !membershipSaving) setMembershipEdit(null); }}>
        <KeyboardAvoidingView style={styles.modalScrim} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <Pressable accessibilityLabel="Dismiss plan popup" style={StyleSheet.absoluteFill} disabled={membershipSaving} onPress={() => setMembershipEdit(null)} />
        {membershipEdit ? <View style={[styles.memberFilterPopup, styles.themedFormPopup]}>
          <Text accessibilityRole="header" style={[customerForm.title, headline]}>Edit membership</Text>
          <Text style={[customerForm.optionText, fontsLoaded && styles.instrument]}>{membershipEdit.childName}</Text>
          <ScrollView style={styles.popupScroll} contentContainerStyle={styles.popupScrollContent}
            keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" showsVerticalScrollIndicator={false}>
          {(['start', 'end'] as const).map(field => {
            const title = field === 'start' ? 'Start date' : 'End date';
            return <View key={field}>
              <Text style={[customerForm.label, fontsLoaded && styles.instrument]}>{title}</Text>
              <TextInput accessibilityLabel={title} editable={!membershipSaving}
                {...dateInputProps(membershipEdit[field], value => setMembershipEdit(current => current ? { ...current, [field]: value } : current))}
                placeholderTextColor={palette.textMuted} keyboardAppearance={palette.mode}
                style={[customerForm.input, fontsLoaded && styles.instrument]} />
            </View>;
          })}
          {membershipEdit.maxVisits !== null ? <>
            <Text style={[customerForm.label, fontsLoaded && styles.instrument]}>Visits remaining</Text>
            <TextInput accessibilityLabel="Membership visits remaining" value={visitsRemaining} onChangeText={setVisitsRemaining}
              editable={!membershipSaving} keyboardType="number-pad" keyboardAppearance={palette.mode} placeholder="0"
              placeholderTextColor={palette.textMuted} style={[customerForm.input, fontsLoaded && styles.instrument]} />
          </> : null}
          {error ? <Text accessibilityRole="alert" style={[styles.formError, styles.themedFormError]}>{error}</Text> : null}
          {!membershipEdit.expired ? <Pressable accessibilityRole="button" disabled={membershipSaving}
            onPress={cancelMembership} style={{ paddingVertical: 12 }}>
            <Text style={[styles.themedFormError, fontsLoaded && styles.instrument]}>Cancel membership</Text>
          </Pressable> : null}
          <Pressable accessibilityRole="button" disabled={membershipSaving}
            onPress={removeMembershipAssignment} style={{ paddingVertical: 12 }}>
            <Text style={[styles.themedFormError, fontsLoaded && styles.instrument]}>Remove accidental assignment</Text>
          </Pressable>
          </ScrollView>
          <View style={styles.formActions}>
            <Pressable accessibilityRole="button" disabled={membershipSaving} onPress={() => setMembershipEdit(null)} style={customerForm.option}>
              <Text style={customerForm.optionText}>Cancel</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={membershipSaving} onPress={() => void saveMembership()}
              style={[customerForm.save, styles.membershipSave, membershipSaving && styles.disabled]}>
              {membershipSaving ? <ActivityIndicator color="#161616" /> :
                <Text style={[customerForm.saveText, { color: '#161616' }]}>Save membership</Text>}
            </Pressable>
          </View>
        </View> : null}
          <ConfirmationLayer active={membershipEdit !== null} />
        </KeyboardAvoidingView>
      </Modal>
      <Modal visible={receiptEdit !== null} animationType="fade" transparent onRequestClose={() => { if (!receiptSaving) setReceiptEdit(null); }}>
        <KeyboardAvoidingView style={styles.modalScrim} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <Pressable accessibilityLabel="Close receipt editor" style={StyleSheet.absoluteFill} disabled={receiptSaving} onPress={() => setReceiptEdit(null)} />
        {receiptEdit ? <View style={[styles.memberFilterPopup, styles.themedFormPopup]}>
          <Text accessibilityRole="header" style={[customerForm.title, headline]}>Edit membership record</Text>
          <Text style={[customerForm.optionText, fontsLoaded && styles.instrument]}>Changes this receipt only. The live membership is edited from the membership card.</Text>
          <ScrollView style={styles.popupScroll} contentContainerStyle={styles.popupScrollContent}
            keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" showsVerticalScrollIndicator={false}>
          <Text style={[customerForm.label, fontsLoaded && styles.instrument]}>Plan</Text>
          {receiptPlans.length === 0 && !receiptError ? <ActivityIndicator color={palette.primary} style={{ marginVertical: 10 }} /> : null}
          {receiptPlans.map(plan => {
            const selected = receiptEdit.planId === plan.id;
            return <Pressable key={plan.id} accessibilityRole="radio" accessibilityState={{ selected }} disabled={receiptSaving}
              onPress={() => setReceiptEdit(current => current ? { ...current, planId: plan.id } : current)} style={styles.receiptPlanRow}>
              <View style={[styles.receiptRadio, selected && styles.receiptRadioOn]}>{selected ? <View style={styles.receiptRadioDot} /> : null}</View>
              <Text style={[styles.receiptPlanName, fontsLoaded && styles.instrument]}>{plan.name}</Text>
              <Text style={[styles.receiptPlanMeta, fontsLoaded && styles.instrument]}>
                {plan.price != null ? formatRevenue(plan.price) : ''}{plan.active ? '' : ' · Inactive'}
              </Text>
            </Pressable>;
          })}
          <Text style={[customerForm.label, fontsLoaded && styles.instrument]}>Type</Text>
          <View style={styles.receiptTypeRow}>
            {(['new', 'renewal'] as const).map(type => {
              const selected = receiptEdit.registrationType === type;
              return <Pressable key={type} accessibilityRole="radio" accessibilityState={{ selected }} disabled={receiptSaving}
                onPress={() => setReceiptEdit(current => current ? { ...current, registrationType: type } : current)} style={styles.receiptTypeOption}>
                <View style={[styles.receiptRadio, selected && styles.receiptRadioOn]}>{selected ? <View style={styles.receiptRadioDot} /> : null}</View>
                <Text style={[styles.receiptTypeText, fontsLoaded && styles.instrument]}>{type === 'new' ? 'First membership' : 'Renewal'}</Text>
              </Pressable>;
            })}
          </View>
          {([
            ['receipt', 'Receipt number', 'Q-000', 'default'],
            ['price', 'Estimated price (₹)', 'Leave empty if not known', 'decimal-pad'],
            ['start', 'Start date', 'DD-MM-YYYY', 'number-pad'],
            ['end', 'Valid until', 'DD-MM-YYYY, empty for no expiry', 'number-pad'],
            ['addedOn', 'Added on', 'DD-MM-YYYY', 'number-pad'],
          ] as const).map(([field, title, placeholder, keyboard]) => <View key={field}>
            <Text style={[customerForm.label, fontsLoaded && styles.instrument]}>{title}</Text>
            <TextInput accessibilityLabel={title} value={field === 'start' || field === 'end' || field === 'addedOn' ? toDmy(receiptEdit[field]) : receiptEdit[field]} editable={!receiptSaving} keyboardType={keyboard}
              autoCapitalize={field === 'receipt' ? 'characters' : 'none'} maxLength={field === 'start' || field === 'end' || field === 'addedOn' ? 10 : undefined}
              onChangeText={value => setReceiptEdit(current => current ? { ...current, [field]: field === 'start' || field === 'end' || field === 'addedOn' ? fromDmyInput(value) : value } : current)}
              placeholder={placeholder} placeholderTextColor={palette.textMuted} keyboardAppearance={palette.mode}
              style={[customerForm.input, fontsLoaded && styles.instrument]} />
          </View>)}
          {receiptError ? <Text accessibilityRole="alert" style={[styles.formError, styles.themedFormError]}>{receiptError}</Text> : null}
          </ScrollView>
          <View style={styles.formActions}>
            <Pressable accessibilityRole="button" disabled={receiptSaving} onPress={() => setReceiptEdit(null)} style={customerForm.option}>
              <Text style={customerForm.optionText}>Cancel</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={receiptSaving} onPress={() => void saveReceiptEdit()}
              style={[customerForm.save, styles.membershipSave, receiptSaving && styles.disabled]}>
              {receiptSaving ? <ActivityIndicator color="#161616" /> :
                <Text style={[customerForm.saveText, { color: '#161616' }]}>Save record</Text>}
            </Pressable>
          </View>
        </View> : null}
        </KeyboardAvoidingView>
      </Modal>
      <NativeMessageComposer open={Boolean(messageDraft)} onClose={() => setMessageDraft(null)} title={`Message ${messageDraft?.parentName ?? 'family'}`} phone={messageDraft?.phone ?? ''} event="customer_contact" values={messageDraft?.values ?? {}} initialMessage="Hi {{parent_name}}! This is {{business_name}}. How can we help you today?" canManageTemplates />
    </View>
  );
}

function displayDate(date: string) {
  return new Date(date.slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-IN', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

function visitClock(value: string) {
  return new Date(value).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
}

function membershipCountLabel(records: MembershipHistoryRow[] | undefined, hasLivePeriod: boolean) {
  if (!records) return 'Plans, receipts and dates';
  const count = Math.max(records.length, hasLivePeriod ? 1 : 0);
  if (count === 0) return 'No saved memberships yet';
  const oldest = records[records.length - 1];
  const since = oldest ? (oldest.membership_started_on ?? (oldest.reviewed_at ?? oldest.submitted_at).slice(0, 10)) : null;
  const sinceLabel = since ? new Date(since.slice(0, 10) + 'T00:00:00+05:30').toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', month: 'short', year: 'numeric' }) : null;
  return `${count} ${count === 1 ? 'membership' : 'memberships'}${count > 1 && sinceLabel ? ` since ${sinceLabel}` : ''}`;
}

function shortProfileDate(day: string, year: boolean, weekday = false) {
  return new Date(day.slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-US', {
    timeZone: 'UTC', month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}), ...(weekday ? { weekday: 'short' } : {}),
  });
}

function formatVisitDuration(minutes: number) {
  const hours = Math.floor(minutes / 60);
  return hours ? hours + 'h ' + minutes % 60 + 'm' : minutes + 'm';
}

function ProfileField({ label, value, palette, onPress, fontsLoaded }: {
  label: string; value: string; palette: StitchPalette; onPress?: () => void; fontsLoaded: boolean;
}) {
  const family = fontsLoaded ? 'InstrumentMedium' : undefined;
  const content = <Text style={{ color: palette.text, flex: 1, textAlign: 'right', fontFamily: family, fontSize: 14, lineHeight: 18 }}>{value}</Text>;
  const name = <Text style={{ color: palette.textMuted, width: '40%', fontFamily: family, fontSize: 13 }}>{label}</Text>;
  const row = { flexDirection: 'row' as const, justifyContent: 'space-between' as const, alignItems: 'center' as const,
    gap: 10, minHeight: 44, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.outline };
  return onPress ? <Pressable accessibilityRole="link" onPress={onPress} style={row}>{name}{content}</Pressable>
    : <View style={row}>{name}{content}</View>;
}

function WhatsAppMark({ color }: { color: string }) {
  // Chat bubble with a tail at the lower left and a handset centred inside it.
  return <Svg width={22} height={22} viewBox="0 0 24 24">
    <Path d="M12 3.1a8.8 8.8 0 0 0-7.6 13.3L3.1 20.9l4.6-1.2A8.8 8.8 0 1 0 12 3.1Z" fill="none" stroke={color} strokeWidth={1.7} strokeLinejoin="round" />
    <G transform="translate(7.15 7.05) scale(0.42)">
      <Path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.79 19.79 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.12.96.36 1.9.7 2.79a2 2 0 0 1-.45 2.11L8.09 9.89a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.89.34 1.83.58 2.79.7A2 2 0 0 1 22 16.92Z" fill={color} />
    </G>
  </Svg>;
}

function makeStyles(palette: StitchPalette) {
  const C = { canvas: palette.bg, surface: palette.surface, ink: palette.text, muted: palette.textMuted, line: palette.outline,
    plum: palette.primary, plumDark: palette.primary, plumTint: palette.purpleBg, mint: palette.emerald, coral: palette.crimson };
  const styles = StyleSheet.create({
    lexend: { fontFamily: 'LexendBold', fontWeight: 'normal' },
    instrument: { fontFamily: 'InstrumentMedium' },
    directoryAdd: { padding: 8 },
    memberFilterPopup: { alignSelf: 'center', width: '100%', maxWidth: 380, padding: 18, borderRadius: 24, backgroundColor: palette.surfaceHigh, borderWidth: 1, borderColor: palette.outline, gap: 10 },
    themedFormPopup: { maxHeight: '92%', backgroundColor: palette.mode === 'dark' ? palette.bg : palette.surface, borderColor: palette.outline },
    themedFormError: { color: palette.crimson },
    flatPlanRow: { minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 },
    flatPlanName: { color: palette.text, fontSize: 15, fontWeight: '600', marginBottom: 3 },
    flatPlanAction: { minHeight: 44, minWidth: 62, alignItems: 'flex-end', justifyContent: 'center' },
    flatPlanActionText: { color: palette.emerald, fontSize: 14, fontWeight: '700' },
    membershipEditScroll: { flexGrow: 0 },
    popupScroll: { flexGrow: 0, flexShrink: 1 },
    popupScrollContent: { paddingBottom: 6 },
    membershipSave: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: palette.outline },
    addCustomerHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    addCustomerTitle: { flexShrink: 1, marginBottom: 0 },
    addCustomerIcon: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
    addCustomerMeta: { color: palette.textMuted, fontSize: 13 },
    matchedChildName: { flex: 1, color: palette.text, fontSize: 12, fontWeight: '700' },
    memberFilterTitle: { color: palette.text, fontSize: 20, fontWeight: '700', marginBottom: 4 },
    memberFilterOption: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 14, marginBottom: 6 },
    memberFilterSelected: { backgroundColor: palette.surfaceHighest },
    memberFilterName: { color: palette.text, fontSize: 14 },
    memberFilterCategory: { color: palette.textMuted, fontSize: 12, marginTop: 2 },
    directoryFilters: { flexDirection: 'row', gap: 3, borderRadius: 999, backgroundColor: palette.surfaceLow, padding: 4, marginBottom: 10 },
    memberFilterApply: { minHeight: 44, borderRadius: 999, backgroundColor: palette.accentYellow, alignItems: 'center', justifyContent: 'center' },
    directoryFilter: { flex: 1, flexDirection: 'row', gap: 5, minHeight: 37, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
    directoryEmpty: { color: C.muted, paddingVertical: 16, textAlign: 'center' },
    directoryRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingVertical: 12, minHeight: 62, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
    directoryName: { color: C.ink, fontSize: 15, fontWeight: '700' },
    directoryMeta: { color: C.muted, fontSize: 13 },
    directoryIdentity: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: 6 },
    rowAction: { minHeight: 34, minWidth: 92, borderRadius: 999, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center' },
    staffDirectoryRow: { paddingVertical: 16, minHeight: 84 },
    staffRowSide: { maxWidth: '45%', alignItems: 'flex-end', gap: 10 },
    directoryBadgeGroupWrap: { maxWidth: '38%' },
    rowActionText: { fontSize: 12, fontWeight: '700' },
    directoryBadgeGroup: { maxWidth: '100%', flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 2 },
    directoryStatusDot: { width: 8, height: 8, borderRadius: 4 },
    directoryBadge: { flexShrink: 1, fontSize: 12, fontWeight: '700' },
    profileHeader: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12 },
    profileIdentity: { flex: 1, flexDirection: 'row', alignItems: 'baseline', gap: 8 },
    profileName: { flexShrink: 1, color: C.ink, fontSize: 20, fontWeight: '800' },
    profileMenuBackdrop: { position: 'absolute', top: 0, bottom: 0, right: 0, left: 0, zIndex: 3 },
    profileMenu: { position: 'absolute', right: 16, top: 62, zIndex: 4, elevation: 6, backgroundColor: C.surface, borderColor: C.line, borderWidth: 1, borderRadius: 13, padding: 4, minWidth: 140 },
    profileMenuItem: { padding: 12 },
    profilePhoneRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: C.line },
    profilePhoneLabel: { color: C.muted, fontSize: 13, flex: 1 },
    profilePhoneAction: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    profilePhoneNumber: { color: C.ink, fontSize: 14 },
    profileCall: { flexDirection: 'row', alignItems: 'center', gap: 5, padding: 9, borderRadius: 999, backgroundColor: palette.surfaceHigh },
    profileCallText: { color: C.ink, fontSize: 11, fontWeight: '700' },
    profileContent: { padding: 16, paddingBottom: 40, gap: 12 },
    profileHeading: { color: C.ink, fontSize: 18, fontWeight: '700', marginTop: 5 },
    archivo: { fontFamily: 'ArchivoBlack', fontWeight: 'normal' },
    membershipHero: { padding: 15, gap: 10, borderRadius: 24 },
    membershipHistorySection: { marginTop: 4 },
    membershipHistoryToggle: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8 },
    membershipHistoryTitle: { color: palette.text, fontSize: 14, fontWeight: '700' },
    membershipHistoryHint: { color: palette.textMuted, fontSize: 11, marginTop: 3 },
    membershipHistoryAction: { color: palette.primary, fontSize: 12, fontWeight: '700' },
    membershipHistoryList: { paddingBottom: 6 },
    membershipHistoryEntry: { paddingVertical: 12, gap: 5 },
    membershipHistoryDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.outline },
    membershipCurrentEntry: {},
    membershipHistoryEntryTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 },
    membershipHistoryPlan: { flex: 1, color: palette.text, fontSize: 14, fontWeight: '700' },
    membershipHistoryType: { color: palette.primary, fontSize: 11, fontWeight: '700' },
    membershipHistoryBadges: { flexDirection: 'row', alignItems: 'center', gap: 7, flexShrink: 0 },
    membershipLatestBadge: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 4, backgroundColor: palette.primary + '20' },
    membershipHistoryFooter: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    membershipHistoryEdit: { color: palette.primary, fontSize: 12, fontWeight: '700' },
    receiptPlanRow: { minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.outline },
    receiptPlanName: { flex: 1, color: palette.text, fontSize: 14 },
    receiptPlanMeta: { color: palette.textMuted, fontSize: 11 },
    receiptTypeRow: { flexDirection: 'row', gap: 22, marginTop: 4, marginBottom: 2 },
    receiptTypeOption: { minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: 8 },
    receiptRadio: { width: 18, height: 18, borderRadius: 9, borderWidth: 1.5, borderColor: palette.outline, alignItems: 'center', justifyContent: 'center' },
    receiptRadioOn: { borderColor: palette.primary },
    receiptRadioDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: palette.primary },
    receiptTypeText: { color: palette.text, fontSize: 13 },
    membershipLatestBadgeText: { color: palette.primary, fontSize: 9, fontWeight: '800' },
    membershipHistoryDetail: { color: palette.textMuted, fontSize: 11, lineHeight: 16 },
    membershipName: { flex: 1, color: C.ink, fontWeight: '800', fontSize: 18 },
    membershipHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, justifyContent: 'space-between' },
    membershipTag: { color: C.ink, backgroundColor: 'rgba(192,132,252,0.25)', borderRadius: 999, paddingVertical: 5, paddingHorizontal: 10, maxWidth: '57%', fontSize: 12 },
    membershipExpiry: { color: C.ink, fontSize: 12, flexShrink: 1, textAlign: 'right' },
    membershipPriceRow: { flexDirection: 'row', alignItems: 'baseline', flex: 1, gap: 5 },
    membershipInterval: { color: C.ink, fontSize: 16, fontWeight: '700' },
    membershipState: { flexDirection: 'row', alignItems: 'center', gap: 5 },
    membershipStatus: { fontSize: 13, fontWeight: '600' },
    membershipActions: { alignItems: 'flex-end' },
    membershipStats: { flexDirection: 'row', gap: 8, paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth, borderColor: palette.glassBorder },
    membershipStatValue: { color: C.ink, fontSize: 17, fontWeight: '700' },
    membershipStatLabel: { color: palette.mode === 'dark' ? '#E5E5E5' : C.muted, fontSize: 12 },
    visitTitle: { color: C.ink, fontSize: 14, fontWeight: '700', marginBottom: 4 },
    visitTotal: { color: C.muted, fontSize: 12 },
    membershipPrice: { color: C.ink, maxWidth: '38%', fontSize: 23, fontWeight: '800' },
    membershipHeroTitle: { color: C.ink, fontSize: 24, fontWeight: '800' },
    profileStatus: { color: C.plum, fontSize: 12, fontWeight: '700' },
    profileSection: { padding: 14, gap: 13, backgroundColor: C.surface, borderRadius: 16 },
    profileSectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    modalClose: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center', marginRight: -6, marginTop: -5 },
    profileVisit: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: C.line },
    deleteChildAction: { minHeight: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 11, borderWidth: 1, borderColor: '#E8C9C6', marginTop: 8 },
    deleteChildActionText: { color: C.coral, fontSize: 11, fontWeight: '800' },
    newChildCard: { borderWidth: 1, borderRadius: 13, padding: 11, marginBottom: 9 },
    newChildHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 7 },
    newChildTitle: { fontSize: 12, fontWeight: '800' },
    existingChildBlock: { paddingVertical: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line }, existingChildRow: { flexDirection: 'row', alignItems: 'center', gap: 10 }, existingChildOpen: { flexDirection: 'row', alignItems: 'center', gap: 2, minHeight: 32 }, existingChildOpenText: { fontSize: 12, fontWeight: '700' }, cancelNewChild: { alignSelf: 'flex-start', minHeight: 36, justifyContent: 'center', marginTop: 6 }, newChildActionRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 7 },
    newChildAction: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4 },
    newChildActionLabel: { flex: 1, fontSize: 9, fontWeight: '700' },
    removeNewChild: { minHeight: 32, justifyContent: 'center', paddingHorizontal: 7 },
    removeNewChildText: { fontSize: 10, fontWeight: '700' },
    addNewChild: { minHeight: 42, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderStyle: 'dashed', borderRadius: 11, marginTop: 2, marginBottom: 4 },
    addNewChildText: { fontSize: 11, fontWeight: '700' },
  root: { flex: 1, backgroundColor: C.canvas }, scroll: { flexGrow: 1, width: '100%', maxWidth: 600, alignSelf: 'center', paddingHorizontal: 0, paddingTop: 4, paddingBottom: 14 },
  header: { minHeight: 42, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }, backButton: { minHeight: 42, justifyContent: 'center', paddingHorizontal: 4 }, backText: { color: C.plum, fontSize: 13, fontWeight: '800' }, addButton: { minHeight: 39, borderRadius: 12, backgroundColor: C.plum, paddingHorizontal: 12, justifyContent: 'center' }, addButtonText: { color: '#FFFFFF', fontSize: 10, fontWeight: '900' }, eyebrow: { color: C.muted, fontSize: 9, letterSpacing: 1, fontWeight: '900' },
  title: { color: C.ink, fontSize: 19, fontWeight: '800', letterSpacing: -0.35 }, description: { color: C.muted, fontSize: 12, lineHeight: 18, marginTop: 5, marginBottom: 14 }, searchRow: { flexDirection: 'row', gap: 8 }, searchInput: { flex: 1, minWidth: 0, height: 46, borderWidth: 1, borderColor: C.line, borderRadius: 12, paddingHorizontal: 13, backgroundColor: C.surface, color: C.ink, fontSize: 13 }, searchButton: { minWidth: 78, borderRadius: 12, backgroundColor: C.plum, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 }, searchButtonText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' }, disabled: { opacity: 0.55 }, membershipFilters: { flexDirection:'row',gap:6,marginVertical:10 }, membershipFilter: { flex:1,minHeight:38,borderRadius:10,borderWidth:1,borderColor:C.line,backgroundColor:C.surface,alignItems:'center',justifyContent:'center' }, membershipFilterOn: { borderColor:C.plum,backgroundColor:C.plumTint }, membershipFilterText: { color:C.muted,fontSize:9,fontWeight:'800' }, membershipFilterTextOn: { color:C.plumDark }, planFilterRow:{flexDirection:'row',gap:7,marginBottom:11}, planFilterButton:{flex:1,minHeight:40,borderRadius:11,borderWidth:1,borderColor:C.line,backgroundColor:C.surface,paddingHorizontal:12,flexDirection:'row',alignItems:'center',justifyContent:'space-between'}, planFilterText:{color:C.plumDark,fontSize:10,fontWeight:'800'},planFilterCaret:{color:C.muted,fontSize:16},clearFilter:{minHeight:40,borderRadius:10,justifyContent:'center',paddingHorizontal:12,backgroundColor:C.plumTint},clearFilterText:{color:C.plumDark,fontSize:10,fontWeight:'800'}, filterToggle: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 9, marginBottom: 11 }, checkbox: { width: 19, height: 19, borderRadius: 6, borderWidth: 1, borderColor: '#C9BECF', backgroundColor: C.surface, alignItems: 'center', justifyContent: 'center' }, checkboxChecked: { borderColor: C.plum, backgroundColor: C.plum }, checkmark: { color: '#FFFFFF', fontSize: 12, fontWeight: '900' }, filterText: { color: C.ink, fontSize: 11, fontWeight: '700' },
  pressed: { opacity: 0.82 },
  customerCard: { borderWidth: 1, borderColor: C.line, borderRadius: 16, backgroundColor: C.surface, overflow: 'hidden', marginBottom: 9 }, customerSummary: { minHeight: 72, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 11 }, customerInitial: { width: 39, height: 39, borderRadius: 14, backgroundColor: C.plumTint, alignItems: 'center', justifyContent: 'center', marginRight: 10 }, initialText: { color: C.plumDark, fontSize: 15, fontWeight: '900' }, customerText: { flex: 1, minWidth: 0 }, customerName: { color: C.ink, fontSize: 12, fontWeight: '800' }, customerMeta: { color: C.muted, fontSize: 10, marginTop: 4 }, badgeColumn: { gap: 4, alignItems: 'flex-end', marginLeft: 6 }, onsiteBadge: { color: C.mint, backgroundColor: palette.emeraldBg, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 3, fontSize: 7, fontWeight: '900' }, memberBadge: { color: C.plum, backgroundColor: C.plumTint, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 3, fontSize: 7, fontWeight: '900' },
  childrenList: { borderTopWidth: 1, borderTopColor: C.line, padding: 10, gap: 8, backgroundColor: '#FCFBFA' }, parentExtra: { color: C.muted, fontSize: 9, paddingHorizontal: 4, paddingBottom: 2 }, contactCard:{borderWidth:1,borderColor:C.line,borderRadius:12,backgroundColor:C.surface,padding:11},contactHeading:{color:C.ink,fontSize:10,fontWeight:'900'},contactLine:{color:C.muted,fontSize:9,marginTop:5},contactConsent:{color:C.plumDark,fontSize:9,fontWeight:'700',marginTop:6},contactHint:{color:C.muted,fontSize:8,lineHeight:12,marginTop:5},contactActions:{flexDirection:'row',flexWrap:'wrap',gap:6,marginTop:9},contactButton:{minHeight:34,borderRadius:9,borderWidth:1,borderColor:C.line,justifyContent:'center',paddingHorizontal:10},contactButtonText:{color:C.plumDark,fontSize:8,fontWeight:'800'},whatsappButton:{minHeight:34,borderRadius:9,backgroundColor:'#EAF2E4',justifyContent:'center',paddingHorizontal:10},whatsappButtonText:{color:C.mint,fontSize:8,fontWeight:'900'}, deleteFamily: { minHeight: 36, alignSelf: 'flex-start', borderRadius: 9, borderWidth: 1, borderColor: '#E8C9C6', paddingHorizontal: 10, justifyContent: 'center' }, deleteFamilyText: { color: C.coral, fontSize: 8, fontWeight: '900' }, childCard: { borderWidth: 1, borderColor: C.line, borderRadius: 12, backgroundColor: C.surface, overflow: 'hidden' }, childHeader: { minHeight: 58, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 10, paddingVertical: 9 }, childTitleBlock: { flex: 1, minWidth: 0, paddingRight: 6 }, childName: { color: C.ink, fontSize: 11, fontWeight: '800' }, childSub: { color: C.muted, fontSize: 9, marginTop: 4 }, detailsLink: { color: C.plum, fontSize: 9, fontWeight: '800' }, childDetails: { borderTopWidth: 1, borderTopColor: C.line, padding: 10, gap: 4 }, childDetailLine: { color: C.muted, fontSize: 9, lineHeight: 14 }, medicalLine: { color: C.coral, fontSize: 9, lineHeight: 14 }, childActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingHorizontal: 9, paddingBottom: 9 }, smallAction: { minHeight: 35, borderRadius: 9, paddingHorizontal: 9, justifyContent: 'center', backgroundColor: C.plumTint }, smallActionText: { color: C.plumDark, fontSize: 8, fontWeight: '800' }, checkInAction: { minHeight: 44, justifyContent: 'center' }, checkInText: { color: palette.emerald, fontSize: 15, fontWeight: '700' }, checkOutAction: { minHeight: 44, justifyContent: 'center' }, checkOutText: { color: C.coral, fontSize: 15, fontWeight: '700' }, historyBox: { borderTopWidth: 1, borderTopColor: C.line, padding: 9, gap: 6, backgroundColor: '#FAF8F7' }, historyRow: { borderRadius: 9, padding: 8, backgroundColor: C.surface }, historyTitle: { color: C.ink, fontSize: 9, fontWeight: '800' }, historyText: { color: C.muted, fontSize: 8, marginTop: 3 },
  errorBox: { backgroundColor: palette.crimsonBg, borderColor: '#EDC5B9', borderWidth: 1, borderRadius: 13, padding: 11, marginBottom: 10 }, errorTitle: { color: C.coral, fontSize: 10, fontWeight: '900' }, errorText: { color: '#9F625D', fontSize: 9, lineHeight: 14, marginTop: 3 }, emptyCard: { padding: 24, borderRadius: 16, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface, alignItems: 'center' }, emptyTitle: { color: C.ink, fontSize: 13, fontWeight: '800' }, emptyText: { color: C.muted, fontSize: 10, marginTop: 5 }, moreButton: { minHeight: 45, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: C.plumTint, marginTop: 4 }, moreText: { color: C.plumDark, fontSize: 11, fontWeight: '800' }, modalScrim: { flex: 1, backgroundColor: '#00000070', justifyContent: 'center', padding: 20 }, modalCard: { borderRadius: 20, padding: 18, backgroundColor: C.surface }, modalTitle: { color: C.ink, fontSize: 18, fontWeight: '900' }, modalDescription: { color: C.muted, fontSize: 10, lineHeight: 15, marginTop: 5, marginBottom: 15 }, passChoice: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12 }, passChoiceDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.outline }, checkInPopupTitle: { marginBottom: 0 }, checkInPopupCopy: { color: palette.textMuted, fontSize: 13, lineHeight: 19, marginBottom: 4 }, passChoiceName: { color: palette.text, fontSize: 16, fontWeight: '700' }, passChoiceDuration: { color: palette.textMuted, fontSize: 13 }, durationOptions: { gap: 8 }, durationButton: { minHeight: 48, borderRadius: 12, backgroundColor: C.plum, alignItems: 'center', justifyContent: 'center' }, durationButtonText: { color: '#FFFFFF', fontSize: 12, fontWeight: '900' }, cancelButton: { minHeight: 44, borderRadius: 11, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 }, cancelText: { color: C.muted, fontSize: 11, fontWeight: '800' }, addSheet: { flex: 1, backgroundColor: C.canvas, padding: 20, paddingTop: 28 }, editModalRoot: { flex: 1, backgroundColor: C.canvas }, editModalScroll: { flex: 1 }, editFormContent: { flexGrow: 1, width: '100%', maxWidth: 600, alignSelf: 'center', paddingHorizontal: 20, paddingTop: 16, paddingBottom: 28, backgroundColor: C.canvas }, fieldLabel: { color: C.ink, fontSize: 10, fontWeight: '800', marginTop: 12, marginBottom: 5 }, formInput: { minHeight: 47, borderRadius: 11, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface, paddingHorizontal: 11, color: C.ink, fontSize: 12 }, multilineInput: { minHeight: 72, paddingTop: 10, textAlignVertical: 'top' }, formError: { color: C.coral, fontSize: 10, lineHeight: 15, marginTop: 10 }, formActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 18 }, saveButton: { minHeight: 44, minWidth: 120, borderRadius: 11, backgroundColor: C.plum, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 }, saveText: { color: '#FFFFFF', fontSize: 11, fontWeight: '900' }, modalLoading: { marginTop: 24, marginBottom: 24 }, planList: { flexGrow: 0, maxHeight: '68%' }, planOption: { minHeight: 58, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 11, borderRadius: 12, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, marginBottom: 7 }, planOptionText: { flex: 1, minWidth: 0 }, planOptionName: { color: C.ink, fontSize: 11, fontWeight: '900' }, planOptionMeta: { color: C.muted, fontSize: 9, marginTop: 4 }, planSelect: { color: C.plum, fontSize: 9, fontWeight: '900', marginLeft: 8 }, planCancel: { marginTop: 12 },
});

  return { C, styles };
}
