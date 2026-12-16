import * as SecureStore from 'expo-secure-store';
import {
  GoogleOneTapSignIn,
  isCancelledResponse,
  isErrorWithCode,
  isNoSavedCredentialFoundResponse,
  isSuccessResponse,
  statusCodes,
  type OneTapSuccessData,
} from 'react-native-nitro-google-signin';

import {
  GOOGLE_DRIVE_SCOPE,
  GOOGLE_DRIVE_SYNC_CLIENT_ID,
  GOOGLE_DRIVE_SYNC_CLIENT_SECRET,
  GOOGLE_DRIVE_SYNC_REFRESH_TOKEN,
  GOOGLE_WEB_CLIENT_ID,
  isEmbeddedGoogleDriveAuthConfigured,
  isGoogleSignInConfigured,
} from '@/config';

export type GoogleAccount = {
  id: string;
  name: string | null;
  email: string | null;
  needsDriveAccess: boolean;
};

export type AuthErrorCode =
  | 'configuration'
  | 'cancelled'
  | 'permission'
  | 'reauth'
  | 'play-services'
  | 'network'
  | 'unknown';

export class GoogleAuthError extends Error {
  code: AuthErrorCode;

  constructor(code: AuthErrorCode, message: string) {
    super(message);
    this.name = 'GoogleAuthError';
    this.code = code;
  }
}

type TokenCacheKeys = { token: string; expiry: string };

const NATIVE_TOKEN_KEYS: TokenCacheKeys = {
  token: 'turbo-task-flow-google-access-token',
  expiry: 'turbo-task-flow-google-access-token-expiry',
};
const EMBEDDED_TOKEN_KEYS: TokenCacheKeys = {
  token: 'turbo-task-flow-embedded-google-access-token',
  expiry: 'turbo-task-flow-embedded-google-access-token-expiry',
};
const TOKEN_LIFETIME_MS = 50 * 60 * 1000;
const EMBEDDED_ACCOUNT_ID = 'turbo-task-flow-embedded-google-drive';
let activeClientId = '';
let configured = false;
let configurationProblem: string | null = null;
let embeddedTokenRequest: Promise<string> | null = null;

/**
 * Configures native Google Sign-In with a public Web OAuth client ID.
 *
 * Native sign-in is the fallback when the optional private-build embedded Drive
 * authorization is not configured. Native mode sends no client secret or
 * refresh token with the APK; Google issues short-lived access tokens after the
 * user signs in and only those tokens are cached in Keystore-backed
 * SecureStore.
 */
export function configureGoogleAuthClient(clientId: string = GOOGLE_WEB_CLIENT_ID): boolean {
  const value = clientId.trim();
  if (!value) {
    activeClientId = '';
    configured = false;
    configurationProblem =
      'Google Drive sync is not configured in this build. It needs a public Google OAuth Web client ID at build time.';
    return false;
  }
  if (!/^[^\s]+\.apps\.googleusercontent\.com$/i.test(value)) {
    activeClientId = '';
    configured = false;
    configurationProblem = 'That does not look like a Google OAuth Web client ID.';
    return false;
  }
  if (configured && activeClientId === value) return true;
  try {
    GoogleOneTapSignIn.configure({
      webClientId: value,
      scopes: [GOOGLE_DRIVE_SCOPE],
      offlineAccess: false,
    });
    activeClientId = value;
    configured = true;
    configurationProblem = null;
    return true;
  } catch {
    activeClientId = '';
    configured = false;
    configurationProblem = 'Google sign-in could not be initialized on this device.';
    return false;
  }
}

function ensureConfigured(): void {
  if (configured) return;
  throw new GoogleAuthError(
    'configuration',
    configurationProblem ??
      'Google Drive sync is not configured in this build. It needs a public Google OAuth Web client ID at build time.',
  );
}

export function isGoogleAuthConfigured(): boolean {
  return isEmbeddedGoogleDriveAuthConfigured() || configured;
}

/** Stable synthetic account used by the private-build embedded-token path. */
export function getEmbeddedGoogleDriveAccount(): GoogleAccount | null {
  if (!isEmbeddedGoogleDriveAuthConfigured()) return null;
  return {
    id: EMBEDDED_ACCOUNT_ID,
    name: 'Private build Google Drive',
    email: null,
    needsDriveAccess: false,
  };
}

function toAccount(user: OneTapSuccessData): GoogleAccount {
  return {
    id: user.user.id,
    name: user.user.name ?? null,
    email: user.user.email ?? null,
    needsDriveAccess: !user.scopes.includes(GOOGLE_DRIVE_SCOPE),
  };
}

