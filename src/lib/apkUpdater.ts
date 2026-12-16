import * as Application from 'expo-application';
import Constants from 'expo-constants';
import * as FileSystem from 'expo-file-system/legacy';
import { Directory, File, Paths } from 'expo-file-system';
import * as IntentLauncher from 'expo-intent-launcher';
import { Linking, Platform } from 'react-native';

import { DEFAULT_RELEASE_FOLDER_URL, RELEASE_FOLDER_CONFIGURED } from '@/config';
import {
  apkChecksumMatches,
  evaluateUpdateMetadata,
  type InstalledVersion,
  type UpdateComparison,
  type UpdateManifest,
} from '@/domain/updates/updateManifest';
import {
  findDriveApk,
  readDriveTextFile,
  UpdateServiceError,
} from '@/lib/googleDriveUpdates';

export type UpdateCheckResult = {
  comparison: UpdateComparison;
  manifest: UpdateManifest;
  folderUrl: string;
  installed: InstalledVersion;
};

export type InstallProgress = {
  phase: 'downloading' | 'verifying' | 'installing';
  percent: number;
};

const MIN_FREE_SPACE = 20 * 1024 * 1024;
const UPDATE_APK_NAME = 'turbo-task-flow-update.apk';
const UPDATE_CACHE_SUBDIR = 'updates';

let activeDownload: FileSystem.DownloadResumable | null = null;
let downloadCancelRequested = false;

export function getInstalledVersion(): InstalledVersion {
  const nativeVersion = Application.nativeApplicationVersion?.trim();
  const nativeBuild = Number(Application.nativeBuildVersion);
  const configVersion = Constants.expoConfig?.version?.trim();
  const configBuild = Number(Constants.expoConfig?.android?.versionCode);
  return {
    versionName: nativeVersion || configVersion || 'Unknown',
    versionCode:
      Number.isSafeInteger(nativeBuild) && nativeBuild > 0
        ? nativeBuild
        : Number.isSafeInteger(configBuild) && configBuild > 0
          ? configBuild
          : 0,
  };
}

function legacyDirectory(): string {
  return `${FileSystem.cacheDirectory}${UPDATE_CACHE_SUBDIR}/`;
}

function invalidManifest(error: unknown): UpdateServiceError {
  return new UpdateServiceError(
    'invalid_response',
    error instanceof Error ? error.message : 'The update file is invalid.',
  );
}

/** Reads latest.json from the configured release folder. It never downloads the APK. */
export async function checkForUpdate(): Promise<UpdateCheckResult> {
  if (!RELEASE_FOLDER_CONFIGURED || !DEFAULT_RELEASE_FOLDER_URL) {
    throw new UpdateServiceError(
      'configuration',
      'App update checks are not configured in this build. The Turbo Task Flow release folder must be set at build time.',
    );
  }
  const folderUrl = DEFAULT_RELEASE_FOLDER_URL;
  const raw = await readDriveTextFile(folderUrl, 'latest.json');
  const installed = getInstalledVersion();
  let evaluated: ReturnType<typeof evaluateUpdateMetadata>;
  try {
    evaluated = evaluateUpdateMetadata(raw, installed);
  } catch (error) {
    throw invalidManifest(error);
  }
  return { ...evaluated, folderUrl, installed };
}

async function deleteOldUpdateFiles(): Promise<void> {
  try {
    const directory = new Directory(Paths.cache, UPDATE_CACHE_SUBDIR);
    if (!directory.exists) return;
    directory.create({ intermediates: true, overwrite: true });
    for (const entry of directory.list()) {
      if (entry instanceof File && entry.name.toLowerCase().endsWith('.apk')) {
        try {
          entry.delete();
        } catch {
          // A previous installer may still hold the file; the next run can retry.
        }
      }
    }
  } catch {
    // Cleanup is best-effort and must not block a new download.
  }
}

function ensureAndroid(): void {
  if (Platform.OS !== 'android') {
    throw new UpdateServiceError(
      'configuration',
      'APK installation is only supported on Android.',
    );
  }
}

export async function cancelUpdateDownload(): Promise<void> {
  downloadCancelRequested = true;
  const download = activeDownload;
  if (!download) return;
  try {
    await download.cancelAsync();
  } catch {
    // The task may already have completed.
  }
}

