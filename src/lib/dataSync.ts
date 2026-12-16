import {
  DATA_FOLDER_ID,
  DATA_MANIFEST_FILE,
  DATA_SCHEMA_VERSION,
} from '@/config';
import { getDatabase } from '@/db/client';
import { OUTBOX_PUSH_PRIORITY, enqueueEntity } from '@/db/outbox';
import {
  getEntityForSync,
  getSyncConflict,
  listLocalSyncSummaries,
  listOutboxEntries,
  listSyncConflicts,
} from '@/db/queries';
import {
  applyRemoteRecordInTransaction,
  applyRemoteRemovalInTransaction,
  applyUploadSucceeded,
  clearSyncConflict,
  createSyncBackup,
  discardOutboxEntry,
  localEntityToRemote,
  markOutboxFailure,
  prepareLocalOverride,
  recordSyncConflict,
} from '@/db/syncStore';
import {
  buildDataUpdatePlan,
  canonicalRemoteRecords,
  recordKey,
  toRemoteRecordFiles,
  type DataUpdatePlan,
  type DataUpdatePlanItem,
  type RemoteRecordFile,
} from '@/domain/dataSyncPlan';
import type { EntityType } from '@/domain/models';
import {
  RemoteDataError,
  appPropertyLabel,
  parseRemoteRecordJson,
  recordAppProperties,
  recordContentHash,
  recordDriveName,
  type RemoteRecord,
} from '@/domain/remoteRecords';
import { STARTER_SEED_TIMESTAMP, isStarterRecordId } from '@/domain/starters';
import { persistAttachmentFile } from '@/lib/attachmentFiles';
import {
  createDriveJsonFile,
  listDriveFolderFiles,
  readDriveTextFile,
  updateDriveJsonFile,
  type DriveFileSummary,
} from '@/lib/driveClient';

export type PushSummary = {
  uploaded: number;
  conflicts: number;
  skipped: number;
  manifestWritten: boolean;
  completedAt: string;
};

export type PullApplySummary = {
  created: number;
  updated: number;
  removed: number;
  conflicts: number;
  skipped: number;
  backupId: number | null;
  completedAt: string;
};

const APPLY_ORDER: Record<EntityType, number> = {
  category: 0,
  attachment: 1,
  template: 2,
  template_step: 3,
  instance: 4,
  instance_step: 5,
};

let operationQueue: Promise<void> = Promise.resolve();
let activeOperations = 0;

export function isSyncInProgress(): boolean {
  return activeOperations > 0;
}

function runExclusive<T>(operation: () => Promise<T>): Promise<T> {
  activeOperations += 1;
  const run = operationQueue.then(operation, operation);
  operationQueue = run.then(
    () => {
      activeOperations -= 1;
    },
    () => {
      activeOperations -= 1;
    },
  );
  return run;
}

function folderIdOrThrow(): string {
  if (!DATA_FOLDER_ID) {
    throw new Error(
      'Google Drive data sync is not configured in this build. It needs a dedicated Turbo Task Flow data folder at build time.',
    );
  }
  return DATA_FOLDER_ID;
}

function isNotFound(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === 'object' &&
      (error as { code?: unknown }).code === 'not_found',
  );
}

function messageFor(error: unknown): string {
  return error instanceof Error ? error.message : 'Data synchronization failed.';
}

function fileFingerprint(file: {
  md5Checksum?: string | null;
  version?: string | null;
  modifiedTime?: string | null;
}): string {
  if (file.md5Checksum) return `md5:${file.md5Checksum}`;
  if (file.version) return `v:${file.version}`;
  return `t:${file.modifiedTime ?? 'unknown'}`;
}

function writtenToRemoteFile(
  written: DriveFileSummary,
  expectedName: string,
): RemoteRecordFile | null {
  return (
    toRemoteRecordFiles([
      {
        id: written.id,
        name: written.name || expectedName,
        md5Checksum: written.md5Checksum,
        version: written.version,
        modifiedTime: written.modifiedTime,
        size: written.size,
        appProperties: written.appProperties,
      },
    ])[0] ?? null
  );
}

