import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Animated, Easing, LayoutAnimation, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { FunctionsHttpError } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { useAppTheme, type StitchPalette } from '../theme/ThemeContext';
import { useConfirmation } from './ThemedConfirmation';
import Icon from './Icon';
import TermsText from './TermsText';

type Overview = {
  current: { id: string; version: number; title: string; body: string; change_summary: string | null; published_at: string; published_by_name: string | null } | null;
  history: { version: number; title: string; change_summary: string | null; published_at: string; published_by_name: string | null }[];
  employees: { id: string; name: string; role: 'staff' | 'admin'; paused: boolean; accepted_at: string | null }[];
};

const MAX_BODY = 50000;
const formatDate = (value: string) => new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

async function functionError(error: Error, fallback: string) {
  if (!(error instanceof FunctionsHttpError)) return fallback;
  if (error.context.status === 404) return 'The terms service is not deployed yet.';
  const body = await error.context.json().catch(() => null);
  return typeof body?.error === 'string' ? body.error : fallback;
}

/** Admin Settings section: see who accepted the current terms, edit, and publish a new version. */
export default function AdminTermsSettings({ fontsLoaded = false }: { fontsLoaded?: boolean }) {
  const { mode, palette } = useAppTheme();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const font = fontsLoaded ? styles.instrument : null;
  const { confirm } = useConfirmation();
  const [overview, setOverview] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showPeople, setShowPeople] = useState(false);
  const [editing, setEditing] = useState(false);
  const [preview, setPreview] = useState(false);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [summary, setSummary] = useState('');
  const [publishing, setPublishing] = useState(false);
  const bar = useRef(new Animated.Value(0)).current;

  const load = useCallback(async () => {
    setLoading(true); setError('');
    const { data, error: loadError } = await supabase.rpc('admin_terms_overview');
    if (loadError) setError(loadError.code === 'PGRST202' ? 'Apply the terms migration (0142) to start using this.' : loadError.message);
    else setOverview(data as Overview);
    setLoading(false);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const active = useMemo(() => (overview?.employees ?? []).filter((person) => !person.paused), [overview]);
  const acceptedCount = active.filter((person) => person.accepted_at).length;
  const ratio = active.length ? acceptedCount / active.length : 0;
  useEffect(() => {
    const animation = Animated.timing(bar, { toValue: ratio, duration: 500, easing: Easing.out(Easing.cubic), useNativeDriver: false });
    animation.start();
    return () => animation.stop();
  }, [bar, ratio]);

  const toggle = (setter: (update: (value: boolean) => boolean) => void) => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setter((value) => !value);
  };

  const startEditing = () => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setTitle(overview?.current?.title ?? 'QureoCity staff terms & conditions');
    setBody(overview?.current?.body ?? '');
    setSummary('');
    setPreview(false);
    setEditing(true);
  };

  const unchanged = !!overview?.current && title.trim() === overview.current.title && body.trim() === overview.current.body.trim();
  const canPublish = !publishing && title.trim().length > 0 && body.trim().length > 0 && body.length <= MAX_BODY && !unchanged;

  const publish = () => confirm(
    'Publish new terms?',
    'Every other staff member and admin will be notified and must accept the new version before they can keep using the app.',
    [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Publish', onPress: () => { void (async () => {
        setPublishing(true); setError('');
        const { data, error: publishError } = await supabase.functions.invoke('admin-publish-terms', {
          body: { title: title.trim(), body: body.trim(), change_summary: summary.trim() || null },
        });
        setPublishing(false);
        if (publishError) { setError(await functionError(publishError, 'Could not publish the terms.')); return; }
        if (data?.error) { setError(String(data.error)); return; }
        LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
        setEditing(false);
        Alert.alert('Terms published', `Version ${data?.version} is live. ${data?.notified ?? 0} people were notified${typeof data?.pushed === 'number' ? ` and ${data.pushed} phones alerted` : ''}.`);
        await load();
      })(); } },
    ],
  );

  if (loading && !overview) return <ActivityIndicator color={palette.primary} />;

  return (
    <View style={styles.wrap}>
      {error ? <View accessibilityRole="alert" style={styles.error}><Text style={[styles.errorText, font]}>{error}</Text></View> : null}

      {overview?.current && !editing ? (
        <View style={styles.block}>
          <View style={styles.headerRow}>
            <View style={styles.chip}><Text style={[styles.chipText, font]}>Version {overview.current.version}</Text></View>
            <Text style={[styles.meta, font]} numberOfLines={1}>
              {formatDate(overview.current.published_at)}{overview.current.published_by_name ? ` · ${overview.current.published_by_name}` : ''}
            </Text>
          </View>
          <Text style={[styles.title, font]}>{overview.current.title}</Text>

          <Pressable accessibilityRole="button" accessibilityState={{ expanded: showPeople }} onPress={() => toggle(setShowPeople)} style={styles.progressBlock}>
            <View style={styles.progressLabelRow}>
              <Text style={[styles.label, font]}>{acceptedCount} of {active.length} accepted</Text>
              <Text style={[styles.link, font]}>{showPeople ? 'Hide' : 'See who'}</Text>
            </View>
            <View style={styles.track}><Animated.View style={[styles.fill, { width: bar.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }) }]} /></View>
          </Pressable>
          {showPeople ? active.map((person) => (
            <View key={person.id} style={styles.personRow}>
              <View style={[styles.statusDot, person.accepted_at ? styles.statusOk : styles.statusWaiting]} />
              <Text style={[styles.personName, font]} numberOfLines={1}>{person.name}{person.role === 'admin' ? ' · Admin' : ''}</Text>
              <Text style={[styles.meta, font]}>{person.accepted_at ? formatDate(person.accepted_at) : 'Waiting'}</Text>
            </View>
          )) : null}

          <View style={styles.actions}>
            <Pressable accessibilityRole="button" onPress={() => toggle(setShowCurrent)} style={styles.secondary}>
              <Text style={[styles.secondaryText, font]}>{showCurrent ? 'Hide terms' : 'Read terms'}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={startEditing} style={styles.primary}>
              <Text style={[styles.primaryText, font]}>Edit and publish</Text>
            </Pressable>
          </View>
          {showCurrent ? <View style={styles.previewCard}><TermsText body={overview.current.body} palette={palette} fontsLoaded={fontsLoaded} /></View> : null}
        </View>
      ) : null}

      {!overview?.current && !editing && !error ? (
        <Pressable accessibilityRole="button" onPress={startEditing} style={styles.primary}><Text style={[styles.primaryText, font]}>Write the first terms</Text></Pressable>
      ) : null}

      {editing ? (
        <View style={styles.block}>
          <View style={styles.segment}>
            {(['Edit', 'Preview'] as const).map((label) => {
              const on = (label === 'Preview') === preview;
              return (
                <Pressable key={label} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => { LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut); setPreview(label === 'Preview'); }} style={[styles.segmentItem, on && styles.segmentOn]}>
                  <Text style={[styles.segmentText, on && styles.segmentTextOn, font]}>{label}</Text>
                </Pressable>
              );
            })}
          </View>
          {preview ? (
            <View style={styles.previewCard}>
              <Text style={[styles.title, font]}>{title.trim() || 'Untitled'}</Text>
              <TermsText body={body} palette={palette} fontsLoaded={fontsLoaded} />
            </View>
          ) : (
            <>
              <Text style={[styles.label, font]}>Title</Text>
              <TextInput value={title} onChangeText={setTitle} maxLength={120} keyboardAppearance={mode} style={[styles.input, font]} placeholderTextColor={palette.textMuted} placeholder="Staff terms & conditions" />
              <Text style={[styles.label, font]}>Terms</Text>
              <Text style={[styles.hint, font]}>Start a line with “1.” for a heading and “-” for a bullet point.</Text>
              <TextInput value={body} onChangeText={setBody} multiline textAlignVertical="top" keyboardAppearance={mode} style={[styles.input, styles.bodyInput, font]} placeholderTextColor={palette.textMuted} placeholder="Write the terms here" />
              <Text style={[styles.counter, body.length > MAX_BODY && styles.counterOver, font]}>{body.length.toLocaleString('en-IN')} / {MAX_BODY.toLocaleString('en-IN')}</Text>
              <Text style={[styles.label, font]}>What changed (shown to staff)</Text>
              <TextInput value={summary} onChangeText={setSummary} maxLength={500} multiline keyboardAppearance={mode} style={[styles.input, font]} placeholderTextColor={palette.textMuted} placeholder="For example: added a rule about photos" />
            </>
          )}
          {unchanged ? <Text style={[styles.hint, font]}>Make a change before publishing.</Text> : null}
          <View style={styles.actions}>
            <Pressable accessibilityRole="button" disabled={publishing} onPress={() => { LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut); setEditing(false); }} style={styles.secondary}>
              <Text style={[styles.secondaryText, font]}>Cancel</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityState={{ disabled: !canPublish, busy: publishing }} disabled={!canPublish} onPress={publish} style={[styles.primary, !canPublish && styles.disabled]}>
              {publishing ? <ActivityIndicator color={palette.onPrimary} /> : <Text style={[styles.primaryText, font]}>Publish new version</Text>}
            </Pressable>
          </View>
        </View>
      ) : null}

      {overview && overview.history.length > 1 && !editing ? (
        <View style={styles.block}>
          <Text style={[styles.label, font]}>Earlier versions</Text>
          {overview.history.slice(1).map((item) => (
            <View key={item.version} style={styles.historyRow}>
              <Icon name="history" size={14} color={palette.textMuted} />
              <View style={styles.flex}>
                <Text style={[styles.personName, font]}>Version {item.version} · {formatDate(item.published_at)}</Text>
                {item.change_summary ? <Text style={[styles.meta, font]} numberOfLines={2}>{item.change_summary}</Text> : null}
              </View>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const makeStyles = (palette: StitchPalette) => StyleSheet.create({
  flex: { flex: 1 },
  instrument: { fontFamily: 'InstrumentMedium', fontWeight: 'normal' },
  wrap: { gap: 14 },
  block: { gap: 8 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  chip: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, backgroundColor: palette.purpleBg },
  chipText: { color: palette.primary, fontSize: 11, fontWeight: '700' },
  meta: { color: palette.textMuted, fontSize: 11, flexShrink: 1 },
  title: { color: palette.text, fontSize: 14, fontWeight: '700', marginBottom: 4 },
  label: { color: palette.text, fontSize: 13, fontWeight: '700', marginTop: 4 },
  hint: { color: palette.textMuted, fontSize: 11, lineHeight: 16 },
  link: { color: palette.primary, fontSize: 12, fontWeight: '700' },
  progressBlock: { paddingVertical: 6, gap: 8 },
  progressLabelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  track: { height: 8, borderRadius: 4, backgroundColor: palette.surfaceHigh, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 4, backgroundColor: palette.emerald },
  personRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.outline },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  statusOk: { backgroundColor: palette.emerald },
  statusWaiting: { backgroundColor: palette.accentYellow },
  personName: { flex: 1, color: palette.text, fontSize: 12, fontWeight: '600' },
  actions: { flexDirection: 'row', gap: 8, marginTop: 6 },
  primary: { flex: 1, minHeight: 44, borderRadius: 22, backgroundColor: palette.primary, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  primaryText: { color: palette.onPrimary, fontSize: 12, fontWeight: '700' },
  secondary: { flex: 1, minHeight: 44, borderRadius: 22, borderWidth: 1, borderColor: palette.outline, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  secondaryText: { color: palette.text, fontSize: 12, fontWeight: '700' },
  disabled: { opacity: 0.45 },
  previewCard: { marginTop: 6, padding: 14, borderRadius: 16, borderWidth: 1, borderColor: palette.outline, backgroundColor: palette.surface },
  segment: { flexDirection: 'row', padding: 3, borderRadius: 12, backgroundColor: palette.surfaceHigh, alignSelf: 'flex-start' },
  segmentItem: { minHeight: 34, paddingHorizontal: 16, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  segmentOn: { backgroundColor: palette.surface },
  segmentText: { color: palette.textMuted, fontSize: 12, fontWeight: '700' },
  segmentTextOn: { color: palette.text },
  input: { borderWidth: 1, borderColor: palette.outline, borderRadius: 10, backgroundColor: palette.surface, paddingHorizontal: 12, paddingVertical: 10, color: palette.text, fontSize: 13 },
  bodyInput: { minHeight: 260, maxHeight: 420, lineHeight: 19 },
  counter: { color: palette.textMuted, fontSize: 10, alignSelf: 'flex-end' },
  counterOver: { color: palette.crimson },
  historyRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 9, paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.outline },
  error: { backgroundColor: palette.crimsonBg, borderRadius: 12, padding: 12 },
  errorText: { color: palette.crimson, fontSize: 12, lineHeight: 18 },
});
