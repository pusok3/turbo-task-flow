import {
  createContext,
  PropsWithChildren,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from 'react';

import {
  cancelUpdateDownload,
  checkForUpdate,
  downloadAndInstallUpdate,
  getInstalledVersion,
  type InstallProgress,
  type UpdateCheckResult,
} from '@/lib/apkUpdater';
import { UpdateServiceError } from '@/lib/googleDriveUpdates';

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'latest'
  | 'available'
  | 'downloading'
  | 'verifying'
  | 'ready'
  | 'failed'
  | 'older'
  | 'cancelled';

type UpdateContextValue = {
  installed: ReturnType<typeof getInstalledVersion>;
  available: UpdateCheckResult | null;
  status: UpdateStatus;
  error: string | null;
  progress: number;
  checkForUpdates: () => Promise<void>;
  installUpdate: () => Promise<void>;
  cancelDownload: () => Promise<void>;
};

const UpdateContext = createContext<UpdateContextValue | null>(null);

function messageFor(error: unknown): string {
  if (error instanceof UpdateServiceError) return error.message;
  return error instanceof Error ? error.message : 'The update check failed.';
}

export function UpdatesProvider({ children }: PropsWithChildren) {
  const [installed, setInstalled] = useState(() => getInstalledVersion());
  const [available, setAvailable] = useState<UpdateCheckResult | null>(null);
  const [status, setStatus] = useState<UpdateStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const checkInFlight = useRef(false);
  const installInFlight = useRef(false);

  const check = useCallback(async () => {
    if (checkInFlight.current || installInFlight.current) return;
    checkInFlight.current = true;
    setStatus('checking');
    setError(null);
    setProgress(0);
    try {
      const result = await checkForUpdate();
      setInstalled(result.installed);
      if (result.comparison === 'newer') {
        setAvailable(result);
        setStatus('available');
      } else {
        setAvailable(null);
        setStatus(result.comparison === 'same' ? 'latest' : 'older');
      }
    } catch (checkError) {
      setAvailable(null);
      setStatus('failed');
      setError(messageFor(checkError));
    } finally {
      checkInFlight.current = false;
    }
  }, []);

  const installUpdate = useCallback(async () => {
    if (!available || installInFlight.current || checkInFlight.current) return;
    installInFlight.current = true;
    setError(null);
    setProgress(0);
    const onProgress = (next: InstallProgress) => {
      setProgress(next.percent);
      if (next.phase === 'downloading') setStatus('downloading');
      else if (next.phase === 'verifying') setStatus('verifying');
      else setStatus('ready');
    };
    try {
      await downloadAndInstallUpdate(available.manifest, available.folderUrl, onProgress);
      setStatus('ready');
      setProgress(100);
    } catch (installError) {
      if (installError instanceof UpdateServiceError && installError.code === 'cancelled') {
        setStatus('cancelled');
        setError(null);
      } else {
        setStatus('failed');
        setError(messageFor(installError));
      }
    } finally {
      installInFlight.current = false;
    }
  }, [available]);

  const cancelDownload = useCallback(async () => {
    await cancelUpdateDownload();
  }, []);

  const value = useMemo<UpdateContextValue>(
    () => ({
      installed,
      available,
      status,
      error,
      progress,
      checkForUpdates: check,
      installUpdate,
      cancelDownload,
    }),
    [installed, available, status, error, progress, check, installUpdate, cancelDownload],
  );

  return <UpdateContext.Provider value={value}>{children}</UpdateContext.Provider>;
}

export function useUpdates(): UpdateContextValue {
  const context = useContext(UpdateContext);
  if (!context) throw new Error('useUpdates must be used inside UpdatesProvider.');
  return context;
}