function summaryLabel(record: RemoteRecord): string {
  return appPropertyLabel(record) || record.entityType;
}

/**
 * A starter record that has not been edited since it shipped with the app. When
 * another device already has a Drive version of that same example, adopting the
 * Drive version avoids duplicate starter files and false conflicts after a
 * reinstall. Any local user edit bumps the revision and disables this path.
 */
function isPristineStarter(
  entityType: EntityType,
  entityId: string,
  entity: {
    revision: number;
    baseRevision: number;
    remoteFileId: string | null;
    createdAt: string;
    updatedAt: string;
    deletedAt: string | null;
  },
): boolean {
  return (
    isStarterRecordId(entityType, entityId) &&
    entity.revision === 1 &&
    entity.baseRevision === 0 &&
    entity.remoteFileId === null &&
    entity.deletedAt === null &&
    entity.createdAt === STARTER_SEED_TIMESTAMP &&
    entity.updatedAt === STARTER_SEED_TIMESTAMP
  );
}

async function safeRecordHash(
  entityType: EntityType,
  entityId: string,
): Promise<string | null> {
  const entity = await getEntityForSync(entityType, entityId);
  if (!entity) return null;
  try {
    return recordContentHash(localEntityToRemote(entityType, entity));
  } catch {
    return null;
  }
}

function makeRecordConflict(input: {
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
}) {
  return input;
}

// ---------------------------------------------------------------------------
// Automatic push (outbox)
// ---------------------------------------------------------------------------

