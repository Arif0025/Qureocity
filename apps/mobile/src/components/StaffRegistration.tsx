import React, { useCallback, useEffect, useState } from 'react';
import { Image, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { Directory, File, Paths } from 'expo-file-system';
import { printToFileAsync } from 'expo-print';
import * as Sharing from 'expo-sharing';
import { supabase } from '../lib/supabase';
import { useFonts } from 'expo-font';
import { dateInputProps, toDmy } from '../lib/dateInput';
import { agreementSections } from '../lib/staffAgreement';
import { useAppTheme } from '../theme/ThemeContext';
import StaffSignature from './StaffSignature';
import Icon from './Icon';
import { PopIn } from './Motion';
import { PDF_LOGO_DATA_URI } from '../lib/pdfLogo';

type Slot = 'photo' | 'identity' | 'address';
type Documents = Partial<Record<Slot, string>>;
export type Registration = {
  employee_id: string;
  status: 'draft' | 'submitted' | 'changes_requested' | 'approved';
  profile: Record<string, string>;
  documents: Documents;
  agreement_version: string;
  acknowledgments: string[];
  employee_signature: string;
  employer_signature: string;
  review_note: string | null;
  verified_documents: Slot[] | null;
  revision: number;
  submitted_at: string | null;
  reviewed_at: string | null;
};
const fields = [
  ['name', 'Full name'], ['position', 'Position'], ['joining_date', 'Joining date (DD-MM-YYYY)'],
  ['date_of_birth', 'Date of birth (DD-MM-YYYY)'], ['mobile', 'Mobile number'], ['address', 'Current address'],
  ['emergency_name', 'Emergency contact name'], ['emergency_relationship', 'Relationship'],
  ['emergency_numbers', 'Emergency phone number(s)'],
] as const;
const slots: { key: Slot; label: string }[] = [
  { key: 'photo', label: 'Employee photo' }, { key: 'identity', label: 'Identity proof' },
  { key: 'address', label: 'Address proof' },
];
const bucket = supabase.storage.from('staff-documents');
const statusLabels = {
  draft: 'Continue registration draft', submitted: 'Registration under review',
  changes_requested: 'Registration changes requested', approved: 'Registration approved',
};
const shortStatusLabels = {
  draft: 'Draft', submitted: 'Under review', changes_requested: 'Changes requested', approved: 'Approved',
};

/** What a custom trigger (such as the Settings row) needs to show the registration and open it. */
export type RegistrationTriggerInfo = {
  status: keyof typeof shortStatusLabels | null;
  statusLabel: string;
  attention: boolean;
  error: string;
  onPress: () => void;
};
const errorText = (cause: unknown) => (cause as { message?: string })?.message ?? 'Please try again.';
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!);
const signatureHtml = (path: string) => '<svg width="200" height="80" viewBox="0 0 300 120"><path fill="none" stroke="black" stroke-width="2" d="' + escapeHtml(path) + '"/></svg>';
function dateText(value: string | null) {
  return value ? new Date(value).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' }) : '';
}
async function exportRegistration(row: Registration): Promise<boolean> {
  const status = row.status === 'approved' ? 'Approved' : row.status === 'submitted' ? 'Submitted, awaiting approval' : 'Draft';
  const html = '<!doctype html><html><head><meta charset="UTF-8"><style>@page{size:A4;margin:16mm 18mm}body{font:13px Arial,sans-serif;color:#161616}'
    + 'h1{font-size:21px;margin:0}h2{font-size:15px;break-after:avoid;color:#5B2C83;border-bottom:1px solid #E4DCEC;padding-bottom:4px;margin-top:22px}p,li{line-height:1.45}li{margin:3px 0}'
    + '.letterhead{display:flex;align-items:center;gap:18px;border-bottom:3px solid #9A67B0;padding-bottom:12px;margin-bottom:8px}.letterhead img{height:64px}'
    + '.meta{color:#555;font-size:11px;margin-top:4px}.badge{display:inline-block;padding:3px 10px;border-radius:999px;font-size:11px;font-weight:bold;'
    + (row.status === 'approved' ? 'background:#DCFCE7;color:#166534' : 'background:#FEF3C7;color:#92400E') + '}'
    + '.signatures{display:flex;justify-content:space-between;break-inside:avoid}.footer{margin-top:28px;border-top:1px solid #ddd;padding-top:8px;font-size:10px;color:#777;text-align:center}</style></head><body>'
    + '<div class="letterhead"><img src="' + PDF_LOGO_DATA_URI + '" alt="QureoCity"/><div><h1>Q Team Member Agreement &amp; Code of Conduct</h1>'
    + '<div class="meta">QureoCity · Agreement version ' + escapeHtml(row.agreement_version) + ' · Record revision ' + row.revision + '</div>'
    + '<div style="margin-top:6px"><span class="badge">' + status + '</span></div></div></div>'
    + '<h2>1. Employee Details</h2>' + fields.map(([key, label]) => '<p><b>' + label + '</b> ' + escapeHtml((key === 'joining_date' || key === 'date_of_birth' ? toDmy(row.profile[key]) : row.profile[key]) ?? '') + '</p>').join('')
    + agreementSections.map(section => '<h2>' + section.id + '. ' + escapeHtml(section.title) + '</h2><ul>'
      + section.rules.map(rule => '<li>' + escapeHtml(rule) + '</li>').join('') + '</ul><p><b>'
      + (row.acknowledgments.includes(section.id) ? 'I agree' : 'Acknowledgment missing') + '</b></p>').join('')
    + '<div class="signatures"><div><b>Employee</b><br>' + escapeHtml(row.profile.name ?? '') + '<br>' + signatureHtml(row.employee_signature)
    + '<p>' + dateText(row.submitted_at) + '</p></div><div><b>For QureoCity</b><br>' + signatureHtml(row.employer_signature)
    + '<p>' + dateText(row.reviewed_at) + '</p></div></div><h2>Documents verified</h2><ul>'
    + slots.filter(slot => row.verified_documents?.includes(slot.key)).map(slot =>
      '<li>' + slot.label + (slot.key === 'identity' ? ' · ' + escapeHtml(row.profile.identity_type ?? '') : '') + '</li>'
    ).join('') + '</ul><div class="footer">QureoCity employee registration record · Generated ' + escapeHtml(toDmy(new Date().toISOString().slice(0, 10))) + ' from the QureoCity app</div></body></html>';
  // base64 comes straight from the printer, so the app never has to read the
  // printer's cache file (Android refused that read: "missing read permission").
  const { uri, base64 } = await printToFileAsync({ html, base64: true });
  const temporary = new File(uri);
  const fileName = 'QureoCity-agreement-' + (row.profile.name || 'employee').replace(/[^A-Za-z0-9]+/g, '-') + '-' + toDmy(new Date().toISOString().slice(0, 10)) + '.pdf';
  try {
    if (Platform.OS === 'android') {
      if (!base64) throw new Error('Could not create the PDF.');
      let directory: Directory;
      // The person picks any folder (Downloads, Documents, Drive…); cancelling is not an error.
      try { directory = await Directory.pickDirectoryAsync(); } catch { return false; }
      const target = directory.createFile(fileName, 'application/pdf');
      target.write(base64, { encoding: 'base64' });
      return true;
    } else {
      await Sharing.shareAsync(uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: 'Save employee agreement' });
      return true;
    }
  } finally {
    try { if (temporary.exists) temporary.delete(); } catch { /* the printer's cache cleans itself */ }
  }
}

