/** @jest-environment node */
import nodeCrypto from 'node:crypto';

import { closeDatabaseForTests, getDatabase, setDatabaseDriverForTests } from '@/db/client';
import {
  getAttachment,
  getCategory,
  getPendingCounts,
  getTemplateWithSteps,
  listCategories,
  listOutboxEntries,
  listSyncConflicts,
  listTemplatesWithSteps,
} from '@/db/queries';
import type { SqlDriver } from '@/db/driver';
import { NodeSqliteDriver } from '@/db/__tests__/nodeDriver';
import {
  applyDataUpdatePlan,
  checkDataUpdates,
  pushLocalChanges,
  resolveConflictKeepLocal,
  resolveConflictUseRemote,
} from '@/lib/dataSync';
import {
  createDriveJsonFile,
  listDriveFolderFiles,
  readDriveTextFile,
  updateDriveJsonFile,
} from '@/lib/driveClient';
import { persistAttachmentFile } from '@/lib/attachmentFiles';
import {
  RemoteDataError,
  parseRemoteRecordJson,
  recordAppProperties,
  recordDriveName,
  type RemoteRecord,
} from '@/domain/remoteRecords';
import {
  createCategory,
  createTemplate,
  deleteTemplate,
  ensureSeedData,
  saveAttachment,
  updateTemplate,
} from '@/db/workflows';
import { sha256Hex } from '@/lib/sha256';
import { getLatestSyncBackup, restoreSyncBackup } from '@/db/syncStore';
import { STARTER_TEMPLATES } from '@/domain/starters';

jest.mock('@/lib/driveClient', () => ({
  listDriveFolderFiles: jest.fn(),
  readDriveTextFile: jest.fn(),
  createDriveJsonFile: jest.fn(),
  updateDriveJsonFile: jest.fn(),
}));

jest.mock('@/lib/attachmentFiles', () => ({
  persistAttachmentFile: jest.fn(),
}));

type FakeFile = {
  id: string;
  name: string;
  content: string;
  appProperties: Record<string, string>;
  md5Checksum: string;
  version: number;
  modifiedTime: string;
  size: number;
};

const mockList = listDriveFolderFiles as jest.Mock;
const mockRead = readDriveTextFile as jest.Mock;
const mockCreate = createDriveJsonFile as jest.Mock;
const mockUpdate = updateDriveJsonFile as jest.Mock;
const mockPersistAttachment = persistAttachmentFile as jest.Mock;

function md5(text: string): string {
  return nodeCrypto.createHash('md5').update(text).digest('hex');
}

function notFound(): Error & { code: string } {
  return Object.assign(new Error('not found'), { code: 'not_found' });
}

class FakeDrive {
  files = new Map<string, FakeFile>();
  nextId = 1;
  versionTick = 0;
  createLog: string[] = [];
  failList: Error | null = null;

  summary(file: FakeFile) {
    return {
      id: file.id,
      name: file.name,
      mimeType: 'application/json',
      modifiedTime: file.modifiedTime,
      md5Checksum: file.md5Checksum,
      version: String(file.version),
      size: file.size,
      appProperties: file.appProperties,
    };
  }

  nextTime(): string {
    this.versionTick += 1;
    return new Date(Date.UTC(2026, 0, 1, 0, 0, this.versionTick)).toISOString();
  }

