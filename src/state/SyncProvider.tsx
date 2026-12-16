import { useNetInfo } from '@react-native-community/netinfo';
import {
  createContext,
  PropsWithChildren,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState } from 'react-native';

import { DATA_FOLDER_CONFIGURED } from '@/config';
import { getPendingCounts } from '@/db/queries';
import {
  LAST_PULL_AT_KEY,
  SYNC_RETRY_ATTEMPTS_KEY,
  SYNC_RETRY_AT_KEY,
  getLastSyncAt,
  getLastSyncError,
  getSetting,
  setLastSyncAt as persistLastSyncAt,
  setLastSyncError,
  setSetting,
} from '@/db/settings';
import { getLatestSyncBackup, restoreSyncBackup } from '@/db/syncStore';
import type { DataUpdatePlan } from '@/domain/dataSyncPlan';
import type { EntityType } from '@/domain/models';
import { syncRetryDelayMs } from '@/domain/syncRetry';
import {
  applyDataUpdatePlan,
  checkDataUpdates,
  pushLocalChanges,
  resolveConflictKeepLocal,
  resolveConflictUseRemote as resolveRemoteConflict,
  type PullApplySummary,
} from '@/lib/dataSync';
import { notifyDataChanged, subscribeDataChanged } from '@/lib/syncEvents';
import { useApp } from '@/state/AppProvider';

export type PendingCounts = {
  outbox: number;
  conflicts: number;
  dirty: number;
};

type SyncContextValue = {
  syncing: boolean;
  applyingRemote: boolean;
  offline: boolean;
  canSync: boolean;
  /** Human-readable reason why sync cannot currently run, or null. */
  syncBlockedReason: string | null;
  lastSyncAt: string | null;
  error: string | null;
  pending: PendingCounts;
  pullPlan: DataUpdatePlan | null;
  pullChecking: boolean;
  pullError: string | null;
  requestPush: () => void;
  refreshSyncStatus: () => Promise<PendingCounts>;
  checkForDataUpdates: () => Promise<DataUpdatePlan>;
  applyPullPlan: () => Promise<PullApplySummary>;
  clearPullPlan: () => void;
  resolveConflictKeepLocal: (entityType: EntityType, entityId: string) => Promise<void>;
  resolveConflictUseRemote: (
    entityType: EntityType,
    entityId: string,
  ) => Promise<{ applied: boolean; removed: boolean }>;
  restoreLatestBackup: () => Promise<void>;
};

const SyncContext = createContext<SyncContextValue | null>(null);
const EMPTY_PENDING: PendingCounts = { outbox: 0, conflicts: 0, dirty: 0 };
const DEBOUNCE_MS = 1200;

function messageFor(error: unknown): string {
  return error instanceof Error ? error.message : 'Data synchronization failed.';
}