export async function pushLocalChanges(): Promise<PushSummary> {
  return runExclusive(async () => {
    const folderId = folderIdOrThrow();
    const summary: PushSummary = {
      uploaded: 0,
      conflicts: 0,
      skipped: 0,
      manifestWritten: false,
      completedAt: '',
    };
    const outbox = await listOutboxEntries();
    if (outbox.length === 0) {
      summary.completedAt = new Date().toISOString();
      return summary;
    }

    const listing = await listDriveFolderFiles(folderId);
    const remoteRecords = toRemoteRecordFiles(listing);
    const remoteMap = canonicalRemoteRecords(remoteRecords);
    const manifestFile =
      listing.find((file) => file.name === DATA_MANIFEST_FILE) ?? null;
    let changedAnything = false;

    const ordered = [...outbox].sort((left, right) => {
      const priority =
        OUTBOX_PUSH_PRIORITY[left.entityType] - OUTBOX_PUSH_PRIORITY[right.entityType];
      if (priority !== 0) return priority;
      return left.createdAt.localeCompare(right.createdAt);
    });

    for (const operation of ordered) {
      const key = recordKey(operation.entityType, operation.entityId);
      const entity = await getEntityForSync(operation.entityType, operation.entityId);
      if (!entity) {
        await discardOutboxEntry(operation.entityType, operation.entityId);
        summary.skipped += 1;
        continue;
      }
      if (!entity.dirty) {
        await discardOutboxEntry(operation.entityType, operation.entityId);
        continue;
      }

      let localRecord: RemoteRecord;
      try {
        localRecord = localEntityToRemote(operation.entityType, entity);
      } catch {
        await discardOutboxEntry(operation.entityType, operation.entityId);
        summary.skipped += 1;
        continue;
      }
      const localHash = recordContentHash(localRecord);
      const localLabel = summaryLabel(localRecord);
      const fileName = recordDriveName(operation.entityType, operation.entityId);
      let remoteFile = remoteMap.get(key);
      let remoteRecord: RemoteRecord | null = null;
      let rawRemote: string | null = null;
      let invalidRemote: string | null = null;

      try {
        if (remoteFile) {
          const baseUnchanged =
            entity.remoteFileId === remoteFile.fileId &&
            entity.remoteFingerprint === remoteFile.fingerprint;
          if (!baseUnchanged) {
            try {
              rawRemote = await readDriveTextFile(remoteFile.fileId);
              remoteRecord = parseRemoteRecordJson(rawRemote, operation.entityType);
              if (remoteRecord.id !== operation.entityId) {
                throw new RemoteDataError('The remote record ID does not match its file name.');
              }
            } catch (error) {
              if (isNotFound(error)) {
                remoteFile = undefined;
                remoteMap.delete(key);
              } else if (error instanceof RemoteDataError) {
                invalidRemote = rawRemote ?? '';
              } else {
                throw error;
              }
            }

            if (remoteFile && !invalidRemote && remoteRecord) {
              const remoteHash = recordContentHash(remoteRecord);
              if (remoteHash === localHash) {
                await applyUploadSucceeded({
                  entityType: operation.entityType,
                  entityId: operation.entityId,
                  uploadedRevision: localRecord.revision,
                  uploadedHash: localHash,
                  remote: {
                    remoteFileId: remoteFile.fileId,
                    remoteFingerprint: remoteFile.fingerprint,
                  },
                  syncedAt: new Date().toISOString(),
                });
                summary.skipped += 1;
                changedAnything = true;
                continue;
              }
              if (
                isPristineStarter(operation.entityType, operation.entityId, entity) &&
                remoteFile &&
                remoteRecord
              ) {
                const adoptedFile = remoteFile;
                const adoptedRecord = remoteRecord;
                const adoptionDb = await getDatabase();
                await adoptionDb.withTransactionAsync(async () => {
                  await applyRemoteRecordInTransaction(adoptionDb, adoptedRecord, {
                    remoteFileId: adoptedFile.fileId,
                    remoteFingerprint: adoptedFile.fingerprint,
                    now: new Date().toISOString(),
                    skipIfDirty: false,
                  });
                });
                summary.skipped += 1;
                changedAnything = true;
                continue;
              }
              const remoteMatchesBase =
                Boolean(entity.baseHash) && remoteHash === entity.baseHash;
              if (!remoteMatchesBase) {
                await recordSyncConflict(
                  makeRecordConflict({
                    entityType: operation.entityType,
                    entityId: operation.entityId,
                    entityLabel: localLabel,
                    localRevision: localRecord.revision,
                    localHash,
                    remoteRevision: remoteRecord.revision,
                    remoteHash,
                    remoteFileId: remoteFile.fileId,
                    remotePayload: rawRemote,
                    detectedAt: new Date().toISOString(),
                  }),
                );
                summary.conflicts += 1;
                changedAnything = true;
                continue;
              }
            }
          }
        }

        if (invalidRemote !== null) {
          const remoteRevisionValue = Number(remoteFile?.appProperties?.revision);
          await recordSyncConflict(
            makeRecordConflict({
              entityType: operation.entityType,
              entityId: operation.entityId,
              entityLabel: localLabel,
              localRevision: localRecord.revision,
              localHash,
              remoteRevision:
                Number.isSafeInteger(remoteRevisionValue) && remoteRevisionValue > 0
                  ? remoteRevisionValue
                  : null,
              remoteHash: null,
              remoteFileId: remoteFile?.fileId ?? null,
              remotePayload: invalidRemote,
              detectedAt: new Date().toISOString(),
            }),
          );
          summary.conflicts += 1;
          changedAnything = true;
          continue;
        }

        const content = `${JSON.stringify(localRecord, null, 2)}\n`;
        const appProperties = recordAppProperties(localRecord, localHash);
        let written: DriveFileSummary;
        if (remoteFile) {
          try {
            written = await updateDriveJsonFile({
              fileId: remoteFile.fileId,
              folderId,
              name: fileName,
              content,
              appProperties,
            });
          } catch (error) {
            if (!isNotFound(error)) throw error;
            // The file disappeared between listing and update. Recreate it
            // instead of losing the local record.
            remoteFile = undefined;
            remoteMap.delete(key);
            written = await createDriveJsonFile({ folderId, name: fileName, content, appProperties });
          }
        } else {
          written = await createDriveJsonFile({
            folderId,
            name: fileName,
            content,
            appProperties,
          });
        }

        const remoteFingerprint = fileFingerprint(written);
        const writtenRemote = writtenToRemoteFile(written, fileName);
        if (writtenRemote) remoteMap.set(key, writtenRemote);
        await applyUploadSucceeded({
          entityType: operation.entityType,
          entityId: operation.entityId,
          uploadedRevision: localRecord.revision,
          uploadedHash: localHash,
          remote: { remoteFileId: written.id, remoteFingerprint },
          syncedAt: new Date().toISOString(),
        });
        summary.uploaded += 1;
        changedAnything = true;
      } catch (error) {
        await markOutboxFailure(
          operation.entityType,
          operation.entityId,
          messageFor(error),
        ).catch(() => undefined);
        throw error;
      }
    }

    if (changedAnything) {
      try {
        const manifestText = `${JSON.stringify(
          {
            app: 'turbo-task-flow',
            schemaVersion: DATA_SCHEMA_VERSION,
            generatedAt: new Date().toISOString(),
            recordCount: remoteMap.size,
            note: 'Records are stored as individual tf1.*.json files in this folder. This manifest is informational.',
          },
          null,
          2,
        )}\n`;
        const appProperties = { app: 'turbo-task-flow', kind: 'manifest' };
        if (manifestFile) {
          await updateDriveJsonFile({
            fileId: manifestFile.id,
            folderId,
            name: DATA_MANIFEST_FILE,
            content: manifestText,
            appProperties,
          });
        } else {
          await createDriveJsonFile({
            folderId,
            name: DATA_MANIFEST_FILE,
            content: manifestText,
            appProperties,
          });
        }
        summary.manifestWritten = true;
      } catch {
        // The manifest is informational; record files remain authoritative.
        summary.manifestWritten = false;
      }
    }

    summary.completedAt = new Date().toISOString();
    return summary;
  });
}