function authErrorMessage(error: unknown): GoogleAuthError {
  if (error instanceof GoogleAuthError) return error;
  if (isErrorWithCode(error)) {
    if (error.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) {
      return new GoogleAuthError(
        'play-services',
        'Google Play Services is missing or out of date. Update it, then try connecting again.',
      );
    }
    if (error.code === statusCodes.DEVELOPER_ERROR) {
      return new GoogleAuthError(
        'configuration',
        'Google rejected this app configuration. Check the Android OAuth client package name, signing SHA-1 and Web client ID.',
      );
    }
    if (error.code === statusCodes.SIGN_IN_CANCELLED) {
      return new GoogleAuthError('cancelled', 'Google sign-in was cancelled.');
    }
    if (error.code === statusCodes.SIGN_IN_REQUIRED) {
      return new GoogleAuthError(
        'reauth',
        'Google needs you to sign in again. Open Settings → Google Drive sync and connect Google Drive.',
      );
    }
    if (error.code === statusCodes.IN_PROGRESS) {
      return new GoogleAuthError(
        'reauth',
        'Google needs you to confirm Drive access. Open Settings → Google Drive sync and connect Google Drive.',
      );
    }
  }
  if (error instanceof Error && /network|offline|timeout|failed to fetch/i.test(error.message)) {
    return new GoogleAuthError(
      'network',
      "Couldn't reach Google. Check your internet connection and try again.",
    );
  }
  return new GoogleAuthError(
    'unknown',
    error instanceof Error ? error.message : 'Google sign-in failed. Please try again.',
  );
}

export async function restoreGoogleAccount(): Promise<GoogleAccount | null> {
  if (isEmbeddedGoogleDriveAuthConfigured()) return getEmbeddedGoogleDriveAccount();
  if (!configured) return null;
  try {
    const user = GoogleOneTapSignIn.getCurrentUser();
    return user ? toAccount(user) : null;
  } catch {
    return null;
  }
}

export async function connectGoogleAccount(): Promise<GoogleAccount> {
  if (isEmbeddedGoogleDriveAuthConfigured()) {
    throw new GoogleAuthError(
      'configuration',
      'Google Drive is already connected by this private build. No account prompt is needed.',
    );
  }
  ensureConfigured();
  try {
    await GoogleOneTapSignIn.checkPlayServices();
    let response = await GoogleOneTapSignIn.signIn();
    if (isNoSavedCredentialFoundResponse(response)) {
      response = await GoogleOneTapSignIn.createAccount();
    }
    if (isCancelledResponse(response)) {
      throw new GoogleAuthError('cancelled', 'Google sign-in was cancelled.');
    }
    if (!isSuccessResponse(response)) {
      throw new GoogleAuthError('unknown', 'Google sign-in did not complete.');
    }
    let account = toAccount(response.data);
    if (account.needsDriveAccess) {
      const authorization = await GoogleOneTapSignIn.requestScopes([GOOGLE_DRIVE_SCOPE]);
      if (!authorization.accessToken) {
        throw new GoogleAuthError(
          'permission',
          'Google Drive access was not granted. Data synchronization needs it.',
        );
      }
      await cacheAccessToken(authorization.accessToken, TOKEN_LIFETIME_MS, NATIVE_TOKEN_KEYS);
      account = { ...account, needsDriveAccess: false };
    } else {
      const tokens = await GoogleOneTapSignIn.getTokens();
      await cacheAccessToken(tokens.accessToken, TOKEN_LIFETIME_MS, NATIVE_TOKEN_KEYS);
    }
    const current = GoogleOneTapSignIn.getCurrentUser();
    if (current) account = toAccount(current);
    return account;
  } catch (error) {
    throw authErrorMessage(error);
  }
}

export async function disconnectGoogleAccount(account: GoogleAccount | null): Promise<void> {
  if (isEmbeddedGoogleDriveAuthConfigured()) {
    throw new GoogleAuthError(
      'configuration',
      'The private build connection cannot be disconnected in the app. Replace the build-time Drive authorization instead.',
    );
  }
  try {
    if (account && configured) {
      await GoogleOneTapSignIn.revokeAccess(account.id).catch(() => undefined);
    }
  } finally {
    await clearTokenCache(NATIVE_TOKEN_KEYS);
    if (configured) {
      await GoogleOneTapSignIn.signOut().catch(() => undefined);
    }
  }
}

