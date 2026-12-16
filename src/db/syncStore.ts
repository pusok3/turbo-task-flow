import { getDatabase } from '@/db/client';
import type { SqlDriver, SqlValue } from '@/db/driver';
import type { AttachmentRow } from '@/db/mappers';
import { enqueueEntity, removeOutboxEntry } from '@/db/outbox';
import type {
  Attachment,
  Category,
  EntityType,
  InstanceStep,
  TaskInstance,
  Template,
  TemplateStep,
} from '@/domain/models';
import {
  attachmentToRemote,
  categoryToRemote,
  instanceStepToRemote,
  instanceToRemote,
  recordContentHash,
  templateStepToRemote,
  templateToRemote,
  type RemoteRecord,
} from '@/domain/remoteRecords';

export const SYNC_TABLES: Record<EntityType, string> = {
  category: 'categories',
  template: 'templates',
  template_step: 'template_steps',
  instance: 'task_instances',
  instance_step: 'instance_steps',
  attachment: 'attachments',
};

const TABLE_ORDER: readonly EntityType[] = [
  'category',
  'template',
  'template_step',
  'instance',
  'instance_step',
  'attachment',
];

const BACKUP_TABLES = [
  'categories',
  'templates',
  'template_steps',
  'task_instances',
  'instance_steps',
  'attachments',
] as const;

type SyncMetaRow = {
  revision: number;
  dirty: number;
  deleted_at: string | null;
  base_revision: number;
  base_hash: string | null;
  remote_file_id: string | null;
  remote_fingerprint: string | null;
};

export type UploadedRemoteMeta = {
  remoteFileId: string;
  remoteFingerprint: string | null;
};

async function getSyncMetaRow(
  db: SqlDriver,
  entityType: EntityType,
  entityId: string,
): Promise<SyncMetaRow | null> {
  return db.getFirstAsync<SyncMetaRow>(
    `SELECT revision, dirty, deleted_at, base_revision, base_hash, remote_file_id,
            remote_fingerprint
     FROM ${SYNC_TABLES[entityType]} WHERE id = ?`,
    entityId,
  );
}

/**
 * Records a successful upload. If the user edited the record again while the
 * upload was in flight, the newer local revision stays dirty and queued.
 */
export async function applyUploadSucceeded(input: {
  entityType: EntityType;
  entityId: string;
  uploadedRevision: number;
  uploadedHash: string;
  remote: UploadedRemoteMeta;
  syncedAt: string;
}): Promise<'cleared' | 'advanced' | 'missing'> {
  const db = await getDatabase();
  let outcome: 'cleared' | 'advanced' | 'missing' = 'missing';
  await db.withTransactionAsync(async () => {
    const row = await getSyncMetaRow(db, input.entityType, input.entityId);
    if (!row) return;
    const currentRevision = Number(row.revision);
    const sameRevision = currentRevision === input.uploadedRevision;
    await db.runAsync(
      `UPDATE ${SYNC_TABLES[input.entityType]}
       SET remote_file_id = ?, remote_fingerprint = ?, base_revision = ?, base_hash = ?,
           synced_at = ?, dirty = ?
       WHERE id = ?`,
      input.remote.remoteFileId,
      input.remote.remoteFingerprint,
      input.uploadedRevision,
      input.uploadedHash,
      input.syncedAt,
      sameRevision ? 0 : 1,
      input.entityId,
    );
    if (sameRevision) {
      await removeOutboxEntry(db, input.entityType, input.entityId);
      outcome = 'cleared';
    } else {
      outcome = 'advanced';
    }
  });
  return outcome;
}

/** Records a failed push attempt without dropping the queued operation. */
export async function markOutboxFailure(
  entityType: EntityType,
  entityId: string,
  message: string,
): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `UPDATE outbox
     SET attempts = attempts + 1, last_error = ?, updated_at = updated_at
     WHERE entity_type = ? AND entity_id = ?`,
    message.slice(0, 500),
    entityType,
    entityId,
  );
}

/** Removes a stale outbox operation without touching local data. */
export async function discardOutboxEntry(
  entityType: EntityType,
  entityId: string,
): Promise<void> {
  const db = await getDatabase();
  await removeOutboxEntry(db, entityType, entityId);
}

