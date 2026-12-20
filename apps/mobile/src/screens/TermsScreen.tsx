import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { supabase } from '../lib/supabase';
import Icon from '../components/Icon';
import StaggeredEntrance from '../components/StaggeredEntrance';
import TermsText from '../components/TermsText';
import type { StitchPalette } from '../theme/ThemeContext';

type CurrentTerms = {
  id: string;
  version: number;
  title: string;
  body: string;
  change_summary: string | null;
  published_at: string;
  accepted_at: string | null;
};

const formatDate = (value: string) => new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

/** Read-only view of the current terms, opened from Settings. */
export default function TermsScreen({ onBack, backLabel = 'Settings', palette, fontsLoaded = false }: { onBack: () => void; backLabel?: string; palette: StitchPalette; fontsLoaded?: boolean }) {
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const [terms, setTerms] = useState<CurrentTerms | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (pull = false) => {
    if (pull) setRefreshing(true); else setLoading(true);
    setError('');
    const { data, error: loadError } = await supabase.rpc('employee_current_terms');
    if (loadError) setError(loadError.code === 'PGRST202' ? 'Terms are not set up on the server yet.' : 'Could not load the terms. Pull down to try again.');
    else setTerms((data as CurrentTerms | null) ?? null);
    setLoading(false); setRefreshing(false);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const body = fontsLoaded ? styles.instrument : null;
  const heading = fontsLoaded ? styles.lexend : null;
  return (
    <View style={styles.root}>
      <View style={styles.titleRow}>
        <Pressable accessibilityRole="button" accessibilityLabel={`Back to ${backLabel}`} onPress={onBack} hitSlop={8} style={({ pressed }) => pressed && styles.pressed}>
          <Icon name="chevronLeft" size={24} color={palette.text} />
        </Pressable>
        <Text accessibilityRole="header" style={[styles.pageTitle, heading]}>Terms & conditions</Text>
      </View>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} tintColor={palette.primary} />}>
        {loading ? <ActivityIndicator style={styles.spinner} color={palette.primary} /> : null}
        {error ? <View accessibilityRole="alert" style={styles.error}><Text style={[styles.errorText, body]}>{error}</Text></View> : null}
        {!loading && !error && !terms ? <Text style={[styles.meta, body]}>No terms have been published yet.</Text> : null}
        {terms ? (
          <StaggeredEntrance>
            <View style={styles.metaRow}>
              <View style={styles.chip}><Text style={[styles.chipText, body]}>Version {terms.version}</Text></View>
              <Text style={[styles.meta, body]}>Published {formatDate(terms.published_at)}</Text>
            </View>
            {terms.accepted_at ? (
              <View style={styles.accepted}>
                <Icon name="check" size={14} color={palette.emerald} strokeWidth={2.2} />
                <Text style={[styles.acceptedText, body]}>You accepted this version on {formatDate(terms.accepted_at)}</Text>
              </View>
            ) : null}
            <View style={styles.document}>
              <Text style={[styles.termsTitle, heading]}>{terms.title}</Text>
              <TermsText body={terms.body} palette={palette} fontsLoaded={fontsLoaded} />
            </View>
          </StaggeredEntrance>
        ) : null}
      </ScrollView>
    </View>
  );
}

const makeStyles = (palette: StitchPalette) => StyleSheet.create({
  lexend: { fontFamily: 'LexendBold', fontWeight: 'normal' },
  instrument: { fontFamily: 'InstrumentMedium', fontWeight: 'normal' },
  root: { flex: 1, backgroundColor: palette.bg },
  pressed: { opacity: 0.7 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, marginTop: 8, marginBottom: 4 },
  content: { paddingBottom: 32, width: '100%', maxWidth: 760, alignSelf: 'center' },
  pageTitle: { color: palette.text, fontSize: 20, lineHeight: 26, letterSpacing: -0.3, fontWeight: '700' },
  spinner: { marginTop: 24 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10 },
  chip: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, backgroundColor: palette.purpleBg },
  chipText: { color: palette.primary, fontSize: 12, fontWeight: '700' },
  meta: { color: palette.textMuted, fontSize: 12 },
  accepted: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 14, paddingVertical: 12, borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: palette.outline },
  acceptedText: { color: palette.text, fontSize: 13, fontWeight: '600', flex: 1 },
  document: { marginTop: 18 },
  termsTitle: { color: palette.text, fontSize: 18, fontWeight: '800', marginBottom: 12 },
  error: { backgroundColor: palette.crimsonBg, borderRadius: 12, padding: 12, marginTop: 12 },
  errorText: { color: palette.crimson, fontSize: 12, lineHeight: 18 },
});
