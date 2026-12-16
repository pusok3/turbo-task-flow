import * as ImagePicker from 'expo-image-picker';

import { saveAttachment } from '@/db/workflows';
import type { Attachment } from '@/domain/models';
import { MAX_ATTACHMENT_BASE64_CHARS } from '@/domain/remoteRecords';
import { detectMimeType, persistAttachmentFile } from '@/lib/attachmentFiles';
import { newId } from '@/lib/id';
import { sha256Hex } from '@/lib/sha256';
import { notifyDataChanged } from '@/lib/syncEvents';

/**
 * Picks a photo, compresses it, deduplicates by content hash and stores a local
 * copy. Returns null when the user cancels the picker.
 */
export async function pickPhotoAttachment(): Promise<Attachment | null> {
  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) {
    throw new Error('Photo access was not granted. Allow it in Android settings to add a photo.');
  }
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsEditing: true,
    aspect: [1, 1],
    quality: 0.55,
    base64: true,
    exif: false,
  });
  if (result.canceled) return null;
  const asset = result.assets[0];
  const base64 = asset?.base64?.trim() ?? '';
  if (!base64) throw new Error('That photo could not be read.');
  if (base64.length > MAX_ATTACHMENT_BASE64_CHARS) {
    throw new Error('That photo is too large. Pick a smaller image.');
  }
  const mimeType = detectMimeType(base64, asset.mimeType);
  const contentHash = sha256Hex(base64);
  const file = await persistAttachmentFile({ dataBase64: base64, mimeType, contentHash });
  const saved = await saveAttachment({
    id: newId(),
    contentHash,
    mimeType,
    localPath: file.localPath,
    dataBase64: base64,
    size: file.size,
  });
  notifyDataChanged({ push: true });
  return saved;
}