export async function recordSyncConflict(input: {
  entityType: EntityType;
  entityId: string;
  entityLabel: string;
  localRevision: number;
  localHash: string | null;
  remoteRevision: number | null;
  remoteHash: string | null;
  remoteFileId: string | null;
  remotePayload: string | null;
  detectedAt: string;
}): Promise<void> {
  const db = await getDatabase();
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT INTO sync_conflicts (
         entity_type, entity_id, entity_label, local_revision, local_hash,
         remote_revision, remote_hash, remote_file_id, remote_payload, detected_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(entity_type, entity_id) DO UPDATE SET
         entity_label = excluded.entity_label,
         local_revision = excluded.local_revision,
         local_hash = excluded.local_hash,
         remote_revision = excluded.remote_revision,
         remote_hash = excluded.remote_hash,
         remote_file_id = excluded.remote_file_id,
         remote_payload = excluded.remote_payload,
         detected_at = excluded.detected_at`,
      input.entityType,
      input.entityId,
      input.entityLabel,
      input.localRevision,
      input.localHash,
      input.remoteRevision,
      input.remoteHash,
      input.remoteFileId,
      input.remotePayload,
      input.detectedAt,
    );
    await removeOutboxEntry(db, input.entityType, input.entityId);
  });
}

export async function clearSyncConflict(
  entityType: EntityType,
  entityId: string,
): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    'DELETE FROM sync_conflicts WHERE entity_type = ? AND entity_id = ?',
    entityType,
    entityId,
  );
}

/**
 * Branch from the current remote version for an explicit "Keep local" conflict
 * decision. The next push safely overwrites the remote copy with local data.
 */
export async function prepareLocalOverride(input: {
  entityType: EntityType;
  entityId: string;
  remote: {
    revision: number;
    hash: string;
    remoteFileId: string;
    remoteFingerprint: string | null;
  } | null;
  now: string;
}): Promise<void> {
  const db = await getDatabase();
  await db.withTransactionAsync(async () => {
    const row = await getSyncMetaRow(db, input.entityType, input.entityId);
    if (!row) throw new Error('The local record no longer exists.');
    const nextRevision =
      Math.max(Number(row.revision), input.remote?.revision ?? 0) + 1;
    await db.runAsync(
      `UPDATE ${SYNC_TABLES[input.entityType]}
       SET revision = ?, updated_at = ?, base_revision = ?, base_hash = ?,
           remote_file_id = ?, remote_fingerprint = ?, dirty = 1
       WHERE id = ?`,
      nextRevision,
      input.now,
      input.remote?.revision ?? 0,
      input.remote?.hash ?? null,
      input.remote?.remoteFileId ?? null,
      input.remote?.remoteFingerprint ?? null,
      input.entityId,
    );
    await db.runAsync(
      'DELETE FROM sync_conflicts WHERE entity_type = ? AND entity_id = ?',
      input.entityType,
      input.entityId,
    );
    await enqueueEntity(db, input.entityType, input.entityId, input.now);
  });
}

/**
 * Applies a validated remote record. Must be called inside a transaction. When
 * skipIfDirty is true, a record with unsynced local edits is left untouched.
 */
export async function applyRemoteRecordInTransaction(
  db: SqlDriver,
  record: RemoteRecord,
  options: {
    remoteFileId: string;
    remoteFingerprint: string | null;
    now: string;
    skipIfDirty: boolean;
    attachmentLocalPath?: string | null;
  },
): Promise<'applied' | 'skipped'> {
  const existing = await getSyncMetaRow(db, record.entityType, record.id);
  if (options.skipIfDirty && existing && Number(existing.dirty) === 1) {
    return 'skipped';
  }
  const baseHash = recordContentHash(record);
  const common = {
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    deletedAt: record.deletedAt,
    revision: record.revision,
    remoteFileId: options.remoteFileId,
    remoteFingerprint: options.remoteFingerprint,
    baseRevision: record.revision,
    baseHash,
    syncedAt: options.now,
  };

  switch (record.entityType) {
    case 'category':
      await upsertCategory(db, record, common);
      break;
    case 'template':
      await upsertTemplate(db, record, common);
      break;
    case 'template_step':
      await upsertTemplateStep(db, record, common);
      break;
    case 'instance':
      await upsertInstance(db, record, common);
      break;
    case 'instance_step':
      await upsertInstanceStep(db, record, common);
      break;
    case 'attachment': {
      const existingAttachment = await db.getFirstAsync<AttachmentRow>(
        'SELECT * FROM attachments WHERE id = ?',
        record.id,
      );
      const localPath =
        options.attachmentLocalPath ?? existingAttachment?.local_path ?? '';
      await upsertAttachment(db, record, common, localPath);
      break;
    }
  }

  await db.runAsync(
    'DELETE FROM outbox WHERE entity_type = ? AND entity_id = ?',
    record.entityType,
    record.id,
  );
  await db.runAsync(
    'DELETE FROM sync_conflicts WHERE entity_type = ? AND entity_id = ?',
    record.entityType,
    record.id,
  );
  return 'applied';
}

type CommonWrite = {
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  revision: number;
  remoteFileId: string | null;
  remoteFingerprint: string | null;
  baseRevision: number;
  baseHash: string | null;
  syncedAt: string;
};

async function upsertCategory(
  db: SqlDriver,
  record: Extract<RemoteRecord, { entityType: 'category' }>,
  common: CommonWrite,
): Promise<void> {
  await db.runAsync(
    `INSERT INTO categories (
       id, label, created_at, updated_at, deleted_at, revision, base_revision, base_hash,
       remote_file_id, remote_fingerprint, dirty, synced_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
     ON CONFLICT(id) DO UPDATE SET
       label = excluded.label, created_at = excluded.created_at, updated_at = excluded.updated_at,
       deleted_at = excluded.deleted_at, revision = excluded.revision,
       base_revision = excluded.base_revision, base_hash = excluded.base_hash,
       remote_file_id = excluded.remote_file_id,
       remote_fingerprint = excluded.remote_fingerprint, dirty = 0,
       synced_at = excluded.synced_at`,
    record.id,
    record.label,
    common.createdAt,
    common.updatedAt,
    common.deletedAt,
    common.revision,
    common.baseRevision,
    common.baseHash,
    common.remoteFileId,
    common.remoteFingerprint,
    common.syncedAt,
  );
}

async function upsertTemplate(
  db: SqlDriver,
  record: Extract<RemoteRecord, { entityType: 'template' }>,
  common: CommonWrite,
): Promise<void> {
  await db.runAsync(
    `INSERT INTO templates (
       id, title, category_id, cover_asset, custom_image_id, description, step_order,
       created_at, updated_at, deleted_at, revision, base_revision, base_hash,
       remote_file_id, remote_fingerprint, dirty, synced_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
     ON CONFLICT(id) DO UPDATE SET
       title = excluded.title, category_id = excluded.category_id,
       cover_asset = excluded.cover_asset, custom_image_id = excluded.custom_image_id,
       description = excluded.description, step_order = excluded.step_order,
       created_at = excluded.created_at, updated_at = excluded.updated_at,
       deleted_at = excluded.deleted_at, revision = excluded.revision,
       base_revision = excluded.base_revision, base_hash = excluded.base_hash,
       remote_file_id = excluded.remote_file_id,
       remote_fingerprint = excluded.remote_fingerprint, dirty = 0,
       synced_at = excluded.synced_at`,
    record.id,
    record.title,
    record.categoryId,
    record.coverAsset,
    record.customImageId,
    record.description,
    JSON.stringify(record.stepOrder),
    common.createdAt,
    common.updatedAt,
    common.deletedAt,
    common.revision,
    common.baseRevision,
    common.baseHash,
    common.remoteFileId,
    common.remoteFingerprint,
    common.syncedAt,
  );
}

async function upsertTemplateStep(
  db: SqlDriver,
  record: Extract<RemoteRecord, { entityType: 'template_step' }>,
  common: CommonWrite,
): Promise<void> {
  await db.runAsync(
    `INSERT INTO template_steps (
       id, template_id, parent_step_id, sort_order, title, notes, asset_key, custom_image_id,
       created_at, updated_at, deleted_at, revision, base_revision, base_hash,
       remote_file_id, remote_fingerprint, dirty, synced_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
     ON CONFLICT(id) DO UPDATE SET
       template_id = excluded.template_id,
       parent_step_id = excluded.parent_step_id, sort_order = excluded.sort_order,
       title = excluded.title, notes = excluded.notes, asset_key = excluded.asset_key,
       custom_image_id = excluded.custom_image_id, created_at = excluded.created_at,
       updated_at = excluded.updated_at, deleted_at = excluded.deleted_at,
       revision = excluded.revision, base_revision = excluded.base_revision,
       base_hash = excluded.base_hash, remote_file_id = excluded.remote_file_id,
       remote_fingerprint = excluded.remote_fingerprint, dirty = 0,
       synced_at = excluded.synced_at`,
    record.id,
    record.templateId,
    record.parentStepId,
    record.sortOrder,
    record.title,
    record.notes,
    record.assetKey,
    record.customImageId,
    common.createdAt,
    common.updatedAt,
    common.deletedAt,
    common.revision,
    common.baseRevision,
    common.baseHash,
    common.remoteFileId,
    common.remoteFingerprint,
    common.syncedAt,
  );
}

async function upsertInstance(
  db: SqlDriver,
  record: Extract<RemoteRecord, { entityType: 'instance' }>,
  common: CommonWrite,
): Promise<void> {
  await db.runAsync(
    `INSERT INTO task_instances (
       id, title, source_template_id, source_template_title, category_id, category_label,
       cover_asset, custom_image_id, description, snapshot_json, status, instance_note,
       completed_at, created_at, updated_at, deleted_at, revision, base_revision, base_hash,
       remote_file_id, remote_fingerprint, dirty, synced_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
     ON CONFLICT(id) DO UPDATE SET
       title = excluded.title, source_template_id = excluded.source_template_id,
       source_template_title = excluded.source_template_title,
       category_id = excluded.category_id, category_label = excluded.category_label,
       cover_asset = excluded.cover_asset, custom_image_id = excluded.custom_image_id,
       description = excluded.description, snapshot_json = excluded.snapshot_json,
       status = excluded.status, instance_note = excluded.instance_note,
       completed_at = excluded.completed_at, created_at = excluded.created_at,
       updated_at = excluded.updated_at, deleted_at = excluded.deleted_at,
       revision = excluded.revision, base_revision = excluded.base_revision,
       base_hash = excluded.base_hash, remote_file_id = excluded.remote_file_id,
       remote_fingerprint = excluded.remote_fingerprint, dirty = 0,
       synced_at = excluded.synced_at`,
    record.id,
    record.title,
    record.sourceTemplateId,
    record.sourceTemplateTitle,
    record.categoryId,
    record.categoryLabel,
    record.coverAsset,
    record.customImageId,
    record.description,
    JSON.stringify(record.snapshot),
    record.status,
    record.instanceNote,
    record.completedAt,
    common.createdAt,
    common.updatedAt,
    common.deletedAt,
    common.revision,
    common.baseRevision,
    common.baseHash,
    common.remoteFileId,
    common.remoteFingerprint,
    common.syncedAt,
  );
}

async function upsertInstanceStep(
  db: SqlDriver,
  record: Extract<RemoteRecord, { entityType: 'instance_step' }>,
  common: CommonWrite,
): Promise<void> {
  await db.runAsync(
    `INSERT INTO instance_steps (
       id, instance_id, source_step_id, parent_instance_step_id, sort_order, title, notes,
       asset_key, custom_image_id,
       checked, checked_at, created_at, updated_at, deleted_at, revision, base_revision,
       base_hash, remote_file_id, remote_fingerprint, dirty, synced_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
     ON CONFLICT(id) DO UPDATE SET
       instance_id = excluded.instance_id, source_step_id = excluded.source_step_id,
       parent_instance_step_id = excluded.parent_instance_step_id,
       sort_order = excluded.sort_order, title = excluded.title, notes = excluded.notes,
       asset_key = excluded.asset_key, custom_image_id = excluded.custom_image_id,
       checked = excluded.checked, checked_at = excluded.checked_at,
       created_at = excluded.created_at, updated_at = excluded.updated_at,
       deleted_at = excluded.deleted_at, revision = excluded.revision,
       base_revision = excluded.base_revision, base_hash = excluded.base_hash,
       remote_file_id = excluded.remote_file_id,
       remote_fingerprint = excluded.remote_fingerprint, dirty = 0,
       synced_at = excluded.synced_at`,
    record.id,
    record.instanceId,
    record.sourceStepId,
    record.parentInstanceStepId,
    record.sortOrder,
    record.title,
    record.notes,
    record.assetKey,
    record.customImageId,
    record.checked ? 1 : 0,
    record.checkedAt,
    common.createdAt,
    common.updatedAt,
    common.deletedAt,
    common.revision,
    common.baseRevision,
    common.baseHash,
    common.remoteFileId,
    common.remoteFingerprint,
    common.syncedAt,
  );
}

async function upsertAttachment(
  db: SqlDriver,
  record: Extract<RemoteRecord, { entityType: 'attachment' }>,
  common: CommonWrite,
  localPath: string,
): Promise<void> {
  await db.runAsync(
    `INSERT INTO attachments (
       id, content_hash, mime_type, local_path, data_base64, size, created_at, updated_at,
       deleted_at, revision, base_revision, base_hash, remote_file_id, remote_fingerprint,
       dirty, synced_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
     ON CONFLICT(id) DO UPDATE SET
       content_hash = excluded.content_hash, mime_type = excluded.mime_type,
       local_path = CASE WHEN excluded.local_path <> '' THEN excluded.local_path
                         ELSE attachments.local_path END,
       data_base64 = excluded.data_base64, size = excluded.size,
       created_at = excluded.created_at, updated_at = excluded.updated_at,
       deleted_at = excluded.deleted_at, revision = excluded.revision,
       base_revision = excluded.base_revision, base_hash = excluded.base_hash,
       remote_file_id = excluded.remote_file_id,
       remote_fingerprint = excluded.remote_fingerprint, dirty = 0,
       synced_at = excluded.synced_at`,
    record.id,
    record.contentHash,
    record.mimeType,
    localPath,
    record.dataBase64,
    record.size,
    common.createdAt,
    common.updatedAt,
    common.deletedAt,
    common.revision,
    common.baseRevision,
    common.baseHash,
    common.remoteFileId,
    common.remoteFingerprint,
    common.syncedAt,
  );
}

/** Applies a remote removal (file disappeared from Drive). */
export async function applyRemoteRemovalInTransaction(
  db: SqlDriver,
  entityType: EntityType,
  entityId: string,
  now: string,
  force: boolean,
): Promise<'applied' | 'skipped' | 'missing'> {
  const row = await getSyncMetaRow(db, entityType, entityId);
  if (!row) return 'missing';
  if (!force && Number(row.dirty) === 1) return 'skipped';
  await db.runAsync(
    `UPDATE ${SYNC_TABLES[entityType]}
     SET deleted_at = ?, updated_at = ?, revision = ?, base_revision = 0, base_hash = NULL,
         remote_file_id = NULL, remote_fingerprint = NULL, dirty = 0, synced_at = ?
     WHERE id = ?`,
    now,
    now,
    Number(row.revision) + 1,
    now,
    entityId,
  );
  await db.runAsync(
    'DELETE FROM outbox WHERE entity_type = ? AND entity_id = ?',
    entityType,
    entityId,
  );
  await db.runAsync(
    'DELETE FROM sync_conflicts WHERE entity_type = ? AND entity_id = ?',
    entityType,
    entityId,
  );
  return 'applied';
}

// ---------------------------------------------------------------------------
// Pull backups
// ---------------------------------------------------------------------------

type RawRow = Record<string, SqlValue>;

export type BackupInfo = {
  id: number;
  reason: string;
  createdAt: string;
};

export async function createSyncBackup(reason: string): Promise<BackupInfo> {
  const db = await getDatabase();
  const createdAt = new Date().toISOString();
  let id = 0;
  await db.withTransactionAsync(async () => {
    const tables: Record<string, RawRow[]> = {};
    for (const table of BACKUP_TABLES) {
      tables[table] = await db.getAllAsync<RawRow>(`SELECT * FROM ${table}`);
    }
    await db.runAsync(
      'INSERT INTO sync_backups (reason, created_at, payload_json) VALUES (?, ?, ?)',
      reason,
      createdAt,
      JSON.stringify({ tables }),
    );
    const row = await db.getFirstAsync<{ id: number }>(
      'SELECT last_insert_rowid() AS id',
    );
    id = Number(row?.id ?? 0);
    await db.runAsync(
      `DELETE FROM sync_backups
       WHERE id NOT IN (SELECT id FROM sync_backups ORDER BY id DESC LIMIT 3)`,
    );
  });
  return { id, reason, createdAt };
}

export async function getLatestSyncBackup(): Promise<BackupInfo | null> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ id: number; reason: string; created_at: string }>(
    'SELECT id, reason, created_at FROM sync_backups ORDER BY id DESC LIMIT 1',
  );
  if (!row) return null;
  return { id: Number(row.id), reason: row.reason, createdAt: row.created_at };
}

export async function restoreSyncBackup(backupId: number): Promise<void> {
  const db = await getDatabase();
  await db.withTransactionAsync(async () => {
    const row = await db.getFirstAsync<{ payload_json: string }>(
      'SELECT payload_json FROM sync_backups WHERE id = ?',
      backupId,
    );
    if (!row) throw new Error('That backup is no longer available.');
    let parsed: { tables?: Record<string, RawRow[]> };
    try {
      parsed = JSON.parse(row.payload_json) as { tables?: Record<string, RawRow[]> };
    } catch {
      throw new Error('That backup is damaged and cannot be restored.');
    }
    if (!parsed.tables) throw new Error('That backup is damaged and cannot be restored.');
    await db.runAsync('DELETE FROM sync_conflicts');
    await db.runAsync('DELETE FROM outbox');
    for (const table of BACKUP_TABLES) {
      await db.runAsync(`DELETE FROM ${table}`);
    }
    for (const table of BACKUP_TABLES) {
      const rows = parsed.tables[table] ?? [];
      for (const backupRow of rows) {
        const columns = Object.keys(backupRow);
        if (columns.length === 0) continue;
        const placeholders = columns.map(() => '?').join(', ');
        await db.runAsync(
          `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${placeholders})`,
          ...columns.map((column) => backupRow[column]),
        );
      }
    }
    const now = new Date().toISOString();
    for (const table of BACKUP_TABLES) {
      await db.runAsync(`UPDATE ${table} SET dirty = 1`);
    }
    const entityRows: { type: EntityType; ids: string[] }[] = [
      {
        type: 'category',
        ids: (parsed.tables.categories ?? []).map((entry) => String(entry.id)),
      },
      {
        type: 'template',
        ids: (parsed.tables.templates ?? []).map((entry) => String(entry.id)),
      },
      {
        type: 'template_step',
        ids: (parsed.tables.template_steps ?? []).map((entry) => String(entry.id)),
      },
      {
        type: 'instance',
        ids: (parsed.tables.task_instances ?? []).map((entry) => String(entry.id)),
      },
      {
        type: 'instance_step',
        ids: (parsed.tables.instance_steps ?? []).map((entry) => String(entry.id)),
      },
      {
        type: 'attachment',
        ids: (parsed.tables.attachments ?? []).map((entry) => String(entry.id)),
      },
    ];
    for (const group of entityRows) {
      for (const entityId of group.ids) {
        await enqueueEntity(db, group.type, entityId, now);
      }
    }
  });
}

// ---------------------------------------------------------------------------
// Convenience converters used by sync orchestration and tests
// ---------------------------------------------------------------------------

export function localEntityToRemote(
  entityType: EntityType,
  entity:
    | Category
    | Template
    | TemplateStep
    | TaskInstance
    | (InstanceStep & { instanceId: string })
    | InstanceStep
    | Attachment,
): RemoteRecord {
  switch (entityType) {
    case 'category':
      return categoryToRemote(entity as Category);
    case 'template':
      return templateToRemote(entity as Template);
    case 'template_step':
      return templateStepToRemote(entity as TemplateStep);
    case 'instance':
      return instanceToRemote(entity as TaskInstance);
    case 'instance_step':
      return instanceStepToRemote(entity as InstanceStep);
    case 'attachment':
      return attachmentToRemote(entity as Attachment);
  }
}

export const SYNC_ENTITY_TABLE_ORDER = TABLE_ORDER;
