import { useMemo } from 'react';
import { StyleSheet } from 'react-native';
import { useAppTheme } from './ThemeContext';

export function usePlanFormTheme() {
  const { palette } = useAppTheme();
  return useMemo(() => {
    const dark = palette.mode === 'dark';
    const accent = dark ? palette.accentYellow : palette.primary;
    const onAccent = dark ? '#161616' : palette.onPrimary;
    return StyleSheet.create({
      screen: { flex: 1, backgroundColor: palette.bg },
      card: { padding: 16, borderRadius: 24, backgroundColor: palette.surfaceLow, borderWidth: 1, borderColor: palette.outline, gap: 8 },
      title: { color: palette.text, fontSize: 20, fontWeight: '800', marginBottom: 6 },
      label: { color: palette.text, fontSize: 13, fontWeight: '600', marginTop: 8, marginBottom: 5 },
      input: { minHeight: 46, borderWidth: 1, borderColor: palette.outline, borderRadius: 14, backgroundColor: palette.surface, color: palette.text, paddingHorizontal: 12, fontSize: 15 },
      option: { minHeight: 42, borderWidth: 1, borderColor: palette.outline, backgroundColor: palette.surface, borderRadius: 22, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center' },
      weekday: { flex: 1, minHeight: 42, borderWidth: 1, borderColor: palette.outline, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
      optionText: { color: palette.textMuted, fontSize: 12, fontWeight: '600' },
      selected: { borderColor: accent, backgroundColor: palette.surfaceHighest },
      selectedText: { color: accent },
      save: { minHeight: 44, paddingHorizontal: 18, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: accent },
      saveText: { color: onAccent, fontSize: 13, fontWeight: '700' },
    });
  }, [palette]);
}