type LocalPreview = { uri: string; pdf: boolean; name?: string };
const identityTypes = ['Aadhaar Card', 'PAN Card'] as const;

/** Opens a stored proof in the phone's viewer (PDFs and full-size images). */
async function openStoredFile(path: string) {
  const file = new File(Paths.cache, 'staff-proof-' + Date.now() + (path.endsWith('.pdf') ? '.pdf' : '.jpg'));
  try {
    const { data, error } = await bucket.createSignedUrl(path, 60);
    if (error) throw error;
    await File.downloadFileAsync(data.signedUrl, file);
    await file.preview();
  } finally {
    setTimeout(() => { try { if (file.exists) file.delete(); } catch { /* already removed */ } }, 300000);
  }
}

/** A selected document as its own card: image thumbnail, or a PDF tile with Open. */
function DocumentPreviewCard({ path, local, label, busy, onRemove, onError, children }: {
  path: string; local?: LocalPreview; label: string; busy: boolean;
  onRemove?: () => void; onError: (message: string) => void; children?: React.ReactNode;
}) {
  const styles = useRegistrationStyles();
  const pdf = local ? local.pdf : path.endsWith('.pdf');
  const [remoteUri, setRemoteUri] = useState('');
  useEffect(() => {
    if (local || pdf) return;
    let alive = true;
    void bucket.createSignedUrl(path, 600).then(({ data }) => { if (alive && data) setRemoteUri(data.signedUrl); });
    return () => { alive = false; };
  }, [path, local, pdf]);
  const imageUri = local && !local.pdf ? local.uri : remoteUri;
  const open = async () => {
    try {
      if (local) await new File(local.uri).preview();
      else await openStoredFile(path);
    } catch (cause) { onError(errorText(cause)); }
  };
  return <PopIn style={{ borderRadius: 16, borderWidth: 1, borderColor: styles.palette.outline, backgroundColor: styles.palette.surfaceLow, overflow: 'hidden' }}>
    <Pressable accessibilityRole="button" accessibilityLabel={`Open ${label}`} disabled={busy} onPress={() => void open()}>
      {pdf ? <View style={{ height: 120, alignItems: 'center', justifyContent: 'center', gap: 6 }}>
        <Icon name="document" size={30} color={styles.palette.primary} />
        <Text style={[styles.text, { fontSize: 13 }]} numberOfLines={1}>{local?.name ?? 'PDF document'}</Text>
      </View> : imageUri
        ? <Image accessibilityIgnoresInvertColors source={{ uri: imageUri }} resizeMode="cover" style={{ height: 180, width: '100%' }} />
        : <View style={{ height: 180, alignItems: 'center', justifyContent: 'center' }}><Text style={styles.muted}>Loading preview…</Text></View>}
    </Pressable>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12 }}>
      <Icon name="check" size={16} color={styles.palette.emerald} />
      <Text style={[styles.text, { flex: 1 }]} numberOfLines={1}>{label}</Text>
      <Pressable accessibilityRole="button" disabled={busy} hitSlop={6} onPress={() => void open()}>
        <Text style={[styles.button, { paddingVertical: 0 }]}>View</Text>
      </Pressable>
      {onRemove ? <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${label}`} disabled={busy} hitSlop={6} onPress={onRemove}>
        <Text style={[styles.button, { paddingVertical: 0, color: styles.palette.crimson }]}>Remove</Text>
      </Pressable> : null}
    </View>
    {children}
  </PopIn>;
}

function useRegistrationStyles() {
  const { palette } = useAppTheme();
  // Same fonts as the rest of the app: Lexend for headings, Instrument Sans for text.
  const [fontsLoaded] = useFonts({ LexendBold: require('../../assets/Lexend-Bold.ttf'), InstrumentMedium: require('../../assets/InstrumentSans-Medium.ttf') });
  const body = fontsLoaded ? { fontFamily: 'InstrumentMedium' } : {};
  return {
    palette,
    card: { backgroundColor: palette.surface, borderColor: palette.outline, borderWidth: 1, padding: 14, borderRadius: 16, gap: 10 },
    text: { color: palette.text, ...body },
    muted: { color: palette.textMuted, ...body },
    title: fontsLoaded ? { color: palette.text, fontSize: 17, fontFamily: 'LexendBold', fontWeight: 'normal' as const } : { color: palette.text, fontSize: 17, fontWeight: '800' as const },
    button: fontsLoaded ? { color: palette.primary, paddingVertical: 8, ...body } : { color: palette.primary, fontWeight: '700' as const, paddingVertical: 8 },
    input: { color: palette.text, backgroundColor: palette.surfaceLow, borderColor: palette.outline, borderWidth: 1, borderRadius: 10, padding: 10, ...body },
  };
}

export function EmployeeRegistrationCard({ employeeId, employeeName, fontsLoaded = false, onStatusChange, hideWhenDone = false, renderTrigger }: {
  employeeId: string; employeeName: string; fontsLoaded?: boolean; onStatusChange?: () => void;
  /** Only nudge while the registration still needs the employee (none yet, draft, changes requested). */
  hideWhenDone?: boolean;
  /** Draws a custom trigger instead of the card (Settings uses a row). */
  renderTrigger?: (info: RegistrationTriggerInfo) => React.ReactNode;
}) {
  const styles = useRegistrationStyles();
  const [row, setRow] = useState<Registration | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const [formRow, setFormRow] = useState<Registration | null>(null);
  const [ready, setReady] = useState(false);
  const load = useCallback(async () => {
    const result = await supabase.from('staff_registrations').select('*').eq('employee_id', employeeId).maybeSingle();
    if (result.error) { setError(result.error.message); return; }
    setRow(result.data as Registration | null);
    setError('');
    setReady(true);
  }, [employeeId]);
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 30000);
    return () => clearInterval(timer);
  }, [load]);
  useEffect(() => {
    if (!ready || open) return;
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    for (const slot of slots) {
      const folder = employeeId + '/' + slot.key;
      void bucket.list(folder, { limit: 100 }).then(async ({ data, error: listError }) => {
        if (listError || !data) return;
        const stale = data.filter(item => Date.parse(item.created_at ?? '') < cutoff)
          .map(item => folder + '/' + item.name)
          .filter(path => path !== row?.documents[slot.key]);
        // Storage policies also check the current record before deletion.
        if (stale.length) await bucket.remove(stale);
      });
    }
  }, [employeeId, open, ready, row?.documents.photo, row?.documents.identity, row?.documents.address]);
  if (!ready && !error) return null;
  const attention = !row || row.status === 'draft' || row.status === 'changes_requested';
  const title = !ready ? 'Retry loading registration' : row ? statusLabels[row.status] : 'Registration pending';
  const subtitle = error || row?.review_note || (attention ? 'Open your employee registration' : 'View your submission');
  const openForm = () => {
    if (!ready) { void load(); return; }
    setFormRow(row);
    setOpen(true);
  };
  const form = open ? <EmployeeRegistrationForm row={formRow} employeeId={employeeId} employeeName={employeeName} fontsLoaded={fontsLoaded}
    onClose={() => { setOpen(false); void load(); onStatusChange?.(); }} /> : null;
  if (renderTrigger) {
    return <>
      {renderTrigger({
        status: row?.status ?? null,
        statusLabel: !ready ? 'Couldn’t load · tap to retry' : row ? shortStatusLabels[row.status] : 'Not started',
        attention, error, onPress: openForm,
      })}
      {form}
    </>;
  }
  // Once submitted or approved it lives in Settings; keep the form mounted if it is open right now.
  if (hideWhenDone && ready && !attention && !open) return null;
  return <>
    <Pressable accessibilityRole="button" accessibilityLabel={title} onPress={openForm} style={({ pressed }) => [styles.card, { borderRadius: 18, flexDirection: 'row', alignItems: 'center', opacity: pressed ? 0.75 : 1 }]}>
      <View style={{
        width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center',
        backgroundColor: attention ? styles.palette.purpleBg : styles.palette.surfaceHigh,
      }}>
        <Icon name={row?.status === 'approved' ? 'check' : 'bell'} size={16}
          color={attention ? styles.palette.primary : styles.palette.textMuted} />
      </View>
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={[styles.text, { fontSize: 15, fontWeight: fontsLoaded ? 'normal' : '700' },
          fontsLoaded && { fontFamily: 'InstrumentMedium' }]}>{title}</Text>
        <Text style={[styles.muted, { fontSize: 13 }, fontsLoaded && { fontFamily: 'InstrumentMedium' }]}>{subtitle}</Text>
      </View>
      <Icon name="chevronRight" size={16} color={styles.palette.textMuted} />
    </Pressable>
    {form}
  </>;
}

function EmployeeRegistrationForm({ row, employeeId, employeeName, fontsLoaded, onClose }: {
  row: Registration | null; employeeId: string; employeeName: string; fontsLoaded: boolean; onClose: () => void;
}) {
  const styles = useRegistrationStyles();
  const [profile, setProfile] = useState(row?.profile ?? { name: employeeName });
  const [documents, setDocuments] = useState<Documents>(row?.documents ?? {});
  const [acknowledgments, setAcknowledgments] = useState(row?.acknowledgments ?? []);
  const [signature, setSignature] = useState(row?.status === 'changes_requested' ? '' : row?.employee_signature ?? '');
  const [localPreviews, setLocalPreviews] = useState<Partial<Record<Slot, LocalPreview>>>({});
  // Asking which proof this is (before the camera or file picker opens).
  const [askType, setAskType] = useState<{ camera: boolean } | null>(null);
  const [notice, setNotice] = useState('');
  const [step, setStep] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const editable = row?.status !== 'approved' && row?.status !== 'submitted';
  const update = (key: string, value: string) => {
    setProfile(current => ({ ...current, [key]: value }));
    setSignature('');
  };

  async function clean(paths: (string | undefined)[]) {
    const names = paths.filter((path): path is string => !!path);
    if (names.length) await bucket.remove(names);
  }
  async function pick(slot: Slot, camera: boolean): Promise<boolean> {
    setBusy(true);
    setError('');
    let temporary: File | undefined;
    try {
      let uri: string;
      let mime: string;
      let pickedName: string | undefined;
      if (camera || slot === 'photo') {
        if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) throw new Error('Allow camera access or choose a file.');
        const result = camera
          ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.8 })
          : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 });
        if (result.canceled) return false;
        uri = result.assets[0].uri;
        mime = 'image/jpeg';
      } else {
        const result = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'image/jpeg', 'image/png'], copyToCacheDirectory: true });
        if (result.canceled) return false;
        uri = result.assets[0].uri;
        pickedName = result.assets[0].name;
        mime = result.assets[0].mimeType ?? (result.assets[0].name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg');
      }
      let file = new File(uri);
      if (mime !== 'application/pdf') {
        const context = ImageManipulator.manipulate(uri);
        const original = await context.renderAsync();
        if (original.width > (slot === 'photo' ? 900 : 1700)) context.resize({ width: slot === 'photo' ? 900 : 1700 });
        const rendered = await context.renderAsync();
        const compressed = await rendered.saveAsync({ format: SaveFormat.JPEG, compress: slot === 'photo' ? 0.65 : 0.82 });
        temporary = file = new File(compressed.uri);
        mime = 'image/jpeg';
      }
      const limit = slot === 'photo' ? 500000 : 1500000;
      if (!file.size || file.size > limit) throw new Error(slot === 'photo' ? 'Choose a photo under 500 KB.' : 'Choose a readable file under 1.5 MB.');
      const path = employeeId + '/' + slot + '/' + Date.now() + '-' + Math.random().toString(36).slice(2) + (mime === 'application/pdf' ? '.pdf' : '.jpg');
      const uploaded = await bucket.upload(path, await file.arrayBuffer(), { contentType: mime, upsert: false });
      if (uploaded.error) throw uploaded.error;
      try {
        if (documents[slot] !== row?.documents[slot]) await clean([documents[slot]]);
      } finally {
        setDocuments(current => ({ ...current, [slot]: path }));
        setLocalPreviews(current => ({ ...current, [slot]: { uri: file.uri, pdf: mime === 'application/pdf', name: pickedName } }));
        setSignature('');
      }
      return true;
    } catch (cause) { setError(errorText(cause)); return false; }
    finally {
      // Kept for the session so the preview card can show it.
      if (temporary) setTimeout(() => { try { temporary?.delete(); } catch { /* already removed */ } }, 30 * 60000);
      setBusy(false);
    }
  }
  async function save(submit: boolean) {
    setBusy(true);
    setError('');
    try {
      const result = await supabase.rpc('employee_save_registration', {
        p_profile: profile, p_documents: documents, p_acknowledgments: acknowledgments,
        p_signature: signature, p_submit: submit, p_revision: row?.revision ?? 0,
      });
      if (result.error) throw result.error;
      const saved = result.data as Registration;
      const retained = new Set(Object.values(saved.documents));
      await clean([...Object.values(row?.documents ?? {}), ...Object.values(documents)].filter(path => !retained.has(path)));
      onClose();
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }
  async function close() {
    if (busy) return;
    setBusy(true);
    try { await clean(Object.values(documents).filter(path => !Object.values(row?.documents ?? {}).includes(path))); }
    finally { onClose(); }
  }
  async function removeDocument(slot: Slot) {
    const path = documents[slot];
    if (path && path !== row?.documents[slot]) await clean([path]);
    setDocuments(current => ({ ...current, [slot]: undefined }));
    setLocalPreviews(current => ({ ...current, [slot]: undefined }));
    if (slot === 'identity') setProfile(current => ({ ...current, address_matches: '' }));
    setSignature('');
  }
  function chooseIdentityType(type: string) {
    // PAN cards never show an address, so an address proof is always needed.
    setProfile(current => ({ ...current, identity_type: type,
      address_matches: type === 'PAN Card' ? 'no' : current.identity_type === type ? current.address_matches : '' }));
    setSignature('');
  }
  const choicePill = (label: string, selected: boolean, onPress: () => void, role: 'radio' | 'button' = 'button') =>
    <Pressable key={label} accessibilityRole={role} accessibilityState={role === 'radio' ? { checked: selected } : undefined} disabled={busy} onPress={onPress}
      style={({ pressed }) => ({ borderRadius: 999, paddingHorizontal: 14, paddingVertical: 9, opacity: pressed || busy ? 0.7 : 1,
        backgroundColor: selected ? styles.palette.primary : styles.palette.surfaceHigh })}>
      <Text style={[styles.text, { fontSize: 14, color: selected ? styles.palette.onPrimary : styles.palette.text }]}>{selected ? '✓ ' : ''}{label}</Text>
    </Pressable>;
  const pickButtons = (replaceLabel: string | null, onPick: (camera: boolean) => void) =>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {replaceLabel ? <Text style={[styles.muted, { width: '100%' }]}>{replaceLabel}</Text> : null}
      {choicePill('Take photo', false, () => onPick(true))}
      {choicePill('Choose from device', false, () => onPick(false))}
    </View>;
  const sections = ['Personal details', 'Documents', 'Agreement', 'Review and sign'];
  const visibleSlots = slots.filter(slot => slot.key !== 'address' || profile.address_matches === 'no');
  // On the signing step the pad sits in a fixed area below the scrolling summary, so drawing never scrolls the page.
  const signingStep = editable && step === 3;
  const messages = <>
    {notice ? <Text accessibilityLiveRegion="polite" style={[styles.text, { color: styles.palette.emerald }]}>{notice}</Text> : null}
    {error ? <Text accessibilityRole="alert" style={{ color: styles.palette.crimson }}>{error}</Text> : null}
  </>;
  const actions = editable ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 15 }}>
    {step > 0 ? <Pressable accessibilityRole="button" disabled={busy} onPress={() => setStep(step - 1)}><Text style={styles.button}>Back</Text></Pressable> : null}
    <Pressable accessibilityRole="button" disabled={busy} onPress={() => void save(false)}><Text style={styles.button}>Save draft</Text></Pressable>
    <Pressable accessibilityRole="button" disabled={busy} onPress={() => {
        if (step === 1 && documents.identity && !profile.address_matches) { setError('Please answer whether your identity proof shows your current address.'); return; }
        setError('');
        if (step === 3) void save(true); else setStep(step + 1);
      }}
      style={({ pressed }) => ({ backgroundColor: styles.palette.primary, borderRadius: 22, paddingHorizontal: 18, opacity: pressed || busy ? 0.75 : 1 })}>
      <Text style={{ ...styles.button, color: styles.palette.onPrimary }}>{busy ? 'Working…' : step === 3 ? 'Submit for review' : 'Next'}</Text>
    </Pressable>
  </View> : null;
  return <Modal visible animationType="slide" onRequestClose={() => void close()}>
    <SafeAreaView style={{ flex: 1, backgroundColor: styles.palette.bg }}>
      <ScrollView keyboardShouldPersistTaps="handled" style={{ flex: 1 }} contentContainerStyle={{ padding: 18, gap: 14 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Close registration" disabled={busy} hitSlop={8} onPress={() => void close()}>
            <Icon name="chevronLeft" size={24} color={styles.palette.text} />
          </Pressable>
          <Text accessibilityRole="header" style={[styles.title, { fontSize: 20 },
            fontsLoaded && { fontFamily: 'LexendBold', fontWeight: 'normal' }]}>Employee registration</Text>
        </View>
        <View style={{ ...styles.card, backgroundColor: styles.palette.surfaceLow }}>
          {editable ? <Text style={styles.muted}>Step {step + 1} of {sections.length}</Text> : null}
          <Text accessibilityRole="header" style={[styles.title, fontsLoaded && { fontFamily: 'InstrumentMedium', fontWeight: 'normal' }]}>
            {editable ? sections[step] : statusLabels[row!.status]}
          </Text>
        </View>
        {row?.review_note ? <Text style={styles.text}>{row.review_note}</Text> : null}
        {editable && step === 0 ? fields.map(([key, label]) => <View key={key} style={{ gap: 5 }}>
          <Text style={styles.text}>{label}</Text>
          {key === 'joining_date' || key === 'date_of_birth'
            ? <TextInput accessibilityLabel={label} style={styles.input} placeholderTextColor={styles.palette.textMuted} {...dateInputProps(profile[key], value => update(key, value))} />
            : <TextInput accessibilityLabel={label} style={styles.input} value={profile[key] ?? ''} onChangeText={value => update(key, value)} />}
        </View>) : null}
        {editable && step === 1 ? <>
          {/* Employee photo */}
          <View style={styles.card}>
            <Text style={styles.title}>Employee photo</Text>
            {documents.photo ? <DocumentPreviewCard path={documents.photo} local={localPreviews.photo} label="Employee photo" busy={busy}
              onError={setError} onRemove={() => void removeDocument('photo')} /> : null}
            {pickButtons(documents.photo ? 'Replace photo' : null, camera => void pick('photo', camera))}
          </View>

          {/* Identity proof: ask the type first, then the address question */}
          <View style={styles.card}>
            <Text style={styles.title}>Identity proof</Text>
            <Text style={styles.muted}>Aadhaar Card or PAN Card. You'll be asked which one before the camera or files open.</Text>
            {documents.identity ? <DocumentPreviewCard path={documents.identity} local={localPreviews.identity}
              label={profile.identity_type || 'Identity proof'} busy={busy} onError={setError} onRemove={() => void removeDocument('identity')}>
              <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 12, paddingBottom: 12 }}>
                {identityTypes.map(type => choicePill(type, profile.identity_type === type, () => chooseIdentityType(type), 'radio'))}
              </View>
            </DocumentPreviewCard> : null}
            {askType ? <PopIn style={{ gap: 10, padding: 12, borderRadius: 14, backgroundColor: styles.palette.purpleBg }}>
              <Text style={styles.title}>Which document is this?</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {identityTypes.map(type => choicePill(type, false, () => {
                  const camera = askType.camera;
                  setAskType(null);
                  chooseIdentityType(type);
                  void pick('identity', camera);
                }))}
                {choicePill('Cancel', false, () => setAskType(null))}
              </View>
            </PopIn> : pickButtons(documents.identity ? 'Replace identity proof' : null, camera => setAskType({ camera }))}
          </View>

          {/* Address question: highlighted until answered */}
          {documents.identity && profile.identity_type ? <PopIn style={{
            gap: 10, padding: 14, borderRadius: 16, borderWidth: 2,
            borderColor: profile.address_matches ? styles.palette.outline : styles.palette.accentYellow,
            backgroundColor: profile.address_matches ? styles.palette.surface : styles.palette.amberBg,
          }}>
            {!profile.address_matches ? <Text style={[styles.text, { fontSize: 12, letterSpacing: 0.6 }]}>ANSWER THIS TO CONTINUE</Text> : null}
            <Text style={styles.title}>Does your {profile.identity_type} show your current address?</Text>
            <View style={{ padding: 10, borderRadius: 10, backgroundColor: styles.palette.surfaceLow }}>
              <Text style={[styles.muted, { fontSize: 12 }]}>Current address you entered</Text>
              <Text style={styles.text}>{profile.address?.trim() || 'Not filled in yet: go back to Personal details.'}</Text>
            </View>
            {profile.identity_type === 'PAN Card'
              ? <Text style={styles.text}>PAN cards don't show an address, so please add an address proof below.</Text>
              : <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {choicePill('Yes, it matches', profile.address_matches === 'yes', () => update('address_matches', 'yes'), 'radio')}
                {choicePill('No / different address', profile.address_matches === 'no', () => update('address_matches', 'no'), 'radio')}
              </View>}
          </PopIn> : null}

          {/* Address proof, only when the identity proof doesn't show the current address */}
          {profile.address_matches === 'no' ? <PopIn style={styles.card}>
            <Text style={styles.title}>Address proof</Text>
            <Text style={styles.muted}>A document showing your current address, for example a utility bill or rental agreement.</Text>
            {documents.address ? <DocumentPreviewCard path={documents.address} local={localPreviews.address} label="Address proof" busy={busy}
              onError={setError} onRemove={() => void removeDocument('address')} /> : null}
            {pickButtons(documents.address ? 'Replace address proof' : null, camera => void pick('address', camera))}
          </PopIn> : null}
        </> : null}
        {editable && step === 2 ? agreementSections.map(section => <View key={section.id} style={styles.card}>
          <Text style={styles.title}>{section.id}. {section.title}</Text>
          {section.rules.map(rule => <Text key={rule} style={styles.text}>• {rule}</Text>)}
          <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: acknowledgments.includes(section.id) }} onPress={() => {
            setAcknowledgments(current => current.includes(section.id) ? current.filter(id => id !== section.id) : [...current, section.id]);
            setSignature('');
          }}><Text style={styles.button}>{acknowledgments.includes(section.id) ? '☑' : '☐'} I agree</Text></Pressable>
        </View>) : null}
        {(!editable || step === 3) ? <>
          {fields.map(([key, label]) => <Text key={key} style={styles.text}>{label} · {(key === 'joining_date' || key === 'date_of_birth' ? toDmy(profile[key]) : profile[key]) || 'Missing'}</Text>)}
          <Text style={styles.text}>{visibleSlots.filter(slot => documents[slot.key]).length} documents · {acknowledgments.length} agreements recorded</Text>
          {!editable ? visibleSlots.filter(slot => documents[slot.key]).map(slot => <DocumentPreviewCard key={slot.key} path={documents[slot.key]!}
            label={slot.key === 'identity' && profile.identity_type ? profile.identity_type : slot.label} busy={busy} onError={setError} />) : null}
          {!editable ? <>
            <Text style={styles.title}>Employee signature</Text>
            <StaffSignature value={signature} />
          </> : null}
        </> : null}
        {!editable && row ? <Pressable accessibilityRole="button" disabled={busy} onPress={async () => {
          setBusy(true); setError(''); setNotice('');
          try { if (await exportRegistration(row)) setNotice(Platform.OS === 'android' ? 'PDF saved in the folder you picked.' : 'PDF ready.'); }
          catch (cause) { setError('Could not save the PDF: ' + errorText(cause)); }
          finally { setBusy(false); }
        }} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 999, paddingVertical: 12,
          backgroundColor: styles.palette.primary, opacity: pressed || busy ? 0.75 : 1 })}>
          <Icon name="document" size={16} color={styles.palette.onPrimary} />
          <Text style={[styles.text, { color: styles.palette.onPrimary }]}>{busy ? 'Preparing…' : 'Download my copy (PDF)'}</Text>
        </Pressable> : null}
        {signingStep ? null : <>{messages}{actions}</>}
      </ScrollView>
      {signingStep ? <View style={{ paddingHorizontal: 18, paddingTop: 12, paddingBottom: 14, gap: 10, borderTopWidth: 1, borderTopColor: styles.palette.outline }}>
        <Text style={styles.title}>Employee signature</Text>
        <StaffSignature value={signature} onChange={setSignature} />
        {messages}
        {actions}
      </View> : null}
    </SafeAreaView>
  </Modal>;
}

export function AdminStaffRegistrations({ refresh, employeeId }: { refresh: number; employeeId?: string }) {
  const styles = useRegistrationStyles();
  const [rows, setRows] = useState<Registration[]>([]);
  const [selected, setSelected] = useState<Registration | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    let request = supabase.from('staff_registrations').select('*').order('submitted_at', { ascending: true });
    request = employeeId ? request.eq('employee_id', employeeId).neq('status', 'draft') : request.eq('status', 'submitted');
    const result = await request;
    if (result.error) { setError(result.error.message); return; }
    setError('');
    setRows((result.data ?? []) as Registration[]);
  }, [employeeId]);
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 30000);
    return () => clearInterval(timer);
  }, [load, refresh]);
  if (rows.length === 0 && !error) return null;
  return <View style={styles.card}>
    <Text style={styles.title}>{employeeId ? 'Employee registration' : 'Employee registrations to review'}</Text>
    {rows.map(row => <Pressable key={row.employee_id} accessibilityRole="button" onPress={() => setSelected(row)}>
      <Text style={styles.button}>{row.profile.name || 'Employee'} · {statusLabels[row.status]}</Text>
    </Pressable>)}
    {error ? <Text style={styles.muted}>{error}</Text> : null}
    {selected ? <RegistrationReview row={selected} onClose={() => { setSelected(null); void load(); }} /> : null}
  </View>;
}

export function RegistrationReview({ row, onClose }: { row: Registration; onClose: () => void }) {
  const styles = useRegistrationStyles();
  const [verified, setVerified] = useState<Slot[]>(row.verified_documents ?? []);
  const [signature, setSignature] = useState(row.employer_signature);
  const [note, setNote] = useState(row.review_note ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [page, setPage] = useState(0);
  // The correction note is typed in its own sheet that rises above the keyboard, so the signing page never scrolls.
  const [noteOpen, setNoteOpen] = useState(false);
  const reviewable = row.status === 'submitted';
  const pages = ['Personal details', 'Documents', 'Agreement', reviewable ? 'Sign and decide' : 'Signatures'];
  const uploaded = slots.filter(slot => row.documents[slot.key]);
  const allVerified = uploaded.every(slot => verified.includes(slot.key));
  const agreedCount = agreementSections.filter(section => row.acknowledgments.includes(section.id)).length;

  async function review(approve: boolean) {
    if (!approve && !note.trim()) { setError('Write what needs correcting so the employee knows what to change.'); return; }
    if (approve && !allVerified) { setError('Mark every document as verified on the Documents page first.'); return; }
    if (approve && !signature) { setError('Sign as the employer before approving.'); return; }
    setBusy(true);
    setError('');
    try {
      const result = await supabase.rpc('admin_review_staff_registration', {
        p_employee_id: row.employee_id, p_revision: row.revision, p_approve: approve,
        p_note: note, p_verified: verified, p_signature: signature,
      });
      if (result.error) throw result.error;
      onClose();
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }
  async function download() {
    setBusy(true);
    setError('');
    setNotice('');
    try { if (await exportRegistration(row)) setNotice(Platform.OS === 'android' ? 'PDF saved in the folder you picked.' : 'PDF ready.'); }
    catch (cause) { setError('Could not save the PDF: ' + errorText(cause)); }
    finally { setBusy(false); }
  }
  const detailRow = (label: string, value: string | undefined) => <View key={label} style={{ paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: styles.palette.outline, gap: 2 }}>
    <Text style={[styles.muted, { fontSize: 12 }]}>{label}</Text>
    <Text style={styles.text}>{value?.trim() ? value : 'Missing'}</Text>
  </View>;
  const pill = (label: string, onPress: () => void, tone: 'primary' | 'plain' | 'danger' = 'plain', disabled = false) =>
    <Pressable key={label} accessibilityRole="button" disabled={busy || disabled} onPress={onPress}
      style={({ pressed }) => ({ borderRadius: 999, paddingHorizontal: 18, paddingVertical: 11, alignItems: 'center', flexGrow: 1,
        opacity: pressed || busy || disabled ? 0.6 : 1,
        backgroundColor: tone === 'primary' ? styles.palette.primary : tone === 'danger' ? styles.palette.crimsonBg : styles.palette.surfaceHigh })}>
      <Text style={[styles.text, { color: tone === 'primary' ? styles.palette.onPrimary : tone === 'danger' ? styles.palette.crimson : styles.palette.text }]}>{label}</Text>
    </Pressable>;

  const lastPage = page === pages.length - 1;
  return <Modal visible animationType="slide" onRequestClose={() => { if (busy) return; if (page > 0) setPage(page - 1); else onClose(); }}>
    <SafeAreaView style={{ flex: 1, backgroundColor: styles.palette.bg }}>
      {/* Header */}
      <View style={{ paddingHorizontal: 18, paddingTop: 12, gap: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Close" disabled={busy} hitSlop={8} onPress={onClose}>
            <Icon name="close" size={22} color={styles.palette.text} />
          </Pressable>
          <View style={{ flex: 1 }}>
            <Text style={styles.title} numberOfLines={1}>{row.profile.name || 'Employee'}</Text>
            <Text style={[styles.muted, { fontSize: 12 }]}>{statusLabels[row.status]}</Text>
          </View>
          {row.status === 'approved' || row.status === 'submitted'
            ? <Pressable accessibilityRole="button" accessibilityLabel="Download PDF" disabled={busy} hitSlop={6} onPress={() => void download()}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7, backgroundColor: styles.palette.surfaceHigh }}>
              <Icon name="document" size={14} color={styles.palette.text} />
              <Text style={[styles.text, { fontSize: 13 }]}>PDF</Text>
            </Pressable> : null}
        </View>
        <View style={{ flexDirection: 'row', gap: 6 }}>
          {pages.map((label, index) => <Pressable key={label} accessibilityRole="tab" accessibilityLabel={label} accessibilityState={{ selected: index === page }}
            disabled={busy} onPress={() => { setError(''); setPage(index); }} style={{ flex: 1, paddingVertical: 6 }}>
            <View style={{ height: 4, borderRadius: 2, backgroundColor: index <= page ? styles.palette.primary : styles.palette.outline }} />
          </Pressable>)}
        </View>
        <Text accessibilityRole="header" style={[styles.title, { fontSize: 20 }]}>{pages[page]}</Text>
      </View>

      {/* Page body: the signature page doesn't scroll, so drawing never moves the page */}
      {lastPage ? <View style={{ flex: 1, paddingHorizontal: 18, paddingTop: 10, gap: 10 }}>
        <Text style={[styles.muted, { fontSize: 13 }]}>Employee signature · {dateText(row.submitted_at)}</Text>
        <StaffSignature value={row.employee_signature} />
        {reviewable || row.status === 'approved' ? <>
          <Text style={[styles.muted, { fontSize: 13 }]}>Employer signature{row.reviewed_at ? ' · ' + dateText(row.reviewed_at) : ''}</Text>
          <StaffSignature value={signature} onChange={reviewable ? setSignature : undefined} />
        </> : null}
        {reviewable ? <>
          {!allVerified ? <Pressable accessibilityRole="button" onPress={() => setPage(1)} style={{ padding: 10, borderRadius: 12, backgroundColor: styles.palette.amberBg }}>
            <Text style={[styles.text, { fontSize: 13 }]}>{uploaded.length - uploaded.filter(slot => verified.includes(slot.key)).length} document(s) not verified yet. Tap to open Documents.</Text>
          </Pressable> : null}
        </> : null}
      </View> : <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 18, paddingTop: 6, paddingBottom: 24, gap: 12 }}>
        {page === 0 ? <View>
          {fields.map(([key, label]) => detailRow(label.replace(' (DD-MM-YYYY)', ''), key === 'joining_date' || key === 'date_of_birth' ? toDmy(row.profile[key]) : row.profile[key]))}
        </View> : null}
        {page === 1 ? <>
          <View style={{ padding: 12, borderRadius: 12, borderWidth: 2,
            borderColor: row.profile.address_matches === 'yes' ? styles.palette.emerald : styles.palette.accentYellow,
            backgroundColor: row.profile.address_matches === 'yes' ? styles.palette.emeraldBg : styles.palette.amberBg }}>
            <Text style={styles.text}>{row.profile.address_matches === 'yes'
              ? `${row.profile.identity_type || 'Identity proof'} shows the current address`
              : `${row.profile.identity_type || 'Identity proof'} does NOT show the current address: check the separate address proof`}</Text>
            <Text style={[styles.muted, { marginTop: 4 }]}>Current address · {row.profile.address || 'Missing'}</Text>
          </View>
          {uploaded.map(slot => <DocumentPreviewCard key={slot.key} path={row.documents[slot.key]!} busy={busy} onError={setError}
            label={slot.key === 'identity' && row.profile.identity_type ? row.profile.identity_type : slot.label}>
            <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: verified.includes(slot.key), disabled: !reviewable }} disabled={!reviewable}
              onPress={() => setVerified(current => current.includes(slot.key) ? current.filter(key => key !== slot.key) : [...current, slot.key])}
              style={{ margin: 12, marginTop: 0, padding: 10, borderRadius: 12, alignItems: 'center',
                backgroundColor: verified.includes(slot.key) ? styles.palette.emeraldBg : styles.palette.surfaceHigh }}>
              <Text style={[styles.text, { color: verified.includes(slot.key) ? styles.palette.emerald : styles.palette.text }]}>
                {verified.includes(slot.key) ? '✓ Verified' : reviewable ? 'Mark as verified' : 'Not verified'}
              </Text>
            </Pressable>
          </DocumentPreviewCard>)}
          {!uploaded.length ? <Text style={styles.muted}>No documents uploaded.</Text> : null}
        </> : null}
        {page === 2 ? <>
          <Text style={styles.muted}>Version {row.agreement_version} · {agreedCount} of {agreementSections.length} sections agreed</Text>
          {agreementSections.map(section => <View key={section.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: styles.palette.outline }}>
            <Icon name={row.acknowledgments.includes(section.id) ? 'check' : 'close'} size={16}
              color={row.acknowledgments.includes(section.id) ? styles.palette.emerald : styles.palette.crimson} />
            <Text style={[styles.text, { flex: 1 }]}>{section.id}. {section.title}</Text>
          </View>)}
        </> : null}
      </ScrollView>}

      {/* Footer */}
      <View style={{ paddingHorizontal: 18, paddingVertical: 12, gap: 8, borderTopWidth: 1, borderTopColor: styles.palette.outline }}>
        {error ? <Text accessibilityRole="alert" style={[styles.text, { color: styles.palette.crimson }]}>{error}</Text> : null}
        {notice ? <Text accessibilityLiveRegion="polite" style={[styles.text, { color: styles.palette.emerald }]}>{notice}</Text> : null}
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {page > 0 ? pill('Back', () => { setError(''); setPage(page - 1); }) : null}
          {!lastPage ? pill('Next', () => { setError(''); setPage(page + 1); }, 'primary')
            : reviewable ? <>
              {pill('Correction needed', () => { setError(''); setNoteOpen(true); }, 'danger')}
              {pill(busy ? 'Saving…' : 'Approve', () => void review(true), 'primary')}
            </> : pill('Done', onClose, 'primary')}
        </View>
      </View>
    </SafeAreaView>
    <Modal visible={noteOpen} transparent animationType="fade" onRequestClose={() => { if (!busy) setNoteOpen(false); }}>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <Pressable accessible={false} disabled={busy} onPress={() => setNoteOpen(false)}
          style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.45)' }}>
          <Pressable accessible={false} onPress={() => undefined}
            style={{ backgroundColor: styles.palette.bg, borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 18, paddingBottom: 22, gap: 12 }}>
            <Text accessibilityRole="header" style={styles.title}>What needs correcting?</Text>
            <Text style={[styles.muted, { fontSize: 13 }]}>The employee sees this note and can edit their registration.</Text>
            <TextInput accessibilityLabel="Correction note" autoFocus multiline maxLength={2000} value={note} onChangeText={setNote}
              placeholder="For example: the Aadhaar photo is blurry, please upload it again" placeholderTextColor={styles.palette.textMuted}
              style={[styles.input, { minHeight: 90, maxHeight: 160, textAlignVertical: 'top' }]} />
            {error ? <Text accessibilityRole="alert" style={[styles.text, { color: styles.palette.crimson }]}>{error}</Text> : null}
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {pill('Cancel', () => { setError(''); setNoteOpen(false); })}
              {pill(busy ? 'Sending…' : 'Send back for correction', () => void review(false), 'danger', !note.trim())}
            </View>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  </Modal>;
}

// Opened from a staff member's More menu: shows their latest registration, or says none was submitted.
export function StaffRegistrationDetails({ employeeId, employeeName, onClose }: { employeeId: string; employeeName: string; onClose: () => void }) {
  const styles = useRegistrationStyles();
  const [row, setRow] = useState<Registration | null | undefined>(undefined);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void supabase.from('staff_registrations').select('*').eq('employee_id', employeeId).neq('status', 'draft').maybeSingle().then(result => {
      if (!active) return;
      if (result.error) setError(result.error.message);
      setRow((result.data as Registration | null) ?? null);
    });
    return () => { active = false; };
  }, [employeeId]);
  if (row) return <RegistrationReview row={row} onClose={onClose} />;
  return <Modal visible transparent animationType="fade" onRequestClose={onClose}>
    <Pressable accessibilityLabel="Close" onPress={onClose} style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', padding: 24 }}>
      <View style={[styles.card, { backgroundColor: styles.palette.bg }]}>
        <Text style={styles.title}>Registration details</Text>
        <Text style={styles.text}>{row === undefined && !error ? 'Loading…' : error || `${employeeName} hasn't submitted a registration yet.`}</Text>
        <Pressable accessibilityRole="button" onPress={onClose}><Text style={styles.button}>Close</Text></Pressable>
      </View>
    </Pressable>
  </Modal>;
}