// ---------------------------------------------------------------------------
// Manual check + apply (pull)
// ---------------------------------------------------------------------------

export async function checkDataUpdates(): Promise<DataUpdatePlan> {
  return runExclusive(async () => {
    const folderId = folderIdOrThrow();
    const [listing, local] = await Promise.all([
      listDriveFolderFiles(folderId),
      listLocalSyncSummaries(),
    ]);
    return buildDataUpdatePlan({
      local,
      remoteFiles: toRemoteRecordFiles(listing),
      checkedAt: new Date().toISOString(),
    });
  });
}

type StagedSafeItem = {
  item: DataUpdatePlanItem;
  record?: RemoteRecord;
  file?: RemoteRecordFile;
  raw?: string;
  localPath?: string;
};

type StagedRemoval = {
  item: DataUpdatePlanItem;
};

export async function applyDataUpdatePlan(plan: DataUpdatePlan): Promise<PullApplySummary> {
  return runExclusive(async () => {
    const folderId = folderIdOrThrow();
    const summary: PullApplySummary = {
      created: 0,
      updated: 0,
      removed: 0,
      conflicts: 0,
      skipped: 0,
      backupId: null,
      completedAt: '',
    };

    const listing = await listDriveFolderFiles(folderId);
    const remoteMap = canonicalRemoteRecords(toRemoteRecordFiles(listing));
    const staged: StagedSafeItem[] = [];
    const removals: StagedRemoval[] = [];

    for (const item of plan.items) {
      if (item.kind === 'conflict') continue;
      if (item.kind === 'removed') {
        removals.push({ item });
        continue;
      }
      const current = remoteMap.get(recordKey(item.entityType, item.entityId));
      if (
        !current ||
        current.fileId !== item.remoteFileId ||
        current.fingerprint !== item.remoteFingerprint
      ) {
        summary.skipped += 1;
        continue;
      }
      let raw: string;
      try {
        raw = await readDriveTextFile(current.fileId);
      } catch (error) {
        if (isNotFound(error)) {
          summary.skipped += 1;
          continue;
        }
        throw error;
      }
      const record = parseRemoteRecordJson(raw, item.entityType);
      if (record.id !== item.entityId) {
        throw new RemoteDataError(
          `A Drive record's ID does not match its file name (${current.name}).`,
        );
      }
      let localPath: string | undefined;
      if (record.entityType === 'attachment') {
        const persisted = await persistAttachmentFile({
          dataBase64: record.dataBase64,
          mimeType: record.mimeType,
          contentHash: record.contentHash,
        });
        localPath = persisted.localPath;
      }
      staged.push({ item, record, file: current, raw, localPath });
    }

    if (staged.length > 0 || removals.length > 0) {
      const backup = await createSyncBackup('Before applying Google Drive updates');
      summary.backupId = backup.id;
    }

    const db = await getDatabase();
    const now = new Date().toISOString();
    const skippedForConflict: StagedSafeItem[] = [];
    const removalConflicts: DataUpdatePlanItem[] = [];
    const allStaged = [
      ...staged.map((entry) => ({ order: APPLY_ORDER[entry.item.entityType], entry })),
    ].sort((left, right) => left.order - right.order);

    await db.withTransactionAsync(async () => {
      for (const { entry } of allStaged) {
        const result = await applyRemoteRecordInTransaction(db, entry.record!, {
          remoteFileId: entry.file!.fileId,
          remoteFingerprint: entry.file!.fingerprint,
          now,
          skipIfDirty: true,
          attachmentLocalPath: entry.localPath,
        });
        if (result === 'applied') {
          if (entry.item.kind === 'new') summary.created += 1;
          else summary.updated += 1;
        } else {
          summary.skipped += 1;
          skippedForConflict.push(entry);
        }
      }
      for (const removal of removals) {
        const result = await applyRemoteRemovalInTransaction(
          db,
          removal.item.entityType,
          removal.item.entityId,
          now,
          false,
        );
        if (result === 'applied') {
          summary.removed += 1;
        } else if (result === 'skipped') {
          summary.skipped += 1;
          removalConflicts.push(removal.item);
        }
      }
    });

    const localSummaries = await listLocalSyncSummaries();
    const localByKey = new Map(
      localSummaries.map((entry) => [recordKey(entry.entityType, entry.entityId), entry]),
    );
    const existingConflicts = await listSyncConflicts();
    const existingConflictKeys = new Set(
      existingConflicts.map((entry) => recordKey(entry.entityType, entry.entityId)),
    );

    for (const item of plan.items) {
      if (item.kind !== 'conflict') continue;
      summary.conflicts += 1;
      const key = recordKey(item.entityType, item.entityId);
      const local = localByKey.get(key);
      if (!local || existingConflictKeys.has(key)) continue;
      await recordSyncConflict({
        entityType: item.entityType,
        entityId: item.entityId,
        entityLabel: local.label,
        localRevision: local.revision,
        localHash: await safeRecordHash(item.entityType, item.entityId),
        remoteRevision: null,
        remoteHash: null,
        remoteFileId: item.remoteFileId,
        remotePayload: null,
        detectedAt: now,
      });
      existingConflictKeys.add(key);
    }

    for (const entry of skippedForConflict) {
      const key = recordKey(entry.item.entityType, entry.item.entityId);
      summary.conflicts += 1;
      if (existingConflictKeys.has(key)) continue;
      const local = localByKey.get(key);
      if (!local) continue;
      await recordSyncConflict({
        entityType: entry.item.entityType,
        entityId: entry.item.entityId,
        entityLabel: local.label,
        localRevision: local.revision,
        localHash: await safeRecordHash(entry.item.entityType, entry.item.entityId),
        remoteRevision: entry.record?.revision ?? null,
        remoteHash: entry.record ? recordContentHash(entry.record) : null,
        remoteFileId: entry.file?.fileId ?? null,
        remotePayload: entry.raw ?? null,
        detectedAt: now,
      });
      existingConflictKeys.add(key);
    }

    for (const item of removalConflicts) {
      const key = recordKey(item.entityType, item.entityId);
      summary.conflicts += 1;
      if (existingConflictKeys.has(key)) continue;
      const local = localByKey.get(key);
      if (!local) continue;
      await recordSyncConflict({
        entityType: item.entityType,
        entityId: item.entityId,
        entityLabel: local.label,
        localRevision: local.revision,
        localHash: await safeRecordHash(item.entityType, item.entityId),
        remoteRevision: null,
        remoteHash: null,
        remoteFileId: null,
        remotePayload: null,
        detectedAt: now,
      });
      existingConflictKeys.add(key);
    }

    summary.completedAt = new Date().toISOString();
    return summary;
  });
}