export async function downloadAndInstallUpdate(
  manifest: UpdateManifest,
  folderUrl: string,
  onProgress: (progress: InstallProgress) => void,
): Promise<void> {
  ensureAndroid();
  if (activeDownload) {
    throw new UpdateServiceError('network', 'An update download is already in progress.');
  }
  const { file, downloadUrl, headers } = await findDriveApk(folderUrl, manifest.apkFileName);

  const free = await FileSystem.getFreeDiskStorageAsync();
  if (free < (file.size ?? 0) + MIN_FREE_SPACE) {
    throw new UpdateServiceError(
      'network',
      'There is not enough free storage to download and install this update.',
    );
  }

  await FileSystem.makeDirectoryAsync(legacyDirectory(), { intermediates: true });
  await deleteOldUpdateFiles();
  const targetUri = `${legacyDirectory()}${UPDATE_APK_NAME}`;
  downloadCancelRequested = false;

  const download = FileSystem.createDownloadResumable(
    downloadUrl,
    targetUri,
    { headers },
    (snapshot) => {
      if (downloadCancelRequested) return;
      const total =
        snapshot.totalBytesExpectedToWrite > 0
          ? snapshot.totalBytesExpectedToWrite
          : (file.size ?? 0);
      const fraction = total > 0 ? Math.min(1, snapshot.totalBytesWritten / total) : 0;
      onProgress({
        phase: 'downloading',
        percent: Math.min(90, Math.max(1, Math.round(fraction * 90))),
      });
    },
  );
  activeDownload = download;

  let result: Awaited<ReturnType<typeof download.downloadAsync>>;
  try {
    result = await download.downloadAsync();
  } catch (error) {
    await FileSystem.deleteAsync(targetUri, { idempotent: true }).catch(() => undefined);
    throw new UpdateServiceError(
      downloadCancelRequested ? 'cancelled' : 'network',
      downloadCancelRequested
        ? 'Update download cancelled.'
        : error instanceof Error
          ? `The update download failed: ${error.message}`
          : 'The update download failed.',
    );
  } finally {
    if (activeDownload === download) activeDownload = null;
  }

  if (downloadCancelRequested || !result?.uri) {
    await FileSystem.deleteAsync(targetUri, { idempotent: true }).catch(() => undefined);
    if (downloadCancelRequested) {
      throw new UpdateServiceError('cancelled', 'Update download cancelled.');
    }
    throw new UpdateServiceError('network', 'The update download did not finish.');
  }

  onProgress({ phase: 'verifying', percent: 92 });
  const info = await FileSystem.getInfoAsync(result.uri);
  if (!info.exists || (info.size ?? 0) <= 0) {
    throw new UpdateServiceError('invalid_response', 'The downloaded APK is empty.');
  }

  let digest: string;
  try {
    digest = await new File(result.uri).digest('SHA-256');
  } catch {
    throw new UpdateServiceError('invalid_response', 'The APK checksum could not be calculated.');
  }
  if (!apkChecksumMatches(manifest.sha256, digest)) {
    await FileSystem.deleteAsync(result.uri, { idempotent: true }).catch(() => undefined);
    throw new UpdateServiceError(
      'invalid_response',
      'The downloaded APK checksum does not match latest.json. Installation was stopped.',
    );
  }

  onProgress({ phase: 'installing', percent: 98 });
  const contentUri = new File(result.uri).contentUri;
  try {
    await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
      data: contentUri,
      type: 'application/vnd.android.package-archive',
      flags: 0x1 | 0x10000000, // GRANT_READ_URI_PERMISSION | NEW_TASK
    });
  } catch {
    throw new UpdateServiceError(
      'permission',
      'Android could not open the installer. Allow “Install unknown apps” for Turbo Task Flow, then try again.',
    );
  }
  onProgress({ phase: 'installing', percent: 100 });
}

export async function openInstallPermissionSettings(): Promise<void> {
  ensureAndroid();
  try {
    await IntentLauncher.startActivityAsync('android.settings.MANAGE_UNKNOWN_APP_SOURCES', {
      data: `package:${Application.applicationId ?? 'com.pusok3.turbotaskflow'}`,
    });
  } catch {
    await Linking.openSettings();
  }
}