  install(): void {
    mockList.mockImplementation(async () => {
      if (this.failList) throw this.failList;
      return [...this.files.values()].map((file) => this.summary(file));
    });
    mockRead.mockImplementation(async (fileId: string) => {
      const file = this.files.get(fileId);
      if (!file) throw notFound();
      return file.content;
    });
    mockCreate.mockImplementation(
      async (input: {
        folderId: string;
        name: string;
        content: string;
        appProperties?: Record<string, string>;
      }) => {
        const id = `drive-file-${this.nextId}`;
        this.nextId += 1;
        const file: FakeFile = {
          id,
          name: input.name,
          content: input.content,
          appProperties: input.appProperties ?? {},
          md5Checksum: md5(input.content),
          version: 1,
          modifiedTime: this.nextTime(),
          size: input.content.length,
        };
        this.files.set(id, file);
        this.createLog.push(input.name);
        return this.summary(file);
      },
    );
    mockUpdate.mockImplementation(
      async (input: {
        fileId: string;
        name: string;
        content: string;
        appProperties?: Record<string, string>;
      }) => {
        const existing = this.files.get(input.fileId);
        if (!existing) throw notFound();
        const file: FakeFile = {
          ...existing,
          name: input.name,
          content: input.content,
          appProperties: input.appProperties ?? existing.appProperties,
          md5Checksum: md5(input.content),
          version: existing.version + 1,
          modifiedTime: this.nextTime(),
          size: input.content.length,
        };
        this.files.set(file.id, file);
        return this.summary(file);
      },
    );
  }

  findRecord(entityType: string, entityId: string): FakeFile {
    const name = recordDriveName(entityType as never, entityId);
    const file = [...this.files.values()].find((entry) => entry.name === name);
    if (!file) throw new Error(`No remote record for ${name}`);
    return file;
  }

  readRecord(entityType: string, entityId: string): RemoteRecord {
    return parseRemoteRecordJson(this.findRecord(entityType, entityId).content, entityType as never);
  }

  overwriteRecord(record: RemoteRecord): void {
    const file = this.findRecord(record.entityType, record.id);
    const content = `${JSON.stringify(record, null, 2)}\n`;
    this.files.set(file.id, {
      ...file,
      content,
      appProperties: recordAppProperties(record),
      md5Checksum: md5(content),
      version: file.version + 1,
      modifiedTime: this.nextTime(),
      size: content.length,
    });
  }

  remoteEdit(entityType: string, entityId: string, patch: Record<string, unknown>): RemoteRecord {
    const current = this.readRecord(entityType, entityId);
    const stamp = this.nextTime();
    const changed = {
      ...current,
      ...patch,
      revision: current.revision + 1,
      updatedAt: stamp,
    } as RemoteRecord;
    // The content hash is stored on the file, so replace after making it valid JSON.
    this.overwriteRecord(changed);
    return changed;
  }

  addRawRecord(record: unknown, options: { content?: string } = {}): FakeFile {
    const recordText = options.content ?? `${JSON.stringify(record, null, 2)}\n`;
    let appProperties: Record<string, string> = { app: 'turbo-task-flow' };
    try {
      appProperties = recordAppProperties(parseRemoteRecordJson(recordText));
    } catch {
      appProperties = { app: 'turbo-task-flow', corrupted: '1' };
    }
    const raw = typeof record === 'object' && record !== null ? (record as Record<string, unknown>) : {};
    const name =
      typeof raw.entityType === 'string' && typeof raw.id === 'string'
        ? recordDriveName(raw.entityType as never, raw.id)
        : `tf1.bad.${Math.random().toString(36).slice(2, 12)}.json`;
    const id = `drive-file-${this.nextId}`;
    this.nextId += 1;
    const file: FakeFile = {
      id,
      name,
      content: recordText,
      appProperties,
      md5Checksum: md5(recordText),
      version: 1,
      modifiedTime: this.nextTime(),
      size: recordText.length,
    };
    this.files.set(id, file);
    return file;
  }

  addUnrelated(name: string, content: string): FakeFile {
    const id = `unrelated-${this.nextId}`;
    this.nextId += 1;
    const file: FakeFile = {
      id,
      name,
      content,
      appProperties: { app: 'someone-else' },
      md5Checksum: md5(content),
      version: 1,
      modifiedTime: this.nextTime(),
      size: content.length,
    };
    this.files.set(id, file);
    return file;
  }

  deleteRecord(entityType: string, entityId: string): void {
    const file = this.findRecord(entityType, entityId);
    this.files.delete(file.id);
  }
}

function newCategoryRecord(id: string, label: string): RemoteRecord {
  return {
    schema: 1,
    entityType: 'category',
    id,
    revision: 1,
    createdAt: '2026-02-01T00:00:00.000Z',
    updatedAt: '2026-02-01T00:00:00.000Z',
    deletedAt: null,
    label,
  };
}

