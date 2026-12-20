import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFonts } from 'expo-font';
import { helpArticlesFor, type HelpArticle } from '../../../../lib/help/articles';
import { useAppTheme, type StitchPalette } from '../theme/ThemeContext';
import Icon from '../components/Icon';

export default function AdminHelp({
  onBack,
  isAdmin = true,
  backLabel = 'Overview',
  embedded = false,
}: {
  embedded?: boolean;
  onBack: () => void;
  isAdmin?: boolean;
  backLabel?: string;
}) {
  const { palette } = useAppTheme();
  const styles = useMemo(() => makeStyles(palette, embedded), [palette, embedded]);
  const [fontsLoaded] = useFonts({ LexendBold: require('../../assets/Lexend-Bold.ttf'), InstrumentMedium: require('../../assets/InstrumentSans-Medium.ttf') });
  const body = fontsLoaded && styles.instrument;
  const headline = fontsLoaded && styles.lexend;
  const [query, setQuery] = useState('');
  const [activeSlug, setActiveSlug] = useState<string | null>(null);
  const articles = useMemo(() => helpArticlesFor(isAdmin), [isAdmin]);
  const active = articles.find((article) => article.slug === activeSlug) ?? null;
  const groups = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    const matching = normalized ? articles.filter((article) =>
      article.title.toLowerCase().includes(normalized)
      || article.category.toLowerCase().includes(normalized)
      || article.body.toLowerCase().includes(normalized)
      || article.keywords.some((keyword) => keyword.toLowerCase().includes(normalized)),
    ) : articles;
    const byCategory = new Map<string, HelpArticle[]>();
    matching.forEach((article) => byCategory.set(article.category, [...(byCategory.get(article.category) ?? []), article]));
    return [...byCategory.entries()];
  }, [articles, query]);

  const entry = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    entry.setValue(0);
    const animation = Animated.timing(entry, { toValue: 1, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [entry, activeSlug]);

  return (
    <View style={styles.root}>
      <View style={styles.pageHeader}>
        <Pressable accessibilityRole="button" accessibilityLabel={active ? 'Back to Help' : `Back to ${backLabel}`}
          onPress={active ? () => setActiveSlug(null) : onBack} style={styles.backButton} hitSlop={6}>
          <Icon name="chevronLeft" size={22} color={palette.text} />
        </Pressable>
        <Text accessibilityRole="header" numberOfLines={1} style={[styles.pageTitle, headline]}>{active ? active.category : 'Help'}</Text>
      </View>
      <Animated.View style={{ flex: 1, opacity: entry, transform: [{ translateY: entry.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) }] }}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        {active ? <>
          <Text accessibilityRole="header" style={[styles.articleHeading, headline]}>{active.title}</Text>
          {active.body.split('\n\n').map((paragraph, index) => <Text key={`${active.slug}-${index}`} style={[styles.paragraph, body]}>{paragraph}</Text>)}
        </> : <>
          <Text style={[styles.description, body]}>Find answers and guidance for your QureoCity workspace.</Text>
          <View style={styles.searchBox}>
            <Icon name="search" size={16} color={palette.textMuted} />
            <TextInput accessibilityLabel="Search help articles" value={query} onChangeText={setQuery} placeholder="Search help articles"
              placeholderTextColor={palette.textMuted} keyboardAppearance={palette.mode} style={[styles.searchInput, body]} />
            {query ? (
              <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => setQuery('')} hitSlop={8}>
                <Icon name="close" size={14} color={palette.textMuted} />
              </Pressable>
            ) : null}
          </View>
          {!groups.length ? <Text style={[styles.emptyText, body]}>No help articles match that search.</Text> : groups.map(([category, items]) => <View key={category} style={styles.group}>
            <Text style={[styles.category, body]}>{category.toUpperCase()}</Text>
            {items.map((article, index) => <Pressable key={article.slug} accessibilityRole="button" onPress={() => setActiveSlug(article.slug)}
              style={({ pressed }) => [styles.articleRow, index > 0 && styles.articleDivider, pressed && styles.pressed]}>
              <Text style={[styles.articleTitle, body]}>{article.title}</Text>
              <Icon name="chevronRight" size={14} color={palette.textMuted} />
            </Pressable>)}
          </View>)}
        </>}
      </ScrollView>
      </Animated.View>
    </View>
  );
}

const makeStyles = (palette: StitchPalette, embedded: boolean) => StyleSheet.create({
  lexend: { fontFamily: 'LexendBold', fontWeight: 'normal' },
  instrument: { fontFamily: 'InstrumentMedium', fontWeight: 'normal' },
  root: { flex: 1, backgroundColor: palette.bg },
  pageHeader: { width: '100%', maxWidth: 760, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: embedded ? 0 : 18, paddingTop: embedded ? 0 : 12, marginBottom: 12 },
  backButton: { width: 44, height: 44, alignItems: 'flex-start', justifyContent: 'center' },
  pageTitle: { flex: 1, color: palette.text, fontSize: 24, fontWeight: '800', letterSpacing: -0.25 },
  content: { width: '100%', maxWidth: 760, alignSelf: 'center', paddingHorizontal: embedded ? 0 : 18, paddingBottom: embedded ? 24 : 112 },
  description: { color: palette.textMuted, fontSize: 13, lineHeight: 19, marginBottom: 14 },
  searchBox: { minHeight: 46, borderWidth: 1, borderColor: palette.outline, borderRadius: 12, backgroundColor: palette.surface, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 13, marginBottom: 22 },
  searchInput: { flex: 1, color: palette.text, fontSize: 14, paddingVertical: 0 },
  group: { marginBottom: 22 },
  category: { color: palette.textMuted, fontSize: 11, fontWeight: '700', letterSpacing: 1, marginBottom: 4 },
  articleRow: { minHeight: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingVertical: 12 },
  articleDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.outline },
  articleTitle: { flex: 1, color: palette.text, fontSize: 14, lineHeight: 20 },
  articleHeading: { color: palette.text, fontSize: 20, lineHeight: 27, fontWeight: '800', marginTop: 4, marginBottom: 14 },
  paragraph: { color: palette.text, fontSize: 14, lineHeight: 22, marginBottom: 14 },
  emptyText: { color: palette.textMuted, fontSize: 13, paddingVertical: 12 },
  pressed: { opacity: 0.6 },
});