async function cacheAccessToken(
  token: string,
  lifetimeMs: number,
  keys: TokenCacheKeys,
): Promise<void> {
  if (!token) throw new GoogleAuthError('unknown', 'Google did not return an access token.');
  const expiry = String(Date.now() + lifetimeMs);
  await SecureStore.setItemAsync(keys.token, token, {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
  await SecureStore.setItemAsync(keys.expiry, expiry, {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
}

async function readCachedAccessToken(keys: TokenCacheKeys): Promise<string | null> {
  try {
    const token = await SecureStore.getItemAsync(keys.token);
    const expiry = Number(await SecureStore.getItemAsync(keys.expiry));
    if (!token || !Number.isFinite(expiry) || expiry <= Date.now()) return null;
    return token;
  } catch {
    return null;
  }
}

async function clearTokenCache(keys: TokenCacheKeys): Promise<void> {
  await SecureStore.deleteItemAsync(keys.token).catch(() => undefined);
  await SecureStore.deleteItemAsync(keys.expiry).catch(() => undefined);
}

export async function clearCachedAccessToken(): Promise<void> {
  await Promise.all([clearTokenCache(NATIVE_TOKEN_KEYS), clearTokenCache(EMBEDDED_TOKEN_KEYS)]);
}

/** Used by WorkManager to decide whether background work can refresh credentials. */
export async function hasCachedGoogleAccessToken(): Promise<boolean> {
  if (isEmbeddedGoogleDriveAuthConfigured()) return true;
  return (await readCachedAccessToken(NATIVE_TOKEN_KEYS)) !== null;
}

async function requestEmbeddedGoogleAccessToken(): Promise<string> {
  if (
    !GOOGLE_DRIVE_SYNC_CLIENT_ID ||
    !GOOGLE_DRIVE_SYNC_CLIENT_SECRET ||
    !GOOGLE_DRIVE_SYNC_REFRESH_TOKEN
  ) {
    throw new GoogleAuthError(
      'configuration',
      'Google Drive sync is not configured in this build.',
    );
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  let response: Response;
  try {
    response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: GOOGLE_DRIVE_SYNC_CLIENT_ID,
        client_secret: GOOGLE_DRIVE_SYNC_CLIENT_SECRET,
        refresh_token: GOOGLE_DRIVE_SYNC_REFRESH_TOKEN,
        grant_type: 'refresh_token',
      }),
      signal: controller.signal,
    });
  } catch {
    throw new GoogleAuthError(
      'network',
      controller.signal.aborted
        ? 'Google Drive authorization took too long to respond.'
        : "Couldn't reach Google Drive. Check your internet connection.",
    );
  } finally {
    clearTimeout(timer);
  }

  let payload: { access_token?: string; expires_in?: number; error?: string };
  try {
    payload = (await response.json()) as typeof payload;
  } catch {
    throw new GoogleAuthError(
      'configuration',
      'Google returned an invalid authorization response for this build.',
    );
  }
  if (!response.ok || !payload.access_token) {
    if (payload.error === 'invalid_grant') {
      throw new GoogleAuthError(
        'reauth',
        'The private build Drive authorization has expired or was revoked. Rebuild this app with updated Drive credentials.',
      );
    }
    if (payload.error === 'invalid_client' || payload.error === 'unauthorized_client') {
      throw new GoogleAuthError(
        'configuration',
        'Google rejected the private build Google Drive client credentials.',
      );
    }
    throw new GoogleAuthError(
      'configuration',
      'Google rejected the private build Google Drive authorization.',
    );
  }
  const expiresIn = Number(payload.expires_in);
  const lifetimeMs =
    Number.isFinite(expiresIn) && expiresIn > 600 ? (expiresIn - 300) * 1000 : TOKEN_LIFETIME_MS;
  await cacheAccessToken(payload.access_token, lifetimeMs, EMBEDDED_TOKEN_KEYS);
  return payload.access_token;
}

async function getEmbeddedGoogleAccessToken(forceRefresh: boolean): Promise<string> {
  if (!forceRefresh) {
    const cached = await readCachedAccessToken(EMBEDDED_TOKEN_KEYS);
    if (cached) return cached;
  }
  if (embeddedTokenRequest) return embeddedTokenRequest;
  const request = requestEmbeddedGoogleAccessToken();
  embeddedTokenRequest = request;
  try {
    return await request;
  } finally {
    if (embeddedTokenRequest === request) embeddedTokenRequest = null;
  }
}

export async function getGoogleAccessToken(forceRefresh = false): Promise<string> {
  if (isEmbeddedGoogleDriveAuthConfigured()) {
    return getEmbeddedGoogleAccessToken(forceRefresh);
  }
  ensureConfigured();
  if (!forceRefresh) {
    const cached = await readCachedAccessToken(NATIVE_TOKEN_KEYS);
    if (cached) return cached;
  }
  try {
    const current = GoogleOneTapSignIn.getCurrentUser();
    if (!current) {
      throw new GoogleAuthError(
        'reauth',
        'Google Drive is not connected. Open Settings → Google Drive sync and connect Google Drive.',
      );
    }
    if (!current.scopes.includes(GOOGLE_DRIVE_SCOPE)) {
      throw new GoogleAuthError(
        'permission',
        'Google Drive access was not granted. Open Settings → Google Drive sync and connect Google Drive.',
      );
    }
    const tokens = await GoogleOneTapSignIn.getTokens();
    if (!tokens.accessToken) {
      throw new GoogleAuthError(
        'reauth',
        'Google did not return an access token. Reconnect Google Drive in Settings.',
      );
    }
    await cacheAccessToken(tokens.accessToken, TOKEN_LIFETIME_MS, NATIVE_TOKEN_KEYS);
    return tokens.accessToken;
  } catch (error) {
    const mapped = authErrorMessage(error);
    if (mapped.code === 'reauth' || mapped.code === 'permission') {
      await clearTokenCache(NATIVE_TOKEN_KEYS);
    }
    throw mapped;
  }
}

export async function invalidateAccessToken(token: string): Promise<void> {
  if (configured && !isEmbeddedGoogleDriveAuthConfigured()) {
    await GoogleOneTapSignIn.clearCachedAccessToken(token).catch(() => undefined);
  }
  await clearCachedAccessToken();
}

export { isGoogleSignInConfigured };