let drive: FakeDrive;

async function resetLocal(): Promise<SqlDriver> {
  await closeDatabaseForTests();
  setDatabaseDriverForTests(new NodeSqliteDriver());
  return getDatabase();
}

async function createBaseTemplate(): Promise<{ categoryId: string; templateId: string }> {
  const category = await createCategory('Editing');
  const templateId = await createTemplate({
    title: 'Edit Video',
    categoryId: category.id,
    coverAsset: 'video-editing',
    customImageId: null,
    description: 'Base template',
    steps: [
      { title: 'Rough cut', notes: 'Tighten it', assetKey: 'scissors', customImageId: null },
      { title: 'Color grade', notes: '', assetKey: 'color-grading', customImageId: null },
    ],
  });
  return { categoryId: category.id, templateId };
}

async function editTemplateTitle(templateId: string, title: string): Promise<void> {
  const current = await getTemplateWithSteps(templateId);
  if (!current) throw new Error('Template missing');
  await updateTemplate(templateId, {
    title,
    categoryId: current.categoryId,
    coverAsset: current.coverAsset,
    customImageId: current.customImageId,
    description: current.description,
    steps: current.steps.map((step) => ({
      id: step.id,
      title: step.title,
      notes: step.notes,
      assetKey: step.assetKey,
      customImageId: step.customImageId,
    })),
  });
}

beforeEach(async () => {
  jest.clearAllMocks();
  drive = new FakeDrive();
  drive.install();
  mockPersistAttachment.mockImplementation(async (input: { contentHash: string }) => ({
    localPath: `file:///mock/${input.contentHash}.jpg`,
    size: 12,
  }));
  await resetLocal();
});

afterEach(async () => {
  await closeDatabaseForTests();
});

