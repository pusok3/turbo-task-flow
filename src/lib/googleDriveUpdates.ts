import {
  GOOGLE_DRIVE_API_KEY,
  RELEASE_FOLDER_CONFIGURED,
  isEmbeddedGoogleDriveAuthConfigured,
} from '@/config';
import {
  GoogleAuthError,
  getGoogleAccessToken,
  invalidateAccessToken,
} from '@/lib/googleAuth';

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const REQUEST_TIMEOUT_MS = 20_000;
const FOLDER_PATTERN = /^[A-Za-z0-9_-]{10,}$/;

export type DriveFile = {
  id: string;
  name: string;
  size: number | null;
  mimeType: string | null;
  modifiedTime: string | null;
};

export type UpdateErrorCode =
  | 'configuration'
  | 'network'
  | 'not_found'
  | 'permission'
  | 'invalid_response'
  | 'cancelled';

export class UpdateServiceError extends Error {
  code: UpdateErrorCode;

  constructor(code: UpdateErrorCode, message: string) {
    super(message);
    this.name = 'UpdateServiceError';
    this.code = code;
  }
}

function usingEmbeddedAuth(): boolean {
  return isEmbeddedGoogleDriveAuthConfigured();
}

function updateAuthError(error: unknown): UpdateServiceError {
  if (error instanceof UpdateServiceError) return error;
  if (error instanceof GoogleAuthError) {
    const code =
      error.code === 'network'
        ? 'network'
        : error.code === 'configuration'
          ? 'configuration'
          : 'permission';
    return new UpdateServiceError(code, error.message);
  }
  return new UpdateServiceError(
    'network',
    error instanceof Error ? error.message : 'Google authorization failed.',
  );
}

/**
 * Private builds use their embedded Drive authorization for update checks, so
 * the release folder can stay private. Public builds read the release folder
 * with the Drive API key instead. The public API key is never required when
 * embedded authorization is configured.
 */
export function isDriveApiConfigured(): boolean {
  return Boolean(RELEASE_FOLDER_CONFIGURED && (usingEmbeddedAuth() || GOOGLE_DRIVE_API_KEY));
}

function folderIdFromUrl(folderUrl: string): string {
  const match = folderUrl.match(/\/folders\/([A-Za-z0-9_-]+)\/?$/);
  const folderId = match?.[1] ?? '';
  if (!FOLDER_PATTERN.test(folderId)) {
    throw new UpdateServiceError(
      'configuration',
      'The Turbo Task Flow release folder is not configured in this build.',
    );
  }
  return folderId;
}

function ensureUpdateAuthConfigured(): void {
  if (!usingEmbeddedAuth() && !GOOGLE_DRIVE_API_KEY) {
    throw new UpdateServiceError(
      'configuration',
      'Update checks need the release folder plus the private-build Drive connection or a public Drive API key.',
    );
  }
}

async function networkFetch(
  url: string,
  init: RequestInit = {},
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch {
    if (controller.signal.aborted) {
      throw new UpdateServiceError('network', 'Google Drive took too long to respond.');
    }
    throw new UpdateServiceError(
      'network',
      "Couldn't reach Google Drive. Check your internet connection.",
    );
  } finally {
    clearTimeout(timeout);
  }
}

