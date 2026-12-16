import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';

import {
  DATA_FOLDER_CONFIGURED,
  GOOGLE_WEB_CLIENT_ID,
  isEmbeddedGoogleDriveAuthConfigured,
} from '@/config';
import { getPendingCounts } from '@/db/queries';
import { pushLocalChanges } from '@/lib/dataSync';
import {
  configureGoogleAuthClient,
  hasCachedGoogleAccessToken,
  isGoogleAuthConfigured,
} from '@/lib/googleAuth';

/**
 * WorkManager / BGTaskScheduler periodic task. It only pushes the persistent
 * outbox. The private embedded-credential build can refresh its own short-lived
 * access token in the background. Native Google Sign-In needs a still-valid
 * cached access token because a background launch cannot show an account
 * picker. Foreground/connectivity retries remain primary. Android may defer
 * periodic work, so this never promises instant sync while the app is killed.
 */
export const BACKGROUND_DATA_SYNC_TASK = 'turbo-task-flow-push';
const MINIMUM_INTERVAL_MINUTES = 15;

async function runBackgroundDataSync(): Promise<BackgroundTask.BackgroundTaskResult> {
  try {
    if (!DATA_FOLDER_CONFIGURED) {
      return BackgroundTask.BackgroundTaskResult.Success;
    }
    if (!isEmbeddedGoogleDriveAuthConfigured()) {
      if (!GOOGLE_WEB_CLIENT_ID) return BackgroundTask.BackgroundTaskResult.Success;
      configureGoogleAuthClient(GOOGLE_WEB_CLIENT_ID);
      if (!isGoogleAuthConfigured()) return BackgroundTask.BackgroundTaskResult.Success;
      if (!(await hasCachedGoogleAccessToken())) return BackgroundTask.BackgroundTaskResult.Success;
    }
    const pending = await getPendingCounts();
    if (pending.outbox === 0) return BackgroundTask.BackgroundTaskResult.Success;
    await pushLocalChanges();
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
}

if (!TaskManager.isTaskDefined(BACKGROUND_DATA_SYNC_TASK)) {
  TaskManager.defineTask(BACKGROUND_DATA_SYNC_TASK, async () => runBackgroundDataSync());
}

export async function registerBackgroundDataSync(): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    if (!(await TaskManager.isAvailableAsync())) return;
    const registered = await TaskManager.isTaskRegisteredAsync(BACKGROUND_DATA_SYNC_TASK);
    if (!registered) {
      await BackgroundTask.registerTaskAsync(BACKGROUND_DATA_SYNC_TASK, {
        minimumInterval: MINIMUM_INTERVAL_MINUTES,
      });
    }
  } catch {
    // WorkManager is a best-effort complement to foreground retries.
  }
}