describe('pushLocalChanges', () => {
  it('uploads attachments first, then records, publishes the manifest last, and is idempotent', async () => {
    const dataBase64 = 'iVBORw0KGgoAAAANSUhEUg==';
    const contentHash = sha256Hex(dataBase64);
    await saveAttachment({
      id: 'att-00000001',
      contentHash,
      mimeType: 'image/png',
      localPath: 'file:///documents/attachments/a.png',
      dataBase64,
      size: 20,
    });
    const { categoryId, templateId } = await createBaseTemplate();
    drive.addUnrelated('notes.txt', 'unrelated file that must never be touched');
    const first = await pushLocalChanges();
    expect(first.uploaded).toBeGreaterThanOrEqual(5);
    expect(first.conflicts).toBe(0);
    expect(first.manifestWritten).toBe(true);

    // Attachment is uploaded before any record that references it.
    expect(drive.createLog[0]).toBe(recordDriveName('attachment', 'att-00000001'));
    expect(drive.createLog.at(-1)).toBe('task-flows-manifest.json');
    const remoteAttachment = drive.readRecord('attachment', 'att-00000001');
    if (remoteAttachment.entityType !== 'attachment') throw new Error('Wrong record type');
    expect(remoteAttachment.contentHash).toBe(contentHash);
    expect(remoteAttachment.dataBase64).toBe(dataBase64);
    const remoteTemplate = drive.readRecord('template', templateId);
    expect(remoteTemplate).toMatchObject({
      title: 'Edit Video',
      categoryId,
      entityType: 'template',
    });
    const remoteTemplateRecord = drive.readRecord('template', templateId);
    if (remoteTemplateRecord.entityType !== 'template') throw new Error('Wrong record type');
    expect(remoteTemplateRecord.stepOrder).toHaveLength(2);
    for (const stepId of remoteTemplateRecord.stepOrder) {
      expect(drive.readRecord('template_step', stepId)).toMatchObject({ entityType: 'template_step' });
    }
    expect((await getPendingCounts()).outbox).toBe(0);
    expect((await getTemplateWithSteps(templateId))?.dirty).toBe(false);
    expect(await listSyncConflicts()).toHaveLength(0);
    // Unrelated Drive content remains untouched.
    expect([...drive.files.values()].some((file) => file.name === 'notes.txt')).toBe(true);

    const countAfterFirst = drive.files.size;
    const logLength = drive.createLog.length;
    const second = await pushLocalChanges();
    expect(second).toMatchObject({ uploaded: 0, conflicts: 0, manifestWritten: false });
    expect(drive.files.size).toBe(countAfterFirst);
    expect(drive.createLog).toHaveLength(logLength);
  });

  it('keeps the persistent outbox when the network fails and flushes on retry', async () => {
    await createCategory('Offline Category');
    expect((await getPendingCounts()).outbox).toBe(1);
    drive.failList = Object.assign(new Error('offline'), { code: 'network' });
    await expect(pushLocalChanges()).rejects.toThrow(/offline/i);
    expect((await getPendingCounts()).outbox).toBe(1);
    expect((await listOutboxEntries())[0]).toMatchObject({ entityType: 'category', attempts: 0 });
    drive.failList = null;
    const summary = await pushLocalChanges();
    expect(summary.uploaded).toBe(1);
    expect((await getPendingCounts()).outbox).toBe(0);
    expect((await listCategories()).some((category) => category.label === 'Offline Category')).toBe(true);
  });

  it('uploads tombstones for records deleted offline before they were ever pushed', async () => {
    const { templateId } = await createBaseTemplate();
    await deleteTemplate(templateId);
    expect(await getTemplateWithSteps(templateId)).toBeNull();
    await pushLocalChanges();
    expect((await getPendingCounts()).outbox).toBe(0);
    const tombstone = drive.readRecord('template', templateId);
    expect(tombstone.deletedAt).toBeTruthy();
    // Its steps were tombstoned too, so a fresh device will not resurrect the template.
    if (tombstone.entityType !== 'template') throw new Error('Wrong record type');
    for (const stepId of tombstone.stepOrder) {
      expect(drive.readRecord('template_step', stepId).deletedAt).toBeTruthy();
    }
  });

  it('retains the final local state when a record is pushed after rapid edits', async () => {
    const category = await createCategory('Offline Category');
    const templateId = await createTemplate({
      title: 'A',
      categoryId: category.id,
      coverAsset: null,
      customImageId: null,
      description: '',
      steps: [{ title: 'Step', notes: '', assetKey: null, customImageId: null }],
    });
    const draft = (await getTemplateWithSteps(templateId))!;
    // Rapid edits while offline collapse into one final outbox entry.
    await updateTemplate(
      templateId,
      {
        title: 'B',
        categoryId: category.id,
        coverAsset: null,
        customImageId: null,
        description: '',
        steps: [
          {
            id: draft.steps[0].id,
            title: 'Step two',
            notes: '',
            assetKey: null,
            customImageId: null,
          },
        ],
      },
    );
    expect((await getPendingCounts()).outbox).toBeGreaterThan(0);
    await pushLocalChanges();
    // Template record was uploaded after its latest title edit.
    const templatesInDrive = [...drive.files.values()]
      .filter((file) => file.name.startsWith('tf1.tpl.'))
      .map((file) => parseRemoteRecordJson(file.content));
    expect(
      templatesInDrive.some((record) => record.entityType === 'template' && record.title === 'B'),
    ).toBe(true);
    expect(templatesInDrive).toHaveLength(1);
    expect(drive.readRecord('template_step', draft.steps[0].id)).toMatchObject({
      title: 'Step two',
    });
    expect((await getPendingCounts()).outbox).toBe(0);
  });

  it('detects incompatible remote edits, and Keep Local overwrites Drive after explicit resolution', async () => {
    const { templateId } = await createBaseTemplate();
    await pushLocalChanges();
    const remote = drive.remoteEdit('template', templateId, { title: 'Remote title' });
    expect(remote.revision).toBe(2);
    await editTemplateTitle(templateId, 'My local title');
    const pushed = await pushLocalChanges();
    expect(pushed.conflicts).toBe(1);
    expect(pushed.uploaded).toBe(0);
    const conflicts = await listSyncConflicts();
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({
      entityType: 'template',
      entityId: templateId,
      localRevision: 2,
      remoteRevision: 2,
    });
    // Neither side was overwritten by the detection.
    expect((await getTemplateWithSteps(templateId))?.title).toBe('My local title');
    expect(drive.readRecord('template', templateId)).toMatchObject({ title: 'Remote title' });
    expect((await getPendingCounts()).outbox).toBe(0);

    const resolution = await resolveConflictKeepLocal('template', templateId);
    expect(resolution.remoteFound).toBe(true);
    const queued = await getPendingCounts();
    expect(queued.outbox).toBeGreaterThan(0);
    const pushedAgain = await pushLocalChanges();
    expect(pushedAgain.uploaded).toBe(1);
    expect(pushedAgain.conflicts).toBe(0);
    expect((await listSyncConflicts())).toHaveLength(0);
    expect(drive.readRecord('template', templateId)).toMatchObject({ title: 'My local title' });
  });

  it('resolves a conflict with the Drive copy only when the user chooses it', async () => {
    const { templateId } = await createBaseTemplate();
    await pushLocalChanges();
    drive.remoteEdit('template', templateId, { title: 'Drive wins' });
    await editTemplateTitle(templateId, 'Local loses');
    await pushLocalChanges();
    expect(await listSyncConflicts()).toHaveLength(1);
    const result = await resolveConflictUseRemote('template', templateId);
    expect(result).toEqual({ applied: true, removed: false });
    expect((await getTemplateWithSteps(templateId))?.title).toBe('Drive wins');
    expect(await listSyncConflicts()).toHaveLength(0);
    expect((await getPendingCounts()).outbox).toBe(0);
    expect((await checkDataUpdates()).items).toHaveLength(0);
  });

  it('surfaces a conflict for invalid remote JSON and can still keep the local version explicitly', async () => {
    const { templateId } = await createBaseTemplate();
    await pushLocalChanges();
    await editTemplateTitle(templateId, 'Local safe copy');
    const file = drive.findRecord('template', templateId);
    drive.files.set(file.id, {
      ...file,
      content: '{ invalid JSON',
      appProperties: { app: 'turbo-task-flow', revision: '2', entityId: templateId, entityType: 'template' },
      md5Checksum: md5('{ invalid JSON'),
    });
    const pushed = await pushLocalChanges();
    expect(pushed.conflicts).toBe(1);
    expect((await listSyncConflicts())[0]?.remotePayload).toBe('{ invalid JSON');
    expect((await getTemplateWithSteps(templateId))?.title).toBe('Local safe copy');
    // Keep Local is an explicit path that can replace an unreadable Drive copy.
    await resolveConflictKeepLocal('template', templateId);
    const pushedAgain = await pushLocalChanges();
    expect(pushedAgain.uploaded).toBe(1);
    expect(drive.readRecord('template', templateId)).toMatchObject({ title: 'Local safe copy' });
  });
});

