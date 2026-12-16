import type { EntityType, LocalSyncSummary } from '@/domain/models';
import { parseRecordDriveName } from '@/domain/remoteRecords';

export type RemoteRecordFile = {
  fileId: string;
  name: string;
  entityType: EntityType;
  entityId: string;
  fingerprint: string;
  modifiedTime: string | null;
  size: number | null;
  appProperties: Record<string, string> | null;
};

export type RemoteRecordKey = `${EntityType}:${string}`;

export function recordKey(entityType: EntityType, entityId: string): RemoteRecordKey {
  return `${entityType}:${entityId}`;
}

/**
 * Selects one canonical Drive file per record. Files that are not Turbo Task
 * Flow records (including the manifest and unrelated files) are ignored.
 * Duplicate record files are never deleted; the newest revision wins.
 */
export function canonicalRemoteRecords(
  files: readonly RemoteRecordFile[],
): Map<RemoteRecordKey, RemoteRecordFile> {
  const chosen = new Map<RemoteRecordKey, RemoteRecordFile>();
  for (const file of files) {
    const key = recordKey(file.entityType, file.entityId);
    const current = chosen.get(key);
    if (!current) {
      chosen.set(key, file);
      continue;
    }
    const currentRevision = Number(current.appProperties?.revision ?? 0);
    const candidateRevision = Number(file.appProperties?.revision ?? 0);
    if (candidateRevision > currentRevision) {
      chosen.set(key, file);
      continue;
    }
    if (candidateRevision === currentRevision) {
      const currentTime = current.modifiedTime ?? '';
      const candidateTime = file.modifiedTime ?? '';
      if (candidateTime > currentTime) chosen.set(key, file);
    }
  }
  return chosen;
}

export type DataUpdateKind = 'new' | 'updated' | 'removed' | 'conflict';

export type DataUpdateConflictReason =
  | 'remote-changed-locally-pending'
  | 'remote-removed-locally-pending';

export type DataUpdatePlanItem = {
  kind: DataUpdateKind;
  entityType: EntityType;
  entityId: string;
  label: string;
  remoteFileId: string | null;
  remoteFingerprint: string | null;
  conflictReason?: DataUpdateConflictReason;
};

export type DataUpdatePlan = {
  checkedAt: string;
  items: DataUpdatePlanItem[];
  newCount: number;
  updatedCount: number;
  removedCount: number;
  conflictCount: number;
};

export type PlanLocalSummary = Pick<
  LocalSyncSummary,
  | 'entityType'
  | 'entityId'
  | 'remoteFileId'
  | 'remoteFingerprint'
  | 'baseHash'
  | 'baseRevision'
  | 'dirty'
  | 'deleted'
  | 'label'
>;

function remoteLabel(file: RemoteRecordFile, local?: PlanLocalSummary): string {
  const label = file.appProperties?.label?.trim();
  if (label) return label;
  if (local?.label) return local.label;
  return `${file.entityType} ${file.entityId.slice(0, 8)}`;
}

/**
 * Metadata-only pull preview. Nothing is downloaded or applied here.
 * Remote changes to records with local unsynced edits are reported as
 * conflicts, never as safe downloads.
 */
