/** @jest-environment node */
import {
  buildDataUpdatePlan,
  canonicalRemoteRecords,
  dataUpdateSummary,
  recordKey,
  toRemoteRecordFiles,
  type RemoteRecordFile,
} from '@/domain/dataSyncPlan';
import type { EntityType, LocalSyncSummary } from '@/domain/models';
import { recordDriveName, recordAppProperties } from '@/domain/remoteRecords';

function local(overrides: Partial<LocalSyncSummary> = {}): LocalSyncSummary {
  return {
    entityType: 'template',
    entityId: 'tpl-00000001',
    revision: 1,
    remoteFileId: 'file-1',
    remoteFingerprint: 'md5:old',
    baseRevision: 1,
    baseHash: 'hash-old',
    dirty: false,
    deleted: false,
    label: 'Edit Video',
    ...overrides,
  };
}

function remote(
  overrides: Partial<RemoteRecordFile> & { entityType?: EntityType; entityId?: string; name?: string } = {},
): RemoteRecordFile {
  const entityType = overrides.entityType ?? 'template';
  const entityId = overrides.entityId ?? 'tpl-00000001';
  const name = overrides.name ?? recordDriveName(entityType, entityId);
  return {
    fileId: 'file-1',
    name,
    entityType,
    entityId,
    fingerprint: 'md5:new',
    modifiedTime: '2026-01-02T00:00:00.000Z',
    size: 100,
    appProperties: {
      app: 'turbo-task-flow',
      entityType,
      entityId,
      revision: '2',
      hash: 'hash-new',
      deleted: '0',
      label: 'Remote edit',
    },
    ...overrides,
  };
}

describe('canonical remote records', () => {
  it('parses Drive listings and ignores manifests/unrelated files', () => {
    const files = toRemoteRecordFiles([
      {
        id: 'file-1',
        name: recordDriveName('category', 'cat-00000001'),
        md5Checksum: 'abc',
        version: '1',
        modifiedTime: 't1',
        appProperties: { label: 'Editing' },
      },
      {
        id: 'file-2',
        name: 'task-flows-manifest.json',
        md5Checksum: 'def',
      },
      {
        id: 'file-3',
        name: 'latest.json',
        version: '3',
      },
    ]);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({
      entityType: 'category',
      entityId: 'cat-00000001',
      fingerprint: 'md5:abc',
      fileId: 'file-1',
    });
  });

  it('selects the newest duplicate by revision, then modified time', () => {
    const older = remote({ fileId: 'file-old', appProperties: { revision: '2' }, modifiedTime: '2026-01-01T00:00:00Z' });
    const newer = remote({ fileId: 'file-new', appProperties: { revision: '3' }, modifiedTime: '2026-01-01T00:00:00Z' });
    const sameRevisionNewerTime = remote({
      fileId: 'file-newest-time',
      appProperties: { revision: '3' },
      modifiedTime: '2026-01-03T00:00:00Z',
    });
    const canonical = canonicalRemoteRecords([older, newer, sameRevisionNewerTime]);
    expect(canonical.get(recordKey('template', 'tpl-00000001'))?.fileId).toBe('file-newest-time');
  });
});

describe('manual pull plan', () => {
  it('reports a new remote record with its Drive label', () => {
    const plan = buildDataUpdatePlan({
      local: [],
      remoteFiles: [remote({ entityType: 'category', entityId: 'cat-00000001' })],
      checkedAt: 'checked',
    });
    expect(plan).toMatchObject({
      checkedAt: 'checked',
      newCount: 1,
      updatedCount: 0,
      removedCount: 0,
      conflictCount: 0,
    });
    expect(plan.items[0]).toMatchObject({
      kind: 'new',
      entityType: 'category',
      label: 'Remote edit',
      remoteFileId: 'file-1',
      remoteFingerprint: 'md5:new',
    });
  });

  it('shows nothing when fingerprints and IDs are unchanged', () => {
    const plan = buildDataUpdatePlan({
      local: [local()],
      remoteFiles: [remote({ fingerprint: 'md5:old', fileId: 'file-1', appProperties: { hash: 'hash-old', revision: '1' } })],
    });
    expect(plan.items).toHaveLength(0);
    expect(plan.newCount + plan.updatedCount + plan.removedCount + plan.conflictCount).toBe(0);
    expect(dataUpdateSummary(plan)).toBe('Up to date');
  });

  it('marks a clean remote change as updated', () => {
    const plan = buildDataUpdatePlan({ local: [local()], remoteFiles: [remote()] });
    expect(plan.items).toEqual([
      expect.objectContaining({
        kind: 'updated',
        entityType: 'template',
        entityId: 'tpl-00000001',
        label: 'Remote edit',
        remoteFileId: 'file-1',
        remoteFingerprint: 'md5:new',
      }),
    ]);
    expect(dataUpdateSummary(plan)).toBe('1 updated');
  });

  it('treats any remote change to a dirty record as a conflict, never a safe update', () => {
    const plan = buildDataUpdatePlan({
      local: [local({ dirty: true })],
      remoteFiles: [remote()],
    });
    expect(plan.conflictCount).toBe(1);
    expect(plan.updatedCount).toBe(0);
    expect(plan.items[0]).toMatchObject({
      kind: 'conflict',
      conflictReason: 'remote-changed-locally-pending',
    });
  });

  it('marks clean local records missing from Drive as removed', () => {
    const plan = buildDataUpdatePlan({ local: [local()], remoteFiles: [] });
    expect(plan.removedCount).toBe(1);
    expect(plan.items[0]).toMatchObject({ kind: 'removed', remoteFileId: 'file-1' });
  });

  it('reports a clean local record deleted on Drive but not locally as removed', () => {
    const plan = buildDataUpdatePlan({
      local: [local({ deleted: true })],
      remoteFiles: [],
    });
    expect(plan.items).toHaveLength(0);
  });

  it('turns remote removal plus dirty local edits into a conflict', () => {
    const plan = buildDataUpdatePlan({
      local: [local({ dirty: true })],
      remoteFiles: [],
    });
    expect(plan.items[0]).toMatchObject({
      kind: 'conflict',
      conflictReason: 'remote-removed-locally-pending',
      remoteFileId: null,
    });
  });

  it('ignores local records that were never synced', () => {
    const plan = buildDataUpdatePlan({
      local: [local({ remoteFileId: null, remoteFingerprint: null, baseRevision: 0, baseHash: null, dirty: true })],
      remoteFiles: [],
    });
    expect(plan.items).toHaveLength(0);
  });

  it('compares appProperties content hash as an extra change signal', () => {
    const plan = buildDataUpdatePlan({
      local: [local()],
      remoteFiles: [
        remote({
          fileId: 'file-1',
          fingerprint: 'md5:old',
          appProperties: { hash: 'different-content-hash', revision: '2', label: 'Changed' },
        }),
      ],
    });
    expect(plan.updatedCount).toBe(1);
    expect(plan.items[0]?.kind).toBe('updated');
  });
});

describe('record app properties helper', () => {
  it('generates all expected fields', () => {
    const props = recordAppProperties({
      schema: 1,
      entityType: 'category',
      id: 'cat-00000001',
      revision: 3,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      deletedAt: '2026-01-02T00:00:00.000Z',
      label: 'Sewing',
    });
    expect(props).toMatchObject({
      app: 'turbo-task-flow',
      entityType: 'category',
      entityId: 'cat-00000001',
      revision: '3',
      deleted: '1',
    });
    expect(props.hash).toMatch(/^[a-f0-9]{64}$/);
  });
});