describe('manual pull', () => {
  it('checks without changing local data, then applies updates/new/removals with a backup', async () => {
    const { templateId } = await createBaseTemplate();
    await pushLocalChanges();
    const localBefore = (await getTemplateWithSteps(templateId))!;
    const stepToRemoveId = localBefore.steps[1].id;
    drive.remoteEdit('template', templateId, { title: 'Remote revised', description: 'From Drive' });
    drive.remoteEdit('template_step', localBefore.steps[0].id, { title: 'Remote step title' });
    drive.addRawRecord(newCategoryRecord('cat-remote-0001', 'Filming'));
    drive.deleteRecord('template_step', stepToRemoveId);

    const plan = await checkDataUpdates();
    expect(plan.newCount).toBe(1);
    expect(plan.updatedCount).toBe(2);
    expect(plan.removedCount).toBe(1);
    expect(plan.conflictCount).toBe(0);
    expect((await getTemplateWithSteps(templateId))?.title).toBe('Edit Video');
    expect((await listCategories()).some((category) => category.label === 'Filming')).toBe(false);
    expect(await getLatestSyncBackup()).toBeNull();

    const result = await applyDataUpdatePlan(plan);
    expect(result).toMatchObject({ created: 1, updated: 2, removed: 1, conflicts: 0, skipped: 0 });
    expect(result.backupId).toBeTruthy();
    const updated = (await getTemplateWithSteps(templateId))!;
    expect(updated.title).toBe('Remote revised');
    expect(updated.description).toBe('From Drive');
    expect(updated.steps.map((step) => step.title)).toEqual(['Remote step title']);
    expect(updated.steps.some((step) => step.id === stepToRemoveId)).toBe(false);
    expect((await listCategories()).some((category) => category.label === 'Filming')).toBe(true);
    expect(await getLatestSyncBackup()).not.toBeNull();
    expect((await getPendingCounts()).outbox).toBe(0);
    const nextPlan = await checkDataUpdates();
    expect(nextPlan.items).toHaveLength(0);

    // The pre-pull backup can restore local data and queues the restored state for upload.
    const backup = await getLatestSyncBackup();
    await restoreSyncBackup(backup!.id);
    expect((await getTemplateWithSteps(templateId))?.title).toBe('Edit Video');
    expect((await listCategories()).some((category) => category.label === 'Filming')).toBe(false);
    expect((await getPendingCounts()).outbox).toBeGreaterThan(0);
  });

  it('preserves local edits as conflicts instead of downloading over them', async () => {
    const { templateId } = await createBaseTemplate();
    await pushLocalChanges();
    drive.remoteEdit('template', templateId, { title: 'Remote version' });
    await editTemplateTitle(templateId, 'Local pending version');
    const plan = await checkDataUpdates();
    expect(plan.conflictCount).toBe(1);
    expect(plan.updatedCount).toBe(0);
    const summary = await applyDataUpdatePlan(plan);
    expect(summary).toMatchObject({ created: 0, updated: 0, removed: 0, conflicts: 1 });
    expect((await getTemplateWithSteps(templateId))?.title).toBe('Local pending version');
    expect(drive.readRecord('template', templateId)).toMatchObject({ title: 'Remote version' });
    expect(await listSyncConflicts()).toHaveLength(1);
    expect((await getPendingCounts()).outbox).toBe(0);
  });

  it('aborts the whole apply when one remote record is invalid, without partial writes', async () => {
    const valid = newCategoryRecord('cat-remote-0002', 'Valid Category');
    drive.addRawRecord(valid);
    drive.addRawRecord(
      {
        schema: 1,
        entityType: 'category',
        id: 'cat-remote-0003',
        revision: 1,
        createdAt: '2026-02-01T00:00:00.000Z',
        updatedAt: '2026-02-01T00:00:00.000Z',
        deletedAt: null,
        label: '',
      },
    );
    const plan = await checkDataUpdates();
    expect(plan.newCount).toBe(2);
    await expect(applyDataUpdatePlan(plan)).rejects.toThrow(RemoteDataError);
    expect(await getCategory('cat-remote-0002')).toBeNull();
    expect(await getCategory('cat-remote-0003')).toBeNull();
    expect(await getLatestSyncBackup()).toBeNull();
    expect(await listSyncConflicts()).toHaveLength(0);
  });

  it('downloads attachments before their referencing records and recovers files on a second device', async () => {
    const dataBase64 = 'iVBORw0KGgoAAAANSUhEUg==';
    const contentHash = sha256Hex(dataBase64);
    await saveAttachment({
      id: 'att-00000002',
      contentHash,
      mimeType: 'image/png',
      localPath: 'file:///documents/attachments/a.png',
      dataBase64,
      size: 20,
    });
    const { templateId } = await createBaseTemplate();
    await writeAttachmentCover(templateId, 'att-00000002');
    await pushLocalChanges();
    expect(drive.files.size).toBeGreaterThanOrEqual(6);

    // A second "device" has an empty local database and downloads the same Drive folder.
    await resetLocal();
    mockPersistAttachment.mockClear();
    const plan = await checkDataUpdates();
    expect(plan.conflictCount).toBe(0);
    const summary = await applyDataUpdatePlan(plan);
    expect(summary.created).toBe(plan.newCount);
    expect(mockPersistAttachment).toHaveBeenCalled();
    const attachment = await getAttachment('att-00000002');
    expect(attachment?.contentHash).toBe(contentHash);
    expect(attachment?.localPath).toBe(`file:///mock/${contentHash}.jpg`);
    expect(attachment?.dataBase64).toBe(dataBase64);
    const template = await getTemplateWithSteps(templateId);
    expect(template?.title).toBe('Edit Video');
  });

  it('reports an up-to-date folder without downloads', async () => {
    await createBaseTemplate();
    await pushLocalChanges();
    const plan = await checkDataUpdates();
    expect(plan.items).toHaveLength(0);
    expect(plan.newCount + plan.updatedCount + plan.removedCount + plan.conflictCount).toBe(0);
    expect((await getPendingCounts()).outbox).toBe(0);
  });
});

