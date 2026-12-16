import {
  DarkTheme as NavigationDarkTheme,
  DefaultTheme as NavigationLightTheme,
  Stack,
  ThemeProvider as NavigationThemeProvider,
} from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import * as SystemUI from 'expo-system-ui';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

// Must stay a top-level import so TaskManager defines the background task before
// navigation or a headless launch runs.
import { registerBackgroundDataSync } from '@/lib/backgroundSync';
import { DialogProvider } from '@/components/DialogProvider';
import { ToastProvider } from '@/components/ToastProvider';
import { AppProvider } from '@/state/AppProvider';
import { SyncProvider } from '@/state/SyncProvider';
import { UpdatesProvider } from '@/state/UpdatesProvider';
import { useTheme } from '@/theme/ThemeProvider';

SplashScreen.preventAutoHideAsync().catch(() => undefined);

export default function RootLayout() {
  useEffect(() => {
    registerBackgroundDataSync().catch(() => undefined);
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <AppProvider>
          <ToastProvider>
            <SyncProvider>
              <UpdatesProvider>
                <DialogProvider>
                  <ThemedNavigator />
                </DialogProvider>
              </UpdatesProvider>
            </SyncProvider>
          </ToastProvider>
        </AppProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

function ThemedNavigator() {
  const { colorScheme, colors } = useTheme();
  const base = colorScheme === 'dark' ? NavigationDarkTheme : NavigationLightTheme;
  const navigationTheme = {
    ...base,
    colors: {
      ...base.colors,
      primary: colors.accent,
      background: colors.background,
      card: colors.surface,
      text: colors.text,
      border: colors.border,
      notification: colors.danger,
    },
  };

  useEffect(() => {
    SystemUI.setBackgroundColorAsync(colors.background).catch(() => undefined);
  }, [colors.background]);

  return (
    <NavigationThemeProvider value={navigationTheme}>
      <StatusBar style={colorScheme === 'dark' ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.background },
          animation: 'slide_from_right',
        }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="template/[id]" />
        <Stack.Screen name="template/editor" options={{ animation: 'slide_from_bottom' }} />
        <Stack.Screen name="task/[id]" />
        <Stack.Screen name="settings" />
        <Stack.Screen name="categories" />
        <Stack.Screen name="conflicts" />
      </Stack>
    </NavigationThemeProvider>
  );
}
