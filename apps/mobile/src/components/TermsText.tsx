import { memo, useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { StitchPalette } from '../theme/ThemeContext';

type Block =
  | { kind: 'heading'; text: string }
  | { kind: 'bullet'; text: string }
  | { kind: 'paragraph'; text: string };

/**
 * Turns the plain-text terms into headings, bullets and paragraphs:
 * a line like "1. Children come first" is a heading, "- ..." is a bullet.
 * Admins write plain text, so nothing here can run markup or links.
 */
export function parseTerms(body: string): Block[] {
  return body
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line): Block => {
      if (/^\d+[.)]\s+\S/.test(line)) return { kind: 'heading', text: line };
      if (/^[-•*]\s+/.test(line)) return { kind: 'bullet', text: line.replace(/^[-•*]\s+/, '') };
      return { kind: 'paragraph', text: line };
    });
}

function TermsText({ body, palette, fontsLoaded = false }: { body: string; palette: StitchPalette; fontsLoaded?: boolean }) {
  const blocks = useMemo(() => parseTerms(body), [body]);
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const font = fontsLoaded ? styles.instrument : null;
  return (
    <View>
      {blocks.map((block, index) => {
        if (block.kind === 'heading') {
          return <Text key={index} accessibilityRole="header" style={[styles.heading, index === 0 && styles.first, fontsLoaded && styles.lexend]}>{block.text}</Text>;
        }
        if (block.kind === 'bullet') {
          return (
            <View key={index} style={styles.bulletRow}>
              <View style={styles.dot} />
              <Text style={[styles.body, styles.bulletText, font]}>{block.text}</Text>
            </View>
          );
        }
        return <Text key={index} style={[styles.body, styles.paragraph, font]}>{block.text}</Text>;
      })}
    </View>
  );
}

export default memo(TermsText);

const makeStyles = (palette: StitchPalette) => StyleSheet.create({
  lexend: { fontFamily: 'LexendBold', fontWeight: 'normal' },
  instrument: { fontFamily: 'InstrumentMedium', fontWeight: 'normal' },
  heading: { color: palette.text, fontSize: 14, fontWeight: '800', marginTop: 18, marginBottom: 6 },
  first: { marginTop: 0 },
  body: { color: palette.textMuted, fontSize: 13, lineHeight: 20 },
  paragraph: { marginBottom: 8 },
  bulletRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 9, marginBottom: 6, paddingRight: 4 },
  dot: { width: 5, height: 5, borderRadius: 3, backgroundColor: palette.primary, marginTop: 8 },
  bulletText: { flex: 1 },
});
