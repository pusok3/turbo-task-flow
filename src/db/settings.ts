import { getDatabase } from '@/db/client';
import type { ThemeMode } from '@/theme/tokens';

export const THEME_MODE_KEY = 'theme_mode';
export const SEED_DONE_KEY = 'starter_templates_seeded_v1';
export const DEVICE_ID_KEY = 'device_id';
export const LAST_SYNC_AT_KEY = 'last_sync_at';
export const LAST_SYNC_ERROR_KEY = 'last_sync_error';
export const LAST_PULL_AT_KEY = 'last_pull_at';
export const LAST_PULL_BACKUP_ID_KEY = 'last_pull_backup_id';
export const SYNC_RETRY_ATTEMPTS_KEY = 'sync_retry_attempts';
export const SYNC_RETRY_AT_KEY = 'sync_retry_at';
export const SYNC_CONFLICT_SEEN_KEY = 'sync_conflict_seen';

export async function getSetting(key: string): Promise<string | null> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ value: string }>(
    'SELECT value FROM app_settings WHERE key = ?',
    key,
  );
  return row?.value ?? null;
}

export async function setSetting(key: string, value: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `INSERT INTO app_settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    key,
    value,
  );
}

export async function deleteSetting(key: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync('DELETE FROM app_settings WHERE key = ?', key);
}

export function isThemeMode(value: unknown): value is ThemeMode {
  return value === 'system' || value === 'light' || value === 'dark';
}

export async function getStoredThemeMode(): Promise<ThemeMode> {
  const value = await getSetting(THEME_MODE_KEY);
  return isThemeMode(value) ? value : 'system';
}

export async function storeThemeMode(mode: ThemeMode): Promise<void> {
  await setSetting(THEME_MODE_KEY, mode);
}

export async function getLastSyncAt(): Promise<string | null> {
  return getSetting(LAST_SYNC_AT_KEY);
}

export async function setLastSyncAt(value: string): Promise<void> {
  await setSetting(LAST_SYNC_AT_KEY, value);
}

export async function getLastSyncError(): Promise<string | null> {
  return getSetting(LAST_SYNC_ERROR_KEY);
}

export async function setLastSyncError(value: string | null): Promise<void> {
  if (value) await setSetting(LAST_SYNC_ERROR_KEY, value);
  else await deleteSetting(LAST_SYNC_ERROR_KEY);
}

export async function getLastPullAt(): Promise<string | null> {
  return getSetting(LAST_PULL_AT_KEY);
}

export async function setLastPullAt(value: string): Promise<void> {
  await setSetting(LAST_PULL_AT_KEY, value);
}
