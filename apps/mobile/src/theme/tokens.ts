/** Shared visual tokens for mobile screens. Keep appearance changes here first. */
export const colors = {
  ink: '#15130F',
  muted: '#716B5E',
  canvas: '#FFF5D8',
  surface: '#FFFDEF',
  surfaceWarm: '#FFFCF4',
  plum: '#7A558C',
  plumDark: '#15130F',
  plumTint: '#EEE6F1',
  plumSoft: '#F7F2F8',
  line: '#E9DFC4',
  mint: '#5B7D50',
  mintSoft: '#91B47E',
  mintBg: '#EAF2E4',
  gold: '#AD8238',
  goldSoft: '#D6B46C',
  goldBg: '#FBF3E3',
  coral: '#B6534C',
  white: '#FFFFFF',
  dangerSurface: '#FBE8E2',
  infoBg: '#EAF0F4',
  infoText: '#4F7C9D',
} as const;

export const spacing = { xs: 4, sm: 8, md: 12, lg: 18, xl: 24, xxl: 32 } as const;
export const radius = { sm: 10, md: 14, lg: 18, xl: 24, pill: 999 } as const;
export const typeScale = { caption: 9, small: 11, body: 13, subtitle: 16, title: 22, display: 28 } as const;

export const shadows = {
  card: {
    shadowColor: '#15130F',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  dock: {
    shadowColor: '#15130F',
    shadowOffset: { width: 0, height: 7 },
    shadowOpacity: 0.13,
    shadowRadius: 20,
    elevation: 10,
  },
} as const;
