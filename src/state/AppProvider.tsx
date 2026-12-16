import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import {
  createContext,
  PropsWithChildren,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';

import {
  APP_NAME,
  GOOGLE_WEB_CLIENT_ID,
  isEmbeddedGoogleDriveAuthConfigured,
} from '@/config';
import { getDatabase } from '@/db/client';
import { DEVICE_ID_KEY, getSetting, getStoredThemeMode, setSetting, storeThemeMode } from '@/db/settings';
import { ensureSeedData } from '@/db/workflows';
import { ThemeProvider } from '@/theme/ThemeProvider';
import type { ThemeMode } from '@/theme/tokens';
import { darkColors, spacing } from '@/theme/tokens';
import {
  configureGoogleAuthClient,
  connectGoogleAccount,
  disconnectGoogleAccount,
  getEmbeddedGoogleDriveAccount,
  restoreGoogleAccount,
  type GoogleAccount,
} from '@/lib/googleAuth';
import { deviceId } from '@/lib/id';

export type DriveAuthMode = 'embedded' | 'google' | 'none';

type AppContextValue = {
  themeMode: ThemeMode;
  account: GoogleAccount | null;
  /** True when either embedded private-build auth or native Google Sign-In is configured. */
  authConfigured: boolean;
  driveAuthMode: DriveAuthMode;
  authBusy: boolean;
  connectGoogle: () => Promise<void>;
  disconnectGoogle: () => Promise<void>;
  setThemeMode: (mode: ThemeMode) => Promise<void>;
};

const AppContext = createContext<AppContextValue | null>(null);

type BootState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | {
      status: 'ready';
      themeMode: ThemeMode;
      account: GoogleAccount | null;
      authConfigured: boolean;
      driveAuthMode: DriveAuthMode;
    };

export function AppProvider({ children }: PropsWithChildren) {
  const [boot, setBoot] = useState<BootState>({ status: 'loading' });
  const [authBusy, setAuthBusy] = useState(false);
  const themeRef = useRef<ThemeMode>('system');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await getDatabase();
        await ensureSeedData();
        const themeMode = await getStoredThemeMode();
        const existingDevice = await getSetting(DEVICE_ID_KEY);
        if (!existingDevice) await setSetting(DEVICE_ID_KEY, deviceId());
        const embedded = isEmbeddedGoogleDriveAuthConfigured();
        const driveAuthMode: DriveAuthMode = embedded
          ? 'embedded'
          : configureGoogleAuthClient(GOOGLE_WEB_CLIENT_ID)
            ? 'google'
            : 'none';
        const authConfigured = driveAuthMode !== 'none';
        let account: GoogleAccount | null = null;
        if (embedded) {
          account = getEmbeddedGoogleDriveAccount();
        } else if (authConfigured) {
          account = await restoreGoogleAccount();
        }
        if (cancelled) return;
        themeRef.current = themeMode;
        setBoot({ status: 'ready', themeMode, account, authConfigured, driveAuthMode });
        SplashScreen.hideAsync().catch(() => undefined);
      } catch (error) {
        if (cancelled) return;
        setBoot({
          status: 'error',
          message: error instanceof Error ? error.message : 'The app data could not be loaded.',
        });
        SplashScreen.hideAsync().catch(() => undefined);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const setThemeMode = useCallback(async (mode: ThemeMode): Promise<void> => {
    const previous = themeRef.current;
    themeRef.current = mode;
    setBoot((value) => (value.status === 'ready' ? { ...value, themeMode: mode } : value));
    try {
      await storeThemeMode(mode);
    } catch (error) {
      themeRef.current = previous;
      setBoot((value) =>
        value.status === 'ready' ? { ...value, themeMode: previous } : value,
      );
      throw error;
    }
  }, []);

  const connectGoogle = useCallback(async (): Promise<void> => {
    if (boot.status === 'ready' && boot.driveAuthMode === 'embedded') {
      throw new Error('Google Drive is already connected by this private build. No sign-in is needed.');
    }
    if (boot.status !== 'ready' || !boot.authConfigured) {
      throw new Error(
        'Google sign-in is not configured in this build. It needs a public Web OAuth client ID at build time.',
      );
    }
    setAuthBusy(true);
    try {
      const account = await connectGoogleAccount();
      setBoot((value) => (value.status === 'ready' ? { ...value, account } : value));
    } finally {
      setAuthBusy(false);
    }
  }, [boot]);

  const disconnectGoogle = useCallback(async (): Promise<void> => {
    if (boot.status === 'ready' && boot.driveAuthMode === 'embedded') {
      throw new Error(
        'The private build Drive connection cannot be disconnected in the app. Replace the build-time Drive authorization instead.',
      );
    }
    setAuthBusy(true);
    try {
      const account = boot.status === 'ready' ? boot.account : null;
      await disconnectGoogleAccount(account);
      setBoot((value) => (value.status === 'ready' ? { ...value, account: null } : value));
    } finally {
      setAuthBusy(false);
    }
  }, [boot]);

  if (boot.status === 'loading') return <BootLoadingScreen />;
  if (boot.status === 'error') return <BootErrorScreen message={boot.message} />;

  const value: AppContextValue = {
    themeMode: boot.themeMode,
    account: boot.account,
    authConfigured: boot.authConfigured,
    driveAuthMode: boot.driveAuthMode,
    authBusy,
    connectGoogle,
    disconnectGoogle,
    setThemeMode,
  };

  return (
    <ThemeProvider mode={boot.themeMode}>
      <AppContext.Provider value={value}>{children}</AppContext.Provider>
    </ThemeProvider>
  );
}

export function useApp(): AppContextValue {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp must be used inside AppProvider.');
  return context;
}

function BootLoadingScreen() {
  return (
    <View style={styles.bootRoot}>
      <StatusBar style="light" />
      <Image
        source={require('../../assets/art/stickers/completion-crt.png')}
        style={styles.bootLogo}
        resizeMode="contain"
        accessible={false}
      />
      <Text style={styles.bootTitle}>{APP_NAME.toUpperCase()}</Text>
      <Text style={styles.bootHint}>Loading your workflows…</Text>
    </View>
  );
}

function BootErrorScreen({ message }: { message: string }) {
  return (
    <View style={styles.errorRoot}>
      <StatusBar style="light" />
      <Text style={styles.errorTitle}>Unable to start</Text>
      <Text style={styles.errorBody}>{message}</Text>
      <Text style={styles.errorHint}>
        Your templates and tasks are stored on this device. Restart the app, or reinstall this
        build.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  bootRoot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: darkColors.background,
    padding: spacing.xxl,
  },
  bootLogo: {
    width: 132,
    height: 132,
  },
  bootTitle: {
    marginTop: spacing.lg,
    color: darkColors.accent,
    fontSize: 22,
    lineHeight: 26,
    fontWeight: '900',
    letterSpacing: 1.5,
  },
  bootHint: {
    marginTop: spacing.sm,
    color: darkColors.textMuted,
    fontSize: 14,
  },
  errorRoot: {
    flex: 1,
    justifyContent: 'center',
    padding: spacing.xxl,
    gap: spacing.md,
    backgroundColor: darkColors.background,
  },
  errorTitle: {
    color: darkColors.text,
    fontSize: 26,
    fontWeight: '800',
  },
  errorBody: {
    color: darkColors.textMuted,
    fontSize: 16,
    lineHeight: 24,
  },
  errorHint: {
    color: '#8C8C88',
    fontSize: 14,
    lineHeight: 20,
  },
});
