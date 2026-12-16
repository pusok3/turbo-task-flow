import { createContext, PropsWithChildren, useContext, useMemo } from 'react';
import { useColorScheme } from 'react-native';

import {
  darkColors,
  fonts,
  lightColors,
  radii,
  spacing,
  touchTarget,
  typography,
  type AppColors,
  type ThemeMode,
} from '@/theme/tokens';

type ThemeContextValue = {
  mode: ThemeMode;
  colorScheme: 'dark' | 'light';
  colors: AppColors;
  spacing: typeof spacing;
  radii: typeof radii;
  typography: typeof typography;
  fonts: typeof fonts;
  touchTarget: number;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function resolveColorScheme(
  mode: ThemeMode,
  systemScheme: ReturnType<typeof useColorScheme>,
): 'light' | 'dark' {
  if (mode === 'system') return systemScheme === 'light' ? 'light' : 'dark';
  return mode;
}

export function ThemeProvider({ mode, children }: PropsWithChildren<{ mode: ThemeMode }>) {
  const systemScheme = useColorScheme();
  const colorScheme = resolveColorScheme(mode, systemScheme);
  const value = useMemo<ThemeContextValue>(
    () => ({
      mode,
      colorScheme,
      colors: colorScheme === 'dark' ? darkColors : lightColors,
      spacing,
      radii,
      typography,
      fonts,
      touchTarget,
    }),
    [mode, colorScheme],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useTheme must be used inside ThemeProvider.');
  return context;
}
