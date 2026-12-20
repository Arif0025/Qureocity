import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { supabase } from '../lib/supabase';
import { useFonts } from 'expo-font';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAppTheme, type StitchPalette } from '../theme/ThemeContext';
import Icon from './Icon';
import ThemedSwitch from './ThemedSwitch';
import { FadeSwap, PopIn } from './Motion';
import { MESSAGE_TEMPLATE_EVENTS, messageTemplateVariablesFor, birthdayTextFromDob, missingTemplateValues, renderMessageTemplate, unsupportedTemplateTokens, type MessageTemplateEvent, type MessageTemplateValues, type SavedMessageTemplate } from '../lib/messageTemplates';

type Props = { open: boolean; onClose: () => void; title: string; phone: string; event: MessageTemplateEvent; values: MessageTemplateValues; initialMessage: string; canManageTemplates?: boolean };
const normalizedPhone = (phone: string) => { const digits = phone.replace(/\D/g, ''); return digits.length === 10 ? `91${digits}` : digits; };

export default function NativeMessageComposer({ open, onClose, title, phone, event, values, initialMessage, canManageTemplates = false }: Props) {
  const { palette } = useAppTheme();
  const [fontsLoaded] = useFonts({ LexendBold: require('../../assets/Lexend-Bold.ttf'), InstrumentMedium: require('../../assets/InstrumentSans-Medium.ttf') });
  const styles = useMemo(() => makeStyles(palette, fontsLoaded), [palette, fontsLoaded]);
  const [templates, setTemplates] = useState<SavedMessageTemplate[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [message, setMessage] = useState(initialMessage);
  const [formatName, setFormatName] = useState('');
  const [newFormat, setNewFormat] = useState(false);
  const [makeDefault, setMakeDefault] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [lookedUpDob, setLookedUpDob] = useState<string | undefined>();
  const [dobLoading, setDobLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setMessage(initialMessage); setError(''); setNotice(''); setSelectedId(''); setFormatName(''); setNewFormat(false); setLookedUpDob(undefined);
    setLoading(true);
    void supabase.from('message_templates').select('id,event_key,name,body,is_default,updated_at').eq('is_active', true).order('is_default', { ascending: false }).order('name', { ascending: true })
      .then(({ data, error: queryError }) => {
        if (!active) return;
        if (queryError) { setError(queryError.message); return; }
        const rows = (data as SavedMessageTemplate[] | null) ?? [];
        setTemplates(rows);
        const chosen = rows.find(row => row.event_key === event && row.is_default) ?? rows.find(row => row.event_key === event) ?? rows[0];
        if (chosen) { setSelectedId(chosen.id); setFormatName(chosen.name); setMessage(chosen.body); }
      }).then(() => { if (active) setLoading(false); }, queryError => { if (active) { setError(String(queryError)); setLoading(false); } });
    return () => { active = false; };
  }, [event, initialMessage, open]);

  useEffect(() => {
    const childName = String(values.child_name ?? '').trim();
    const needsDob = /{{\s*(?:date_of_birth|birthday_date)\s*}}/i.test(message);
    if (!open || !needsDob || values.date_of_birth || lookedUpDob || !phone || !childName) return;
    let active = true;
    setDobLoading(true);
    void supabase.rpc('staff_child_dob_for_contact', { p_phone: phone, p_child_name: childName }).then(({ data, error: lookupError }) => {
      if (!active) return;
      if (typeof data === 'string') setLookedUpDob(data);
      else if (lookupError) setError(lookupError.message);
    }, lookupError => { if (active) setError(String(lookupError)); }).then(() => { if (active) setDobLoading(false); });
    return () => { active = false; };
  }, [message, open, phone, values.child_name, values.date_of_birth, lookedUpDob]);

  const resolvedValues = useMemo(() => ({ ...values, date_of_birth: values.date_of_birth || lookedUpDob, birthday_date: values.birthday_date || birthdayTextFromDob(values.date_of_birth || lookedUpDob), business_name: values.business_name || 'QureoCity' }), [values, lookedUpDob]);
  const preview = renderMessageTemplate(message, resolvedValues);
  const missing = missingTemplateValues(message, resolvedValues);
  const selectedTemplate = templates.find(row => row.id === selectedId);
  const activeEvent = selectedTemplate?.event_key ?? event;
  const unsupported = unsupportedTemplateTokens(activeEvent, message);
  const recipient = normalizedPhone(phone);
  const cannotSend = loading || dobLoading || !recipient || recipient.length < 11 || recipient.length > 15 || !preview || missing.length > 0 || unsupported.length > 0;

  const openChannel = async (channel: 'whatsapp' | 'sms') => {
    const url = channel === 'whatsapp' ? `https://wa.me/${recipient}?text=${encodeURIComponent(preview)}` : Platform.OS === 'ios' ? `sms:${recipient}&body=${encodeURIComponent(preview)}` : `sms:${recipient}?body=${encodeURIComponent(preview)}`;
    try { await Linking.openURL(url); onClose(); }
    catch { setError(`Could not open ${channel === 'whatsapp' ? 'WhatsApp' : 'the messaging app'} on this device.`); }
  };

  const choose = (row: SavedMessageTemplate) => { setSelectedId(row.id); setFormatName(row.name); setMessage(row.body); setNewFormat(false); setNotice(''); setError(''); };
  const saveFormat = async () => {
    if (!formatName.trim() || !message.trim()) { setError('Enter a format name and message first.'); return; }
    if (unsupported.length) { setError(`Unsupported fields: ${unsupported.map(key => `{{${key}}}`).join(', ')}`); return; }
    setSaving(true); setError(''); setNotice('');
    const { data, error: saveError } = await supabase.rpc('admin_save_message_template', { p_id: newFormat ? null : selectedId || null, p_event_key: activeEvent, p_name: formatName.trim(), p_body: message.trim(), p_make_default: makeDefault || Boolean(selectedTemplate?.is_default) });
    setSaving(false);
    if (saveError) { setError(saveError.message); return; }
    const saved = data as SavedMessageTemplate | null;
    if (saved) { setTemplates(current => [...current.filter(row => row.id !== saved.id && row.name !== saved.name), saved].sort((a, b) => Number(b.is_default) - Number(a.is_default) || a.name.localeCompare(b.name))); setSelectedId(saved.id); setFormatName(saved.name); setNewFormat(false); }
    setNotice(makeDefault ? 'Saved as the default format.' : 'Format saved.');
  };

  const eventLabel = MESSAGE_TEMPLATE_EVENTS.find(item => item.key === event)?.label;
  const displayPhone = recipient.length === 12 && recipient.startsWith('91') ? `+91 ${recipient.slice(2, 7)} ${recipient.slice(7)}` : recipient ? `+${recipient}` : 'No phone number';
  return <Modal visible={open} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
    <SafeAreaView edges={['top', 'bottom']} style={styles.root}>
      {/* Header: who the message goes to */}
      <View style={styles.header}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close" hitSlop={8} onPress={onClose} style={styles.close}>
          <Icon name="close" size={20} color={palette.text} />
        </Pressable>
        <View style={styles.headerCopy}>
          {eventLabel ? <Text style={styles.eyebrow}>{eventLabel}</Text> : null}
          <Text accessibilityRole="header" style={styles.title} numberOfLines={1}>{title}</Text>
          <View style={styles.phoneRow}><Icon name="phone" size={12} color={palette.textMuted} /><Text style={styles.subtitle}>{displayPhone}</Text></View>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        {error ? <PopIn><Text accessibilityRole="alert" style={styles.error}>{error}</Text></PopIn> : null}
        {loading ? <ActivityIndicator color={palette.primary} style={{ marginVertical: 18 }} /> : null}

        {templates.length ? <View style={{ gap: 8 }}>
          <Text style={styles.label}>Format</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.templateRow}>
            {templates.map(row => {
              const on = row.id === selectedId;
              return <Pressable key={row.id} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={() => choose(row)} style={[styles.chip, on && styles.chipOn]}>
                <Text style={[styles.chipText, on && styles.chipTextOn]}>{row.name}{row.is_default ? ' · Default' : ''}</Text>
              </Pressable>;
            })}
          </ScrollView>
        </View> : null}

        {/* Preview as a chat bubble */}
        <View style={{ gap: 8 }}>
          <Text style={styles.label}>Preview</Text>
          <FadeSwap swapKey={selectedId || 'custom'}>
            <View style={styles.bubble}>
              <Text style={styles.bubbleText} selectable>{preview || 'Your personalized message will appear here.'}</Text>
            </View>
          </FadeSwap>
        </View>
        {missing.length || unsupported.length ? <Text style={styles.error}>{missing.length ? `Add values for: ${missing.join(', ')}. ` : ''}{unsupported.length ? `Unsupported fields: ${unsupported.map(key => `{{${key}}}`).join(', ')}` : ''}</Text> : null}

        <View style={{ gap: 8 }}>
          <Text style={styles.label}>Edit message</Text>
          <TextInput accessibilityLabel="Edit message draft" value={message} onChangeText={setMessage} multiline maxLength={2000} textAlignVertical="top"
            placeholderTextColor={palette.textMuted} style={styles.messageInput} />
        </View>

        {canManageTemplates ? <View style={styles.manage}>
          <View style={styles.manageHeader}>
            <Text style={styles.manageTitle}>Saved formats</Text>
            {!newFormat ? <Pressable accessibilityRole="button" onPress={() => { setNewFormat(true); setSelectedId(''); setFormatName(''); setNotice(''); }} style={styles.linkButton}>
              <Icon name="plus" size={14} color={palette.primary} /><Text style={styles.linkText}>New format</Text>
            </Pressable> : null}
          </View>
          <TextInput accessibilityLabel="Format name" value={formatName} onChangeText={setFormatName} maxLength={80} placeholder="Format name" placeholderTextColor={palette.textMuted} style={styles.nameInput} />
          <Text style={styles.hint}>Tap a field to add it to the message.</Text>
          <View style={styles.fieldWrap}>
            {messageTemplateVariablesFor(activeEvent).map(item => <Pressable key={item.key} accessibilityRole="button" accessibilityLabel={`Insert ${item.label}`}
              onPress={() => setMessage(current => `${current}${current && !current.endsWith(' ') ? ' ' : ''}{{${item.key}}}`)} style={styles.fieldChip}>
              <Text style={styles.fieldText}>+ {item.label}</Text>
            </Pressable>)}
          </View>
          <View style={styles.defaultRow}>
            <Text style={[styles.bodyText, { flex: 1 }]}>Make this the default format</Text>
            <ThemedSwitch value={makeDefault} onValueChange={setMakeDefault} accessibilityLabel="Make this the default format" />
          </View>
          <Pressable accessibilityRole="button" disabled={saving} onPress={() => void saveFormat()} style={[styles.secondaryButton, saving && styles.disabled]}>
            <Text style={styles.secondaryText}>{saving ? 'Saving…' : 'Save format'}</Text>
          </Pressable>
          {notice ? <PopIn><Text style={styles.notice}>{notice}</Text></PopIn> : null}
        </View> : null}
      </ScrollView>

      {/* Send actions stay at the bottom */}
      <View style={styles.footerBar}>
        <View style={styles.channels}>
          <Pressable accessibilityRole="button" disabled={cannotSend} onPress={() => void openChannel('sms')} style={[styles.channelButton, styles.sms, cannotSend && styles.disabled]}>
            <Icon name="message" size={16} color={palette.text} /><Text style={styles.smsText}>SMS</Text>
          </Pressable>
          <Pressable accessibilityRole="button" disabled={cannotSend} onPress={() => void openChannel('whatsapp')} style={[styles.channelButton, styles.whatsapp, cannotSend && styles.disabled]}>
            <Icon name="phone" size={16} color="#FFFFFF" /><Text style={styles.channelText}>Open WhatsApp</Text>
          </Pressable>
        </View>
        <Text style={styles.footer}>Nothing is sent automatically. You review and send it in the app.</Text>
      </View>
    </SafeAreaView>
  </Modal>;
}

