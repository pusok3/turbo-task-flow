import { DRIVE_API_BASE, DRIVE_UPLOAD_BASE } from '@/config';
import { getGoogleAccessToken, invalidateAccessToken } from '@/lib/googleAuth';

const FOLDER_PATTERN = /^[A-Za-z0-9_-]{10,}$/;
const DRIVE_FILE_FIELDS =
  'id,name,mimeType,modifiedTime,md5Checksum,version,size,appProperties,trashed';
const REQUEST_TIMEOUT_MS = 45_000;
const UPLOAD_TIMEOUT_MS = 90_000;

export type DriveErrorCode =
  | 'auth'
  | 'permission'
  | 'not_found'
  | 'network'
  | 'invalid'
  | 'rate_limit';

export class DriveError extends Error {
  code: DriveErrorCode;

  constructor(code: DriveErrorCode, message: string) {
    super(message);
    this.name = 'DriveError';
    this.code = code;
  }
}

export type DriveFileSummary = {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime: string | null;
  md5Checksum: string | null;
  version: string | null;
  size: number | null;
  appProperties: Record<string, string> | null;
};

type AuthorizedOptions = {
  timeoutMs?: number;
};

function escapeQueryValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function parseDriveFile(value: Record<string, unknown>): DriveFileSummary {
  const appProperties =
    value.appProperties && typeof value.appProperties === 'object'
      ? (value.appProperties as Record<string, unknown>)
      : null;
  return {
    id: String(value.id ?? ''),
    name: String(value.name ?? ''),
    mimeType: String(value.mimeType ?? ''),
    modifiedTime: value.modifiedTime == null ? null : String(value.modifiedTime),
    md5Checksum: value.md5Checksum == null ? null : String(value.md5Checksum),
    version: value.version == null ? null : String(value.version),
    size: value.size == null ? null : Number(value.size),
    appProperties: appProperties
      ? Object.fromEntries(
          Object.entries(appProperties).map(([key, entry]) => [key, String(entry)]),
        )
      : null,
  };
}

async function responseError(response: Response): Promise<DriveError> {
  let apiMessage = '';
  let reasons: string[] = [];
  try {
    const payload = (await response.json()) as {
      error?: { message?: string; errors?: { reason?: string }[] };
    };
    apiMessage = payload.error?.message ?? '';
    reasons = (payload.error?.errors ?? [])
      .map((entry) => entry.reason ?? '')
      .filter(Boolean);
  } catch {
    // Status alone is enough when Google does not return JSON.
  }
  if (response.status === 401) {
    return new DriveError(
      'auth',
      'Google sign-in expired. Open Settings → Google Drive sync and reconnect.',
    );
  }
  if (response.status === 403) {
    if (reasons.includes('rateLimitExceeded') || reasons.includes('userRateLimitExceeded')) {
      return new DriveError(
        'rate_limit',
        'Google Drive asked the app to slow down. Try again in a moment.',
      );
    }
    return new DriveError(
      'permission',
      'Google Drive denied access. Check that this Google account can edit the configured Turbo Task Flow data folder.',
    );
  }
  if (response.status === 404) {
    return new DriveError('not_found', 'The Google Drive file or folder was not found.');
  }
  if (response.status === 429) {
    return new DriveError(
      'rate_limit',
      'Google Drive asked the app to slow down. Try again in a moment.',
    );
  }
  return new DriveError(
    'network',
    `Google Drive returned an error (HTTP ${response.status})${apiMessage ? `: ${apiMessage}` : '.'}`,
  );
}

async function authorizedFetch(
  url: string,
  init: RequestInit = {},
  options: AuthorizedOptions = {},
): Promise<Response> {
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  let token = await getGoogleAccessToken();
  const run = async (accessToken: string): Promise<Response> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, {
        ...init,
        headers: {
          ...(init.headers ?? {}),
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        },
        signal: controller.signal,
      });
    } catch {
      if (controller.signal.aborted) {
        throw new DriveError('network', 'Google Drive took too long to respond.');
      }
      throw new DriveError(
        'network',
        "Couldn't reach Google Drive. Check your internet connection.",
      );
    } finally {
      clearTimeout(timer);
    }
  };

  let response = await run(token);
  if (response.status === 401) {
    await invalidateAccessToken(token);
    token = await getGoogleAccessToken(true);
    response = await run(token);
  }
  if (!response.ok) throw await responseError(response);
  return response;
}