async function authorizedFetch(
  baseUrl: string,
  buildParams: () => URLSearchParams,
  init: RequestInit = {},
): Promise<Response> {
  ensureUpdateAuthConfigured();
  if (!usingEmbeddedAuth()) {
    const params = buildParams();
    params.set('key', GOOGLE_DRIVE_API_KEY);
    return networkFetch(`${baseUrl}?${params.toString()}`, init);
  }

  let token: string;
  try {
    token = await getGoogleAccessToken();
  } catch (error) {
    throw updateAuthError(error);
  }
  const run = async (accessToken: string): Promise<Response> => {
    const params = buildParams();
    return networkFetch(`${baseUrl}?${params.toString()}`, {
      ...init,
      headers: {
        ...(init.headers ?? {}),
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    });
  };
  let response = await run(token);
  if (response.status === 401) {
    await invalidateAccessToken(token).catch(() => undefined);
    try {
      token = await getGoogleAccessToken(true);
    } catch (error) {
      throw updateAuthError(error);
    }
    response = await run(token);
  }
  return response;
}

function responseError(status: number): UpdateServiceError {
  if (status === 401 || status === 403) {
    return new UpdateServiceError(
      'permission',
      usingEmbeddedAuth()
        ? 'Google Drive denied the private build access to the release folder. Check the build authorization and folder permissions.'
        : 'Google Drive denied access. Check that the release folder is shared as “Anyone with the link” and the API key is valid.',
    );
  }
  if (status === 404) {
    return new UpdateServiceError('not_found', 'The Google Drive folder or file was not found.');
  }
  return new UpdateServiceError('network', `Google Drive returned an error (HTTP ${status}).`);
}

export async function listDriveFiles(folderUrl: string, fileName: string): Promise<DriveFile[]> {
  const folderId = folderIdFromUrl(folderUrl);
  const escapedName = fileName.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const query = `name = '${escapedName}' and '${folderId}' in parents and trashed = false`;
  const buildParams = () =>
    new URLSearchParams({
      q: query,
      fields: 'files(id,name,size,mimeType,modifiedTime)',
      pageSize: '10',
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
    });
  const response = await authorizedFetch(`${DRIVE_API}/files`, buildParams);
  if (!response.ok) throw responseError(response.status);
  let payload: { files?: Record<string, unknown>[] };
  try {
    payload = (await response.json()) as typeof payload;
  } catch {
    throw new UpdateServiceError('invalid_response', 'Google Drive returned an invalid response.');
  }
  return (payload.files ?? [])
    .map((file) => ({
      id: String(file.id ?? ''),
      name: String(file.name ?? ''),
      size: file.size == null ? null : Number(file.size),
      mimeType: file.mimeType == null ? null : String(file.mimeType),
      modifiedTime: file.modifiedTime == null ? null : String(file.modifiedTime),
    }))
    .filter((file) => file.id && file.name === fileName);
}

export async function readDriveTextFile(folderUrl: string, fileName: string): Promise<string> {
  const files = await listDriveFiles(folderUrl, fileName);
  if (files.length === 0) {
    throw new UpdateServiceError(
      'not_found',
      `${fileName} was not found in the configured Google Drive release folder.`,
    );
  }
  if (files.length > 1) {
    throw new UpdateServiceError(
      'invalid_response',
      `There is more than one ${fileName} in the release folder. Keep only one.`,
    );
  }
  const response = await authorizedFetch(
    `${DRIVE_API}/files/${encodeURIComponent(files[0].id)}`,
    () =>
      new URLSearchParams({
        alt: 'media',
        supportsAllDrives: 'true',
      }),
  );
  if (!response.ok) throw responseError(response.status);
  return response.text();
}

export async function findDriveApk(
  folderUrl: string,
  fileName: string,
): Promise<{ file: DriveFile; downloadUrl: string; headers: Record<string, string> }> {
  const files = await listDriveFiles(folderUrl, fileName);
  if (files.length === 0) {
    throw new UpdateServiceError(
      'not_found',
      `${fileName} was not found in the configured Google Drive release folder.`,
    );
  }
  if (files.length > 1) {
    throw new UpdateServiceError(
      'invalid_response',
      `There is more than one ${fileName} in the release folder. Keep only one.`,
    );
  }
  const file = files[0];
  if (file.size == null || !Number.isFinite(file.size) || file.size <= 0) {
    throw new UpdateServiceError('invalid_response', 'Google Drive did not report a valid APK size.');
  }
  const params = new URLSearchParams({
    alt: 'media',
    supportsAllDrives: 'true',
  });
  const headers: Record<string, string> = {};
  if (usingEmbeddedAuth()) {
    try {
      headers.Authorization = `Bearer ${await getGoogleAccessToken()}`;
    } catch (error) {
      throw updateAuthError(error);
    }
  } else {
    ensureUpdateAuthConfigured();
    params.set('key', GOOGLE_DRIVE_API_KEY);
  }
  return {
    file,
    downloadUrl: `${DRIVE_API}/files/${encodeURIComponent(file.id)}?${params.toString()}`,
    headers,
  };
}
