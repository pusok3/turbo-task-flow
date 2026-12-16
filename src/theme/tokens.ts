import { Platform } from 'react-native';

export type ThemeMode = 'system' | 'light' | 'dark';
export type ColorSchemeName = 'light' | 'dark';

export type AppColors = {
  background: string;
  surface: string;
  surfaceMuted: string;
  surfaceStrong: string;
  accent: string;
  accentSoft: string;
  onAccent: string;
  text: string;
  textMuted: string;
  textSubtle: string;
  border: string;
  borderStrong: string;
  danger: string;
  dangerSurface: string;
  warning: string;
  warningSurface: string;
  success: string;
  successSurface: string;
  overlay: string;
  input: string;
  tape: string;
  tapeMuted: string;
  scrim: string;
};

export const darkColors: AppColors = {
  background: '#151515',
  surface: '#222222',
  surfaceMuted: '#2B2B2B',
  surfaceStrong: '#353535',
  accent: '#F5C63D',
  accentSoft: '#3A3119',
  onAccent: '#171717',
  text: '#F5F2EB',
  textMuted: '#B8B8B8',
  textSubtle: '#8C8C88',
  border: '#414141',
  borderStrong: '#5C5C58',
  danger: '#F08A7D',
  dangerSurface: '#3A211E',
  warning: '#E8B85A',
  warningSurface: '#352B17',
  success: '#9BC58E',
  successSurface: '#21321F',
  overlay: 'rgba(0, 0, 0, 0.76)',
  input: '#1B1B1B',
  tape: 'rgba(245, 198, 61, 0.82)',
  tapeMuted: 'rgba(218, 211, 195, 0.22)',
  scrim: '#0D0D0D',
};

export const lightColors: AppColors = {
  background: '#F5F2EB',
  surface: '#EBE8E0',
  surfaceMuted: '#E2DED4',
  surfaceStrong: '#D8D3C7',
  accent: '#F5C63D',
  accentSoft: '#F2E3B8',
  onAccent: '#171717',
  text: '#171717',
  textMuted: '#60605C',
  textSubtle: '#7B7972',
  border: '#D2CEC4',
  borderStrong: '#B3ADA0',
  danger: '#B23A2F',
  dangerSurface: '#F3DCD6',
  warning: '#8A5A00',
  warningSurface: '#F7EBCB',
  success: '#3D6B45',
  successSurface: '#DFEADB',
  overlay: 'rgba(23, 23, 23, 0.58)',
  input: '#F8F6F1',
  tape: 'rgba(245, 198, 61, 0.86)',
  tapeMuted: 'rgba(80, 75, 64, 0.14)',
  scrim: '#171717',
};

export const spacing = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 28,
  xxxl: 36,
  huge: 48,
} as const;

export const radii = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 18,
  xl: 24,
  pill: 999,
} as const;

export const touchTarget = 48;

const displayFamily = Platform.select({
  android: 'sans-serif-condensed',
  ios: 'AvenirNextCondensed-DemiBold',
  default: undefined,
});

const bodyFamily = Platform.select({
  android: 'sans-serif',
  ios: 'System',
  default: undefined,
});

export const fonts = {
  display: displayFamily,
  body: bodyFamily,
} as const;

export const typography = {
  wordmark: {
    fontFamily: displayFamily,
    fontSize: 30,
    lineHeight: 28,
    fontWeight: '900' as const,
    letterSpacing: 0.6,
    fontStyle: 'italic' as const,
  },
  display: {
    fontFamily: displayFamily,
    fontSize: 32,
    lineHeight: 35,
    fontWeight: '900' as const,
    letterSpacing: 0.1,
  },
  title: {
    fontFamily: displayFamily,
    fontSize: 25,
    lineHeight: 29,
    fontWeight: '800' as const,
    letterSpacing: 0.1,
  },
  heading: {
    fontFamily: displayFamily,
    fontSize: 20,
    lineHeight: 24,
    fontWeight: '800' as const,
    letterSpacing: 0.15,
  },
  cardTitle: {
    fontFamily: displayFamily,
    fontSize: 17,
    lineHeight: 20,
    fontWeight: '800' as const,
    letterSpacing: 0.1,
  },
  body: {
    fontFamily: bodyFamily,
    fontSize: 16,
    lineHeight: 24,
    fontWeight: '400' as const,
  },
  bodyStrong: {
    fontFamily: bodyFamily,
    fontSize: 16,
    lineHeight: 24,
    fontWeight: '700' as const,
  },
  small: {
    fontFamily: bodyFamily,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '400' as const,
  },
  smallStrong: {
    fontFamily: bodyFamily,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '700' as const,
  },
  button: {
    fontFamily: bodyFamily,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '800' as const,
    letterSpacing: 0.25,
  },
  label: {
    fontFamily: bodyFamily,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '700' as const,
  },
  caption: {
    fontFamily: bodyFamily,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '800' as const,
    letterSpacing: 1.05,
  },
  tiny: {
    fontFamily: bodyFamily,
    fontSize: 11,
    lineHeight: 15,
    fontWeight: '600' as const,
  },
} as const;

export const durations = {
  press: 110,
  sheet: 220,
} as const;