async function writeAttachmentCover(templateId: string, attachmentId: string): Promise<void> {
  const current = await getTemplateWithSteps(templateId);
  if (!current) return;
  await updateTemplate(templateId, {
    title: current.title,
    categoryId: current.categoryId,
    coverAsset: null,
    customImageId: attachmentId,
    description: current.description,
    steps: current.steps.map((step) => ({
      id: step.id,
      title: step.title,
      notes: step.notes,
      assetKey: step.assetKey,
      customImageId: step.customImageId,
    })),
  });
}

describe('starter sync merge', () => {
  it('adopts a newer remote example copy after reinstall instead of duplicating or conflicting', async () => {
    await closeDatabaseForTests();
    setDatabaseDriverForTests(new NodeSqliteDriver());
    await getDatabase();
    await ensureSeedData();
    const firstPush = await pushLocalChanges();
    expect(firstPush.conflicts).toBe(0);
    expect((await getPendingCounts()).outbox).toBe(0);
    const starterId = STARTER_TEMPLATES[0].id;
    expect((await getTemplateWithSteps(starterId))?.title).toBe('Edit YouTube Video');
    drive.remoteEdit('template', starterId, { title: 'Edit YouTube Video — My Cut' });

    // Simulate a fresh install: same deterministic starter IDs/timestamps, no user edits.
    await closeDatabaseForTests();
    setDatabaseDriverForTests(new NodeSqliteDriver());
    await getDatabase();
    await ensureSeedData();
    expect((await getPendingCounts()).outbox).toBe(26);
    const remoteFilesBefore = drive.files.size;
    const push = await pushLocalChanges();
    expect(push.conflicts).toBe(0);
    expect((await getPendingCounts()).outbox).toBe(0);
    const adopted = await getTemplateWithSteps(starterId);
    expect(adopted?.title).toBe('Edit YouTube Video — My Cut');
    const matchingFiles = [...drive.files.values()].filter(
      (file) => file.name === recordDriveName('template', starterId),
    );
    expect(matchingFiles).toHaveLength(1);
    expect(drive.files.size).toBe(remoteFilesBefore);
  });

  it('adopts a remote example deletion for pristine seeds', async () => {
    await closeDatabaseForTests();
    setDatabaseDriverForTests(new NodeSqliteDriver());
    await getDatabase();
    await ensureSeedData();
    await pushLocalChanges();
    const starterId = STARTER_TEMPLATES[0].id;
    drive.remoteEdit('template', starterId, {
      deletedAt: '2026-03-01T00:00:00.000Z',
    });

    await closeDatabaseForTests();
    setDatabaseDriverForTests(new NodeSqliteDriver());
    await getDatabase();
    await ensureSeedData();
    const push = await pushLocalChanges();
    expect(push.conflicts).toBe(0);
    expect(await getTemplateWithSteps(starterId)).toBeNull();
    expect((await listTemplatesWithSteps()).map((template) => template.title)).toEqual([
      'Sew Jacket Lining',
    ]);
  });
});
