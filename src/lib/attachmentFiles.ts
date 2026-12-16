import { Directory, File, Paths } from 'expo-file-system';

const EXTENSION_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

export function detectMimeType(base64: string, fallback: string | null | undefined): string {
  if (base64.startsWith('/9j/')) return 'image/jpeg';
  if (base64.startsWith('iVBOR')) return 'image/png';
  if (base64.startsWith('UklGR')) return 'image/webp';
  if (base64.startsWith('R0lGOD')) return 'image/gif';
  const normalized = fallback?.toLowerCase();
  if (normalized && EXTENSION_BY_MIME[normalized]) {
    return normalized === 'image/jpg' ? 'image/jpeg' : normalized;
  }
  return 'image/jpeg';
}

function extensionFor(mimeType: string): string {
  return EXTENSION_BY_MIME[mimeType.toLowerCase()] ?? 'jpg';
}

function attachmentDirectory(): Directory {
  const directory = new Directory(Paths.document, 'attachments');
  if (!directory.exists) directory.create({ intermediates: true, overwrite: true });
  return directory;
}

/**
 * Writes the compressed image bytes to the app's private, durable storage.
 * Remote records reference attachments by stable ID and content hash, never by
 * a device-specific path.
 */
export async function persistAttachmentFile(input: {
  dataBase64: string;
  mimeType: string;
  contentHash: string;
}): Promise<{ localPath: string; size: number }> {
  const mimeType = detectMimeType(input.dataBase64, input.mimeType);
  const file = new File(
    attachmentDirectory(),
    `${input.contentHash}-${extensionFor(mimeType)}`,
  );
  if (!file.exists) {
    file.create({ intermediates: true, overwrite: true });
    await file.write(input.dataBase64, { encoding: 'base64' });
  }
  const size = Math.floor((input.dataBase64.length * 3) / 4);
  return { localPath: file.uri, size };
}