// ---------------------------------------------------------------------------
// Explicit conflict resolution
// ---------------------------------------------------------------------------

export async function resolveConflictKeepLocal(
  entityType: EntityType,
  entityId: string,
): Promise<{ remoteFound: boolean }> {
  return runExclusive(async () => {
    const folderId = folderIdOrThrow();
    const conflict = await getSyncConflict(entityType, entityId);
    if (!conflict) throw new Error('That conflict has already been resolved.');
    const listing = await listDriveFolderFiles(folderId);
    const remoteMap = canonicalRemoteRecords(toRemoteRecordFiles(listing));
    let remoteFile = remoteMap.get(recordKey(entityType, entityId));
    let remote: {
      revision: number;
      hash: string;
      remoteFileId: string;
      remoteFingerprint: string | null;
    } | null = null;
    if (remoteFile) {
      let revision = Number(remoteFile.appProperties?.revision ?? 0);
      let hash: string | null = null;
      try {
        const raw = await readDriveTextFile(remoteFile.fileId);
        const record = parseRemoteRecordJson(raw, entityType);
        revision = record.revision;
        hash = recordContentHash(record);
      } catch (error) {
        if (isNotFound(error)) {
          remoteFile = undefined;
        } else if (!(error instanceof RemoteDataError)) {
          throw error;
        }
      }
      if (remoteFile) {
        const propertyRevision = Number(remoteFile.appProperties?.revision ?? 0);
        const safeRevision =
          Number.isSafeInteger(revision) && revision > 0
            ? revision
            : Number.isSafeInteger(propertyRevision) && propertyRevision > 0
              ? propertyRevision
              : 1;
        remote = {
          revision: safeRevision,
          hash: hash ?? '',
          remoteFileId: remoteFile.fileId,
          remoteFingerprint: remoteFile.fingerprint,
        };
      }
    }
    await prepareLocalOverride({
      entityType,
      entityId,
      remote,
      now: new Date().toISOString(),
    });
    return { remoteFound: Boolean(remote) };
  });
}