const WHATSAPP_GREEN = '#1DAA61';
const makeStyles = (p: StitchPalette, fonts: boolean) => {
  const body = fonts ? { fontFamily: 'InstrumentMedium' } : {};
  const head = fonts ? { fontFamily: 'LexendBold', fontWeight: 'normal' as const } : { fontWeight: '800' as const };
  const dark = p.mode === 'dark';
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: p.bg },
    header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 18, paddingTop: 12, paddingBottom: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: p.outline },
    close: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: p.surfaceHigh },
    headerCopy: { flex: 1, gap: 2 },
    eyebrow: { ...body, color: dark ? p.accentYellow : p.primary, fontSize: 12 },
    title: { ...head, color: p.text, fontSize: 20 },
    phoneRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
    subtitle: { ...body, color: p.textMuted, fontSize: 13 },
    content: { padding: 18, paddingBottom: 28, gap: 18 },
    label: { ...body, color: p.textMuted, fontSize: 12, letterSpacing: 0.6, textTransform: 'uppercase' },
    bodyText: { ...body, color: p.text, fontSize: 15 },
    hint: { ...body, color: p.textMuted, fontSize: 12 },
    templateRow: { gap: 8, paddingRight: 8 },
    chip: { borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, backgroundColor: p.surfaceHigh },
    chipOn: { backgroundColor: p.primary },
    chipText: { ...body, color: p.text, fontSize: 13 },
    chipTextOn: { color: p.onPrimary },
    bubble: { alignSelf: 'flex-end', maxWidth: '92%', borderRadius: 18, borderBottomRightRadius: 6, paddingHorizontal: 14, paddingVertical: 11,
      backgroundColor: dark ? 'rgba(29,170,97,0.22)' : '#DCF8C6' },
    bubbleText: { ...body, color: p.text, fontSize: 15, lineHeight: 21 },
    messageInput: { ...body, minHeight: 120, borderRadius: 16, backgroundColor: p.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: p.outline, color: p.text, fontSize: 15, lineHeight: 21, padding: 14 },
    error: { ...body, color: p.crimson, fontSize: 13, lineHeight: 18, padding: 12, borderRadius: 12, backgroundColor: p.crimsonBg },
    manage: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: p.outline, paddingTop: 16, gap: 10 },
    manageHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    manageTitle: { ...head, color: p.text, fontSize: 17 },
    linkButton: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 6 },
    linkText: { ...body, color: p.primary, fontSize: 14 },
    nameInput: { ...body, minHeight: 46, borderRadius: 14, backgroundColor: p.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: p.outline, color: p.text, fontSize: 15, paddingHorizontal: 14 },
    fieldWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    fieldChip: { borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7, backgroundColor: p.purpleBg },
    fieldText: { ...body, color: dark ? p.text : p.primary, fontSize: 12 },
    defaultRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 },
    secondaryButton: { borderRadius: 999, paddingVertical: 12, alignItems: 'center', backgroundColor: p.surfaceHigh },
    secondaryText: { ...body, color: p.text, fontSize: 15 },
    notice: { ...body, color: p.emerald, fontSize: 13 },
    footerBar: { paddingHorizontal: 18, paddingTop: 12, paddingBottom: 10, gap: 8, borderTopWidth: StyleSheet.hairlineWidth, borderColor: p.outline, backgroundColor: p.bg },
    channels: { flexDirection: 'row', gap: 10 },
    channelButton: { flexDirection: 'row', gap: 8, minHeight: 50, borderRadius: 999, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18 },
    whatsapp: { flex: 1, backgroundColor: WHATSAPP_GREEN },
    sms: { backgroundColor: p.surfaceHigh },
    channelText: { ...body, color: '#FFFFFF', fontSize: 15 },
    smsText: { ...body, color: p.text, fontSize: 15 },
    disabled: { opacity: 0.45 },
    footer: { ...body, color: p.textMuted, fontSize: 12, textAlign: 'center' },
  });
};
