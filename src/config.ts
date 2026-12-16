export const APP_NAME = 'Turbo Task Flow';
export const APP_SLUG = 'turbo-task-flow';
export const APP_SCHEME = 'turbotaskflow';
export const ANDROID_PACKAGE_NAME = 'com.pusok3.turbotaskflow';

export const UPDATE_MANIFEST_FILE = 'latest.json';
export const UPDATE_APK_FILE = 'app-release.apk';
export const DATA_MANIFEST_FILE = 'task-flows-manifest.json';
export const DATA_RECORD_PREFIX = 'tf1';
export const DATA_SCHEMA_VERSION = 1;

export const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
export const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
export const GOOGLE_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';

const FOLDER_ID_PATTERN = /^[A-Za-z0-9_-]{10,}$/;
const PLACEHOLDER_PATTERN = /PENDING|REPLACE|YOUR_|EXAMPLE/i;

export function normalizeDriveFolderId(raw: string | undefined | null): string {
  const value = raw?.trim() ?? '';
  if (!value) return '';
  if (PLACEHOLDER_PATTERN.test(value)) return '';
  if (!FOLDER_ID_PATTERN.test(value)) return '';
  return value;
}

export function driveFolderUrl(folderId: string): string {
  return `https://drive.google.com/drive/folders/${folderId}`;
}

/**
 * Workflow data folder. This is intentionally empty until a real, separate
 * Turbo Task Flow data folder is supplied. It must never point at Peter
 * Teleprompter or Chord Storage folders.
 */
export const DATA_FOLDER_ID = normalizeDriveFolderId(
  process.env.EXPO_PUBLIC_TASK_FLOWS_DATA_FOLDER_ID ??
    process.env.EXPO_PUBLIC_GOOGLE_DRIVE_DATA_FOLDER_ID,
);

/** APK releases folder. Separate from the data folder and from every other app. */
export const RELEASE_FOLDER_ID = normalizeDriveFolderId(
  process.env.EXPO_PUBLIC_TASK_FLOWS_RELEASE_FOLDER_ID ??
    process.env.EXPO_PUBLIC_GOOGLE_DRIVE_RELEASE_FOLDER_ID,
);

export const DEFAULT_DATA_FOLDER_URL = DATA_FOLDER_ID ? driveFolderUrl(DATA_FOLDER_ID) : '';
export const DEFAULT_RELEASE_FOLDER_URL = RELEASE_FOLDER_ID
  ? driveFolderUrl(RELEASE_FOLDER_ID)
  : '';

export const DATA_FOLDER_CONFIGURED = Boolean(DATA_FOLDER_ID);
export const RELEASE_FOLDER_CONFIGURED = Boolean(RELEASE_FOLDER_ID);

/**
 * Public Web OAuth client ID for native Google Sign-In. Public by design; no
 * client secret or long-lived refresh token is embedded in the APK.
 */
export const GOOGLE_WEB_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?.trim() ?? '';

/** Public read-only API key used only to read the APK release folder. */
export const GOOGLE_DRIVE_API_KEY = process.env.EXPO_PUBLIC_GOOGLE_DRIVE_API_KEY?.trim() ?? '';

/**
 * Optional private-build Drive authorization (same model as the Peter
 * Teleprompter private builds). These values are compiled into the APK and are
 * extractable. Use only for a genuinely private build where the owner accepts
 * that risk. When all three are present they take precedence over native
 * Google Sign-In and no account prompt is shown.
 */
export const GOOGLE_DRIVE_SYNC_CLIENT_ID =
  process.env.EXPO_PUBLIC_GOOGLE_DRIVE_SYNC_CLIENT_ID?.trim() ?? '';
export const GOOGLE_DRIVE_SYNC_CLIENT_SECRET =
  process.env.EXPO_PUBLIC_GOOGLE_DRIVE_SYNC_CLIENT_SECRET?.trim() ?? '';
export const GOOGLE_DRIVE_SYNC_REFRESH_TOKEN =
  process.env.EXPO_PUBLIC_GOOGLE_DRIVE_SYNC_REFRESH_TOKEN?.trim() ?? '';

export function isEmbeddedGoogleDriveAuthConfigured(): boolean {
  return Boolean(
    GOOGLE_DRIVE_SYNC_CLIENT_ID &&
      GOOGLE_DRIVE_SYNC_CLIENT_SECRET &&
      GOOGLE_DRIVE_SYNC_REFRESH_TOKEN,
  );
}

export function isDataDriveConfigured(): boolean {
  return DATA_FOLDER_CONFIGURED;
}

export function isReleaseDriveConfigured(): boolean {
  return RELEASE_FOLDER_CONFIGURED;
}

export function isGoogleSignInConfigured(): boolean {
  return Boolean(GOOGLE_WEB_CLIENT_ID);
}
