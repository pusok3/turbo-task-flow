import { DEFAULT_RELEASE_FOLDER_URL, RELEASE_FOLDER_CONFIGURED } from '@/config';

export const DEFAULT_UPDATE_FOLDER_URL = DEFAULT_RELEASE_FOLDER_URL;
export const UPDATE_MANIFEST_NAME = 'latest.json';

export type UpdateManifest = {
  versionCode: number;
  versionName: string;
  apkFileName: string;
  sha256: string;
  releaseNotes: string;
};

export type InstalledVersion = {
  versionCode: number;
  versionName: string;
};

export type UpdateComparison = 'newer' | 'same' | 'older';

const SHA256_PATTERN = /^[a-f0-9]{64}$/i;
const MANIFEST_KEYS = new Set([
  'versionCode',
  'versionName',
  'apkFileName',
  'sha256',
  'releaseNotes',
]);

export function isUpdateServiceConfigured(): boolean {
  return RELEASE_FOLDER_CONFIGURED;
}

export function parseUpdateManifest(value: unknown): UpdateManifest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('The update file is not a valid JSON object.');
  }
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!MANIFEST_KEYS.has(key)) {
      throw new Error(`The update file has an unexpected field: ${key}.`);
    }
  }
  const versionCode = Number(record.versionCode);
  if (!Number.isSafeInteger(versionCode) || versionCode < 1) {
    throw new Error('The update file has an invalid version code.');
  }
  if (typeof record.versionName !== 'string' || !record.versionName.trim()) {
    throw new Error('The update file has an invalid version name.');
  }
  if (
    typeof record.apkFileName !== 'string' ||
    !record.apkFileName.trim() ||
    record.apkFileName.includes('/') ||
    record.apkFileName.includes('\\') ||
    !record.apkFileName.toLowerCase().endsWith('.apk')
  ) {
    throw new Error('The update file has an invalid APK file name.');
  }
  if (typeof record.sha256 !== 'string' || !SHA256_PATTERN.test(record.sha256.trim())) {
    throw new Error('The update file has an invalid SHA-256 checksum.');
  }
  if (typeof record.releaseNotes !== 'string') {
    throw new Error('The update file is missing release notes.');
  }
  return {
    versionCode,
    versionName: record.versionName.trim(),
    apkFileName: record.apkFileName.trim(),
    sha256: record.sha256.trim().toLowerCase(),
    releaseNotes: record.releaseNotes.trim(),
  };
}

export function compareVersions(
  installed: InstalledVersion,
  remote: UpdateManifest,
): UpdateComparison {
  if (remote.versionCode > installed.versionCode) return 'newer';
  if (remote.versionCode === installed.versionCode) return 'same';
  return 'older';
}

/** Evaluates raw latest.json text against the installed app version. */
export function evaluateUpdateMetadata(
  raw: string,
  installed: InstalledVersion,
): { manifest: UpdateManifest; comparison: UpdateComparison } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('latest.json is not valid JSON.');
  }
  const manifest = parseUpdateManifest(parsed);
  return { manifest, comparison: compareVersions(installed, manifest) };
}

/** SHA-256 comparison helper used before opening Android's installer. */
export function apkChecksumMatches(expected: string, actual: string): boolean {
  return /^[a-f0-9]{64}$/i.test(expected) && expected.toLowerCase() === actual.toLowerCase();
}