export async function resolveConflictUseRemote(
  entityType: EntityType,
  entityId: string,
): Promise<{ applied: boolean; removed: boolean }> {
  return runExclusive(async () => {
    const folderId = folderIdOrThrow();
    const conflict = await getSyncConflict(entityType, entityId);
    if (!conflict) throw new Error('That conflict has already been resolved.');
    const listing = await listDriveFolderFiles(folderId);
    const remoteMap = canonicalRemoteRecords(toRemoteRecordFiles(listing));
    const remoteFile = remoteMap.get(recordKey(entityType, entityId));
    const db = await getDatabase();
    const now = new Date().toISOString();

    if (!remoteFile) {
      let outcome: 'applied' | 'skipped' | 'missing' = 'missing';
      await db.withTransactionAsync(async () => {
        outcome = await applyRemoteRemovalInTransaction(db, entityType, entityId, now, true);
      });
      if (outcome === 'missing') {
        await clearSyncConflict(entityType, entityId);
        await discardOutboxEntry(entityType, entityId);
      }
      return { applied: false, removed: true };
    }

    const raw = await readDriveTextFile(remoteFile.fileId);
    const record = parseRemoteRecordJson(raw, entityType);
    if (record.id !== entityId) {
      throw new RemoteDataError('The Drive copy does not match this record.');
    }
    let localPath: string | undefined;
    if (record.entityType === 'attachment') {
      const persisted = await persistAttachmentFile({
        dataBase64: record.dataBase64,
        mimeType: record.mimeType,
        contentHash: record.contentHash,
      });
      localPath = persisted.localPath;
    }
    const outcome: { value: 'applied' | 'skipped' } = { value: 'skipped' };
    await db.withTransactionAsync(async () => {
      outcome.value = await applyRemoteRecordInTransaction(db, record, {
        remoteFileId: remoteFile.fileId,
        remoteFingerprint: remoteFile.fingerprint,
        now,
        skipIfDirty: false,
        attachmentLocalPath: localPath,
      });
    });
    return { applied: outcome.value === 'applied', removed: false };
  });
}

export { DATA_MANIFEST_FILE, DATA_SCHEMA_VERSION };
export { enqueueEntity };
