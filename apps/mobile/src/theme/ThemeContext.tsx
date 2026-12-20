import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import * as SecureStore from 'expo-secure-store';

export type ThemeMode = 'dark' | 'light';

export type StitchPalette = {
  mode: ThemeMode;
  bg: string;
  surface: string;
  surfaceLow: string;
  surfaceHigh: string;
  surfaceHighest: string;
  text: string;
  textMuted: string;
  primary: string;
  onPrimary: string;
  accentYellow: string;
  onAccentYellow: string;
  emerald: string;
  emeraldBg: string;
  crimson: string;
  crimsonBg: string;
  indigoBg: string;
  purpleBg: string;
  amberBg: string;
  slateBg: string;
  outline: string;
  dockBg: string;
  dockBorder: string;
  dockActiveBg: string;
  glassBorder: string;
};

export const DARK_PALETTE: StitchPalette = {
  mode: 'dark',
  bg: '#161616',
  surface: '#222222',
  surfaceLow: '#1C1C1C',
  surfaceHigh: '#2A2A2A',
  surfaceHighest: '#333333',
  text: '#F5F5F5',
  textMuted: '#9E9E9E',
  primary: '#E0B6FF',
  onPrimary: '#47156D',
  accentYellow: '#FEC700',
  onAccentYellow: '#161616',
  emerald: '#62DF7D',
  emeraldBg: 'rgba(16, 185, 129, 0.24)',
  crimson: '#FFB4AB',
  crimsonBg: 'rgba(239, 68, 68, 0.24)',
  indigoBg: 'rgba(99, 102, 241, 0.26)',
  purpleBg: 'rgba(168, 85, 247, 0.26)',
  amberBg: 'rgba(245, 158, 11, 0.24)',
  slateBg: 'rgba(148, 163, 184, 0.20)',
  outline: '#2E2E2E',
  dockBg: 'rgba(28, 28, 28, 0.92)',
  dockBorder: 'rgba(255, 255, 255, 0.16)',
  dockActiveBg: 'rgba(255, 255, 255, 0.14)',
  glassBorder: 'rgba(255, 255, 255, 0.14)',
};

export const LIGHT_PALETTE: StitchPalette = {
  mode: 'light',
  bg: '#F2EFE4',
  surface: '#FAF8F1',
  surfaceLow: '#EBE7DA',
  surfaceHigh: '#E3DFD0',
  surfaceHighest: '#D2CDBD',
  text: '#141413',
  textMuted: '#57554E',
  primary: '#623288',
  onPrimary: '#FFFFFF',
  accentYellow: '#FEC700',
  onAccentYellow: '#161616',
  emerald: '#005522',
  emeraldBg: 'rgba(16, 185, 129, 0.16)',
  crimson: '#BA1A1A',
  crimsonBg: 'rgba(239, 68, 68, 0.14)',
  indigoBg: 'rgba(99, 102, 241, 0.16)',
  purpleBg: 'rgba(123, 75, 162, 0.18)',
  amberBg: 'rgba(217, 119, 6, 0.16)',
  slateBg: 'rgba(100, 116, 139, 0.14)',
  outline: '#CFCAC0',
  dockBg: 'rgba(250, 248, 241, 0.95)',
  dockBorder: 'rgba(20, 20, 19, 0.10)',
  dockActiveBg: 'rgba(98, 50, 136, 0.12)',
  glassBorder: 'rgba(20, 20, 19, 0.08)',
};

const THEME_STORAGE_KEY = 'qureocity.admin-theme-mode';

type ThemeContextValue = {
  mode: ThemeMode;
  palette: StitchPalette;
  toggleTheme: () => void;
  setTheme: (mode: ThemeMode) => void;
};

const ThemeContext = createContext<ThemeContextValue>({
  mode: 'dark',
  palette: DARK_PALETTE,
  toggleTheme: () => {},
  setTheme: () => {},
});

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<ThemeMode>('dark');

  useEffect(() => {
    void SecureStore.getItemAsync(THEME_STORAGE_KEY)
      .then((saved) => {
        if (saved === 'light' || saved === 'dark') setMode(saved);
      })
      .catch(() => {});
  }, []);

  const setTheme = useCallback((next: ThemeMode) => {
    setMode(next);
    void SecureStore.setItemAsync(THEME_STORAGE_KEY, next).catch(() => {});
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme(mode === 'dark' ? 'light' : 'dark');
  }, [mode, setTheme]);

  return (
    <ThemeContext.Provider
      value={{
        mode,
        palette: mode === 'dark' ? DARK_PALETTE : LIGHT_PALETTE,
        toggleTheme,
        setTheme,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

/** Pins a screen to one palette (e.g. the light staff interface) without changing the saved admin theme. */
export function FixedThemeProvider({ mode, children }: { mode: ThemeMode; children: ReactNode }) {
  const parent = useContext(ThemeContext);
  const value = useMemo(() => ({
    ...parent,
    mode,
    palette: mode === 'dark' ? DARK_PALETTE : LIGHT_PALETTE,
  }), [parent, mode]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useAppTheme() {
  return useContext(ThemeContext);
}