export function buildDataUpdatePlan(input: {
  local: readonly PlanLocalSummary[];
  remoteFiles: readonly RemoteRecordFile[];
  checkedAt?: string;
}): DataUpdatePlan {
  const localByKey = new Map<RemoteRecordKey, PlanLocalSummary>();
  for (const entry of input.local) localByKey.set(recordKey(entry.entityType, entry.entityId), entry);
  const remote = canonicalRemoteRecords(input.remoteFiles);
  const items: DataUpdatePlanItem[] = [];
  const coveredKeys = new Set<RemoteRecordKey>();

  for (const [key, file] of remote) {
    coveredKeys.add(key);
    const local = localByKey.get(key);
    const remoteChanged = !local
      ? true
      : local.remoteFileId !== file.fileId ||
        local.remoteFingerprint !== file.fingerprint ||
        (Boolean(file.appProperties?.hash) &&
          Boolean(local.baseHash) &&
          file.appProperties?.hash !== local.baseHash);
    if (local && !remoteChanged) continue;

    if (!local) {
      items.push({
        kind: 'new',
        entityType: file.entityType,
        entityId: file.entityId,
        label: remoteLabel(file),
        remoteFileId: file.fileId,
        remoteFingerprint: file.fingerprint,
      });
      continue;
    }

    if (local.dirty) {
      items.push({
        kind: 'conflict',
        entityType: file.entityType,
        entityId: file.entityId,
        label: local.label || remoteLabel(file),
        remoteFileId: file.fileId,
        remoteFingerprint: file.fingerprint,
        conflictReason: 'remote-changed-locally-pending',
      });
      continue;
    }

    items.push({
      kind: 'updated',
      entityType: file.entityType,
      entityId: file.entityId,
      label: remoteLabel(file, local),
      remoteFileId: file.fileId,
      remoteFingerprint: file.fingerprint,
    });
  }

  for (const local of input.local) {
    const key = recordKey(local.entityType, local.entityId);
    if (coveredKeys.has(key)) continue;
    if (!local.remoteFileId) continue;
    if (local.deleted) continue;
    if (local.dirty) {
      items.push({
        kind: 'conflict',
        entityType: local.entityType,
        entityId: local.entityId,
        label: local.label,
        remoteFileId: null,
        remoteFingerprint: null,
        conflictReason: 'remote-removed-locally-pending',
      });
    } else {
      items.push({
        kind: 'removed',
        entityType: local.entityType,
        entityId: local.entityId,
        label: local.label,
        remoteFileId: local.remoteFileId,
        remoteFingerprint: null,
      });
    }
  }

  items.sort((left, right) => {
    const byKind = left.kind.localeCompare(right.kind);
    if (byKind !== 0) return byKind;
    return left.label.localeCompare(right.label, undefined, { sensitivity: 'base' });
  });

  return {
    checkedAt: input.checkedAt ?? new Date().toISOString(),
    items,
    newCount: items.filter((item) => item.kind === 'new').length,
    updatedCount: items.filter((item) => item.kind === 'updated').length,
    removedCount: items.filter((item) => item.kind === 'removed').length,
    conflictCount: items.filter((item) => item.kind === 'conflict').length,
  };
}

export function planItemKey(item: Pick<DataUpdatePlanItem, 'entityType' | 'entityId'>): RemoteRecordKey {
  return recordKey(item.entityType, item.entityId);
}

/** Converts listed Drive files into typed record files, ignoring unrelated files. */
export function toRemoteRecordFiles(
  files: readonly {
    id: string;
    name: string;
    md5Checksum?: string | null;
    version?: string | null;
    modifiedTime?: string | null;
    size?: number | null;
    appProperties?: Record<string, string> | null;
  }[],
): RemoteRecordFile[] {
  const output: RemoteRecordFile[] = [];
  for (const file of files) {
    const parsed = parseRecordDriveName(file.name);
    if (!parsed) continue;
    const fingerprint = file.md5Checksum
      ? `md5:${file.md5Checksum}`
      : file.version
        ? `v:${file.version}`
        : `t:${file.modifiedTime ?? 'unknown'}`;
    output.push({
      fileId: file.id,
      name: file.name,
      entityType: parsed.entityType,
      entityId: parsed.entityId,
      fingerprint,
      modifiedTime: file.modifiedTime ?? null,
      size: file.size ?? null,
      appProperties: file.appProperties ?? null,
    });
  }
  return output;
}

export function dataUpdateSummary(plan: DataUpdatePlan): string {
  const parts: string[] = [];
  if (plan.newCount) parts.push(`${plan.newCount} new`);
  if (plan.updatedCount) parts.push(`${plan.updatedCount} updated`);
  if (plan.removedCount) parts.push(`${plan.removedCount} removed`);
  if (plan.conflictCount) parts.push(`${plan.conflictCount} conflict${plan.conflictCount === 1 ? '' : 's'}`);
  return parts.length ? parts.join(', ') : 'Up to date';
}