function checkFolderId(folderId: string): string {
  if (!FOLDER_PATTERN.test(folderId.trim())) {
    throw new DriveError('invalid', 'The Google Drive data folder ID is invalid.');
  }
  return folderId.trim();
}

export async function listDriveFolderFiles(folderId: string): Promise<DriveFileSummary[]> {
  const parentId = checkFolderId(folderId);
  const files: DriveFileSummary[] = [];
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({
      q: `'${escapeQueryValue(parentId)}' in parents and trashed = false`,
      fields: `nextPageToken,files(${DRIVE_FILE_FIELDS})`,
      pageSize: '1000',
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
    });
    if (pageToken) params.set('pageToken', pageToken);
    const response = await authorizedFetch(`${DRIVE_API_BASE}/files?${params.toString()}`);
    let payload: { files?: Record<string, unknown>[]; nextPageToken?: string };
    try {
      payload = (await response.json()) as typeof payload;
    } catch {
      throw new DriveError('invalid', 'Google Drive returned an invalid file listing.');
    }
    for (const entry of payload.files ?? []) {
      const file = parseDriveFile(entry);
      if (file.id && file.name) files.push(file);
    }
    pageToken = payload.nextPageToken;
  } while (pageToken);
  return files;
}

export async function readDriveTextFile(fileId: string): Promise<string> {
  const params = new URLSearchParams({ alt: 'media', supportsAllDrives: 'true' });
  const response = await authorizedFetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?${params.toString()}`,
    {},
    { timeoutMs: UPLOAD_TIMEOUT_MS },
  );
  return response.text();
}

function randomBoundary(): string {
  return `turbo-task-flow-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function multipartBody(metadata: Record<string, unknown>, content: string, boundary: string): string {
  return [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metadata),
    `--${boundary}`,
    'Content-Type: application/json',
    '',
    content,
    `--${boundary}--`,
    '',
  ].join('\r\n');
}

async function uploadJson(input: {
  fileId?: string;
  folderId: string;
  name: string;
  content: string;
  appProperties?: Record<string, string>;
}): Promise<DriveFileSummary> {
  const folderId = checkFolderId(input.folderId);
  const boundary = randomBoundary();
  const metadata: Record<string, unknown> = {
    name: input.name,
    mimeType: 'application/json',
    appProperties: input.appProperties ?? undefined,
  };
  if (!input.fileId) metadata.parents = [folderId];
  const params = new URLSearchParams({
    uploadType: 'multipart',
    supportsAllDrives: 'true',
    fields: DRIVE_FILE_FIELDS,
  });
  const endpoint = input.fileId
    ? `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(input.fileId)}`
    : `${DRIVE_UPLOAD_BASE}/files`;
  const response = await authorizedFetch(
    `${endpoint}?${params.toString()}`,
    {
      method: input.fileId ? 'PATCH' : 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body: multipartBody(metadata, input.content, boundary),
    },
    { timeoutMs: UPLOAD_TIMEOUT_MS },
  );
  let payload: Record<string, unknown>;
  try {
    payload = (await response.json()) as Record<string, unknown>;
  } catch {
    throw new DriveError('invalid', 'Google Drive returned an invalid upload response.');
  }
  return parseDriveFile(payload);
}

export async function createDriveJsonFile(input: {
  folderId: string;
  name: string;
  content: string;
  appProperties?: Record<string, string>;
}): Promise<DriveFileSummary> {
  return uploadJson(input);
}

export async function updateDriveJsonFile(input: {
  fileId: string;
  folderId: string;
  name: string;
  content: string;
  appProperties?: Record<string, string>;
}): Promise<DriveFileSummary> {
  return uploadJson(input);
}

export function driveFileFingerprint(file: DriveFileSummary): string {
  if (file.md5Checksum) return `md5:${file.md5Checksum}`;
  if (file.version) return `v:${file.version}`;
  return `t:${file.modifiedTime ?? 'unknown'}`;
}