export function SyncProvider({ children }: PropsWithChildren) {
  const { account, authConfigured } = useApp();
  const netInfo = useNetInfo();
  const [syncing, setSyncing] = useState(false);
  const [applyingRemote, setApplyingRemote] = useState(false);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingCounts>(EMPTY_PENDING);
  const [pullPlan, setPullPlan] = useState<DataUpdatePlan | null>(null);
  const [pullChecking, setPullChecking] = useState(false);
  const [pullError, setPullError] = useState<string | null>(null);
  const [retryAt, setRetryAt] = useState<number | null>(null);
  const [startupLoaded, setStartupLoaded] = useState(false);

  const pushInFlight = useRef(false);
  const pushAgain = useRef(false);
  const retryAttempts = useRef(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastForegroundCheck = useRef(0);
  const startupPushHandled = useRef(false);
  const runPushRef = useRef<() => Promise<void>>(async () => undefined);
  const requestPushRef = useRef<() => void>(() => undefined);

  const offline =
    netInfo.isConnected === false || netInfo.isInternetReachable === false;

  let syncBlockedReason: string | null = null;
  if (!DATA_FOLDER_CONFIGURED) {
    syncBlockedReason =
      'Google Drive data sync is not configured in this build. It needs a dedicated Turbo Task Flow data folder at build time.';
  } else if (!authConfigured) {
    syncBlockedReason =
      'Google Drive sign-in is not configured in this build. It needs a public Web OAuth client ID at build time.';
  } else if (!account) {
    syncBlockedReason = 'Google Drive is not connected. Connect it below to sync your workflows.';
  } else if (account.needsDriveAccess) {
    syncBlockedReason =
      'Google Drive access was not granted. Connect Google Drive again and allow Drive access.';
  } else if (offline) {
    syncBlockedReason = "You're offline. Changes stay queued on this device and sync automatically later.";
  }
  const canSync = syncBlockedReason === null;
  const canPush = canSync;

  const clearRetryTimer = useCallback(() => {
    if (retryTimer.current) {
      clearTimeout(retryTimer.current);
      retryTimer.current = null;
    }
  }, []);

  const clearRetryState = useCallback(async () => {
    clearRetryTimer();
    retryAttempts.current = 0;
    setRetryAt(null);
    await Promise.all([
      setSetting(SYNC_RETRY_ATTEMPTS_KEY, '0'),
      setSetting(SYNC_RETRY_AT_KEY, ''),
    ]);
  }, [clearRetryTimer]);

  const refreshSyncStatus = useCallback(async (): Promise<PendingCounts> => {
    const [nextLastSync, nextError, counts] = await Promise.all([
      getLastSyncAt(),
      getLastSyncError(),
      getPendingCounts(),
    ]);
    const showError = counts.outbox > 0 || counts.conflicts > 0 ? nextError : null;
    if (!showError && nextError) {
      await setLastSyncError(null).catch(() => undefined);
    }
    setLastSyncAt(nextLastSync);
    setError(showError);
    setPending(counts);
    return counts;
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const [attemptsText, retryText] = await Promise.all([
          getSetting(SYNC_RETRY_ATTEMPTS_KEY),
          getSetting(SYNC_RETRY_AT_KEY),
        ]);
        const attempts = Number(attemptsText);
        const at = Number(retryText);
        retryAttempts.current = Number.isFinite(attempts) && attempts > 0 ? attempts : 0;
        if (Number.isFinite(at) && at > 0) setRetryAt(at);
      } catch {
        // A malformed retry setting is treated as no pending retry.
      }
      await refreshSyncStatus().catch(() => undefined);
      setStartupLoaded(true);
    })().catch(() => setStartupLoaded(true));
  }, [refreshSyncStatus]);

  useEffect(() => {
    const unsubscribe = subscribeDataChanged((event) => {
      refreshSyncStatus().catch(() => undefined);
      if (!event.push) return;
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
      debounceTimer.current = setTimeout(() => {
        debounceTimer.current = null;
        requestPushRef.current();
      }, DEBOUNCE_MS);
    });
    return () => {
      unsubscribe();
      if (debounceTimer.current) {
        clearTimeout(debounceTimer.current);
        debounceTimer.current = null;
      }
    };
  }, [refreshSyncStatus]);

  const runPush = useCallback(async () => {
    if (!canPush || pushInFlight.current) return;
    pushInFlight.current = true;
    clearRetryTimer();
    setSyncing(true);
    setError(null);
    let succeeded = false;
    try {
      await pushLocalChanges();
      succeeded = true;
      const at = new Date().toISOString();
      await Promise.all([
        persistLastSyncAt(at),
        setLastSyncError(null),
        clearRetryState(),
      ]);
      setLastSyncAt(at);
      setError(null);
    } catch (pushError) {
      const message = messageFor(pushError);
      const attempt = retryAttempts.current + 1;
      retryAttempts.current = attempt;
      const nextAt = Date.now() + syncRetryDelayMs(attempt);
      setRetryAt(nextAt);
      await Promise.all([
        setSetting(SYNC_RETRY_ATTEMPTS_KEY, String(attempt)),
        setSetting(SYNC_RETRY_AT_KEY, String(nextAt)),
        setLastSyncError(message),
      ]).catch(() => undefined);
      setError(message);
    } finally {
      pushInFlight.current = false;
      setSyncing(false);
      await refreshSyncStatus().catch(() => undefined);
    }

    if (succeeded && pushAgain.current) {
      pushAgain.current = false;
      runPushRef.current().catch(() => undefined);
    } else if (!succeeded) {
      pushAgain.current = false;
    }
  }, [canPush, clearRetryState, clearRetryTimer, refreshSyncStatus]);

  useEffect(() => {
    runPushRef.current = runPush;
  }, [runPush]);

  const requestPush = useCallback(() => {
    if (!canPush) return;
    if (pushInFlight.current) {
      pushAgain.current = true;
      return;
    }
    if (retryAt && Date.now() < retryAt) return; // retry timer effect below fires later
    runPush().catch(() => undefined);
  }, [canPush, retryAt, runPush]);

  useEffect(() => {
    requestPushRef.current = requestPush;
  }, [requestPush]);

  // Retry timer for backoff.
  useEffect(() => {
    if (!retryAt || !canPush) return;
    const remaining = retryAt - Date.now();
    if (remaining <= 0) {
      requestPush();
      return;
    }
    clearRetryTimer();
    retryTimer.current = setTimeout(() => {
      retryTimer.current = null;
      requestPushRef.current();
    }, remaining + 50);
    return clearRetryTimer;
  }, [canPush, clearRetryTimer, requestPush, retryAt]);

  // Persisted queue from a previous process gets one immediate attempt at
  // startup. Later writes use the debounce timer so rapid edits coalesce.
  useEffect(() => {
    if (!startupLoaded || !canPush || startupPushHandled.current) return;
    startupPushHandled.current = true;
    if (pending.outbox === 0) return;
    if (retryAt && Date.now() < retryAt) return;
    requestPushRef.current();
  }, [canPush, pending.outbox, retryAt, startupLoaded]);

  const previousCanPush = useRef(canPush);
  useEffect(() => {
    const wasCanPush = previousCanPush.current;
    previousCanPush.current = canPush;
    if (!wasCanPush && canPush) {
      clearRetryState()
        .then(() => requestPushRef.current())
        .catch(() => undefined);
    }
  }, [canPush, clearRetryState]);

  useEffect(() => {
    if (!canPush) return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      const now = Date.now();
      if (now - lastForegroundCheck.current < 60_000) return;
      lastForegroundCheck.current = now;
      requestPushRef.current();
    });
    return () => subscription.remove();
  }, [canPush]);

  const checkForUpdatesNow = useCallback(async (): Promise<DataUpdatePlan> => {
    if (pullChecking) throw new Error('A data update check is already running.');
    if (syncBlockedReason) throw new Error(syncBlockedReason);
    setPullChecking(true);
    setPullError(null);
    setPullPlan(null);
    try {
      const plan = await checkDataUpdates();
      setPullPlan(plan);
      return plan;
    } catch (checkError) {
      const message = messageFor(checkError);
      setPullError(message);
      throw checkError;
    } finally {
      setPullChecking(false);
    }
  }, [pullChecking, syncBlockedReason]);

  const applyPullPlan = useCallback(async (): Promise<PullApplySummary> => {
    if (!pullPlan || applyingRemote) {
      throw new Error('There are no Drive updates to apply.');
    }
    if (syncBlockedReason) throw new Error(syncBlockedReason);
    setApplyingRemote(true);
    setPullError(null);
    try {
      const result = await applyDataUpdatePlan(pullPlan);
      const at = new Date().toISOString();
      await Promise.all([
        persistLastSyncAt(at),
        setSetting(LAST_PULL_AT_KEY, at),
        setLastSyncError(null),
      ]).catch(() => undefined);
      setLastSyncAt(at);
      setPullPlan(null);
      notifyDataChanged({ push: false });
      await refreshSyncStatus().catch(() => undefined);
      return result;
    } catch (applyError) {
      const message = messageFor(applyError);
      setPullError(message);
      throw applyError;
    } finally {
      setApplyingRemote(false);
    }
  }, [applyingRemote, pullPlan, refreshSyncStatus, syncBlockedReason]);

  const clearPullPlan = useCallback(() => {
    setPullPlan(null);
    setPullError(null);
  }, []);

  const resolveKeepLocal = useCallback(
    async (entityType: EntityType, entityId: string): Promise<void> => {
      const message = syncBlockedReason;
      if (message) throw new Error(message);
      await resolveConflictKeepLocal(entityType, entityId);
      notifyDataChanged({ push: true });
      await refreshSyncStatus().catch(() => undefined);
    },
    [refreshSyncStatus, syncBlockedReason],
  );

  const resolveUseRemote = useCallback(
    async (
      entityType: EntityType,
      entityId: string,
    ): Promise<{ applied: boolean; removed: boolean }> => {
      const message = syncBlockedReason;
      if (message) throw new Error(message);
      const result = await resolveRemoteConflict(entityType, entityId);
      notifyDataChanged({ push: false });
      await refreshSyncStatus().catch(() => undefined);
      return result;
    },
    [refreshSyncStatus, syncBlockedReason],
  );

  const restoreLatestBackup = useCallback(async (): Promise<void> => {
    const backup = await getLatestSyncBackup();
    if (!backup) throw new Error('There is no pull backup to restore.');
    await restoreSyncBackup(backup.id);
    setPullPlan(null);
    setPullError(null);
    notifyDataChanged({ push: true });
    await refreshSyncStatus().catch(() => undefined);
  }, [refreshSyncStatus]);

  const value = useMemo<SyncContextValue>(
    () => ({
      syncing,
      applyingRemote,
      offline,
      canSync,
      syncBlockedReason,
      lastSyncAt,
      error,
      pending,
      pullPlan,
      pullChecking,
      pullError,
      requestPush,
      refreshSyncStatus,
      checkForDataUpdates: checkForUpdatesNow,
      applyPullPlan,
      clearPullPlan,
      resolveConflictKeepLocal: resolveKeepLocal,
      resolveConflictUseRemote: resolveUseRemote,
      restoreLatestBackup,
    }),
    [
      syncing,
      applyingRemote,
      offline,
      canSync,
      syncBlockedReason,
      lastSyncAt,
      error,
      pending,
      pullPlan,
      pullChecking,
      pullError,
      requestPush,
      refreshSyncStatus,
      checkForUpdatesNow,
      applyPullPlan,
      clearPullPlan,
      resolveKeepLocal,
      resolveUseRemote,
      restoreLatestBackup,
    ],
  );

  return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>;
}

export function useSync(): SyncContextValue {
  const context = useContext(SyncContext);
  if (!context) throw new Error('useSync must be used inside SyncProvider.');
  return context;
}
