/** @jest-environment node */
import {
  MAX_ATTACHMENT_BASE64_CHARS,
  RemoteDataError,
  appPropertyLabel,
  parseRecordDriveName,
  parseRemoteRecord,
  parseRemoteRecordJson,
  recordAppProperties,
  recordContentHash,
  recordDriveName,
  recordLabel,
  toRemoteRecord,
  truncateUtf8,
  type AttachmentRemoteRecord,
  type CategoryRemoteRecord,
  type InstanceRemoteRecord,
  type RemoteRecord,
  type TemplateRemoteRecord,
  type TemplateStepRemoteRecord,
} from '@/domain/remoteRecords';
import type { Category, Template } from '@/domain/models';
import { sha256Hex } from '@/lib/sha256';

const stamp = '2026-01-02T03:04:05.000Z';

function base(id: string) {
  return {
    schema: 1 as const,
    revision: 1,
    createdAt: stamp,
    updatedAt: stamp,
    deletedAt: null,
  };
}

function categoryRecord(): CategoryRemoteRecord {
  return { ...base('cat-00000001'), entityType: 'category', id: 'cat-00000001', label: 'Editing' };
}

function categoryEntity(): Category {
  return {
    id: 'cat-00000001',
    label: 'Editing',
    createdAt: stamp,
    updatedAt: stamp,
    deletedAt: null,
    revision: 1,
    baseRevision: 0,
    baseHash: null,
    remoteFileId: null,
    remoteFingerprint: null,
    dirty: true,
    syncedAt: null,
  };
}

function templateRecord(): TemplateRemoteRecord {
  return {
    ...base('tpl-00000001'),
    entityType: 'template',
    id: 'tpl-00000001',
    title: 'Edit Video',
    categoryId: 'cat-00000001',
    coverAsset: 'video-editing',
    customImageId: null,
    description: 'Example',
    stepOrder: ['stp-00000001'],
  };
}

function templateEntity(): Template {
  return {
    id: 'tpl-00000001',
    title: 'Edit Video',
    categoryId: 'cat-00000001',
    coverAsset: 'video-editing',
    customImageId: null,
    description: 'Example',
    stepOrder: ['stp-00000001'],
    createdAt: stamp,
    updatedAt: stamp,
    deletedAt: null,
    revision: 1,
    baseRevision: 0,
    baseHash: null,
    remoteFileId: null,
    remoteFingerprint: null,
    dirty: true,
    syncedAt: null,
  };
}

function instanceRecord(): InstanceRemoteRecord {
  return {
    ...base('tsk-00000001'),
    entityType: 'instance',
    id: 'tsk-00000001',
    title: 'Y2K Video',
    sourceTemplateId: 'tpl-00000001',
    sourceTemplateTitle: 'Edit Video',
    categoryId: 'cat-00000001',
    categoryLabel: 'Editing',
    coverAsset: 'video-editing',
    customImageId: null,
    description: 'Example',
    snapshot: {
      templateId: 'tpl-00000001',
      title: 'Edit Video',
      description: 'Example',
      coverAsset: 'video-editing',
      customImageId: null,
      categoryId: 'cat-00000001',
      categoryLabel: 'Editing',
      steps: [
        {
          sourceStepId: 'stp-00000001',
          parentSourceStepId: null,
          title: 'Rough cut',
          notes: 'Keep it tight',
          assetKey: 'scissors',
          customImageId: null,
        },
      ],
    },
    status: 'active',
    instanceNote: '',
    completedAt: null,
  };
}

function attachmentRecord(): AttachmentRemoteRecord {
  const dataBase64 = '/9j/4AAQSkZJRgABAQAAAQABAAD/';
  return {
    ...base('att-00000001'),
    entityType: 'attachment',
    id: 'att-00000001',
    contentHash: sha256Hex(dataBase64),
    mimeType: 'image/jpeg',
    dataBase64,
    size: 16,
  };
}

describe('Drive record names and app properties', () => {
  it('round-trips every entity type', () => {
    const entities = [
      ['category', '11111111-1111-4111-8111-111111111111'],
      ['template', '22222222-2222-4222-8222-222222222222'],
      ['template_step', '33333333-3333-4333-8333-333333333333'],
      ['instance', '44444444-4444-4444-8444-444444444444'],
      ['instance_step', '55555555-5555-4555-8555-555555555555'],
      ['attachment', '66666666-6666-4666-8666-666666666666'],
    ] as const;
    for (const [type, id] of entities) {
      const name = recordDriveName(type, id);
      expect(name).toMatch(/^tf1\.(cat|tpl|stp|tsk|ist|att)\..*\.json$/);
      expect(parseRecordDriveName(name)).toEqual({ entityType: type, entityId: id });
      expect(parseRecordDriveName(name.replace('.json', '.md'))).toBeNull();
    }
  });

  it('ignores manifests and unrelated files', () => {
    expect(parseRecordDriveName('task-flows-manifest.json')).toBeNull();
    expect(parseRecordDriveName('latest.json')).toBeNull();
    expect(parseRecordDriveName('tf1.bad.11111111-1111-4111-8111-111111111111.json')).toBeNull();
    expect(parseRecordDriveName('tf1.tpl.short.json')).toBeNull();
  });

  it('stores compact labels and content metadata', () => {
    const record = categoryRecord();
    const props = recordAppProperties(record);
    expect(props).toMatchObject({
      app: 'turbo-task-flow',
      entityType: 'category',
      entityId: 'cat-00000001',
      revision: '1',
      deleted: '0',
      hash: recordContentHash(record),
      label: 'Editing',
    });
    expect(truncateUtf8('😀😀😀', 7)).toBe('😀');
    expect(Buffer.byteLength(appPropertyLabel({ ...templateRecord(), title: 'x'.repeat(150) }))).toBeLessThanOrEqual(110);
  });
});

describe('local-to-remote conversion and validation', () => {
  it('converts local entities without device paths', () => {
    const entity = templateEntity();
    expect(toRemoteRecord('template', entity)).toEqual(templateRecord());
    expect(recordLabel(toRemoteRecord('category', categoryEntity()))).toBe('Editing');
  });

  it('round-trips categories, templates, steps, instances and attachments', () => {
    const records: RemoteRecord[] = [
      categoryRecord(),
      templateRecord(),
      {
        ...base('stp-00000001'),
        entityType: 'template_step',
        id: 'stp-00000001',
        templateId: 'tpl-00000001',
        parentStepId: null,
        sortOrder: 0,
        title: 'Rough cut',
        notes: 'Keep it tight',
        assetKey: 'scissors',
        customImageId: null,
      } satisfies TemplateStepRemoteRecord,
      instanceRecord(),
      {
        ...base('ist-00000001'),
        entityType: 'instance_step',
        id: 'ist-00000001',
        instanceId: 'tsk-00000001',
        sourceStepId: 'stp-00000001',
        parentInstanceStepId: null,
        sortOrder: 0,
        title: 'Rough cut',
        notes: 'Keep it tight',
        assetKey: 'scissors',
        customImageId: null,
        checked: false,
        checkedAt: null,
      },
      attachmentRecord(),
    ];
    for (const record of records) {
      expect(parseRemoteRecord(record, record.entityType)).toEqual(record);
      expect(parseRemoteRecordJson(JSON.stringify(record), record.entityType)).toEqual(record);
    }
  });

  it('rejects invalid or hostile records', () => {
    expect(() => parseRemoteRecord({ ...categoryRecord(), schema: 2 })).toThrow(RemoteDataError);
    expect(() => parseRemoteRecord({ ...categoryRecord(), revision: 0 })).toThrow(RemoteDataError);
    expect(() => parseRemoteRecord({ ...categoryRecord(), revision: 1.5 })).toThrow(RemoteDataError);
    expect(() => parseRemoteRecord({ ...categoryRecord(), label: '' })).toThrow(RemoteDataError);
    expect(() => parseRemoteRecord({ ...templateRecord(), stepOrder: 'nope' })).toThrow(RemoteDataError);
    expect(() =>
      parseRemoteRecord({ ...instanceRecord(), status: 'deleted' }),
    ).toThrow(RemoteDataError);
    expect(() =>
      parseRemoteRecord({ ...instanceRecord(), snapshot: { ...instanceRecord().snapshot, steps: [{ title: 1 }] } }),
    ).toThrow(RemoteDataError);
    expect(() => parseRemoteRecord({ ...attachmentRecord(), contentHash: 'a'.repeat(64) })).toThrow(
      RemoteDataError,
    );
    expect(() =>
      parseRemoteRecord({ ...attachmentRecord(), mimeType: 'application/javascript' }),
    ).toThrow(RemoteDataError);
    expect(() =>
      parseRemoteRecord({
        ...attachmentRecord(),
        dataBase64: 'A'.repeat(MAX_ATTACHMENT_BASE64_CHARS + 2),
      }),
    ).toThrow(RemoteDataError);
    expect(() => parseRemoteRecordJson('{not json')).toThrow(RemoteDataError);
    expect(() => parseRemoteRecord(categoryRecord(), 'template')).toThrow(RemoteDataError);
  });

  it('accepts deletion tombstones', () => {
    const record = { ...categoryRecord(), deletedAt: stamp };
    expect(parseRemoteRecord(record).deletedAt).toBe(stamp);
  });

  it('keeps optional subtask relations backward compatible', () => {
    const legacy = {
      ...base('ist-00000001'),
      entityType: 'instance_step' as const,
      id: 'ist-00000001',
      instanceId: 'tsk-00000001',
      sourceStepId: 'stp-00000001',
      sortOrder: 0,
      title: 'Legacy step',
      notes: '',
      assetKey: null,
      customImageId: null,
      checked: false,
      checkedAt: null,
    };
    expect(parseRemoteRecord(legacy, 'instance_step')).toMatchObject({
      parentInstanceStepId: null,
    });
    expect(
      parseRemoteRecord(
        { ...legacy, parentInstanceStepId: 'ist-00000002' },
        'instance_step',
      ),
    ).toMatchObject({ parentInstanceStepId: 'ist-00000002' });
    expect(() =>
      parseRemoteRecord({ ...legacy, parentInstanceStepId: 'ist-00000001' }, 'instance_step'),
    ).toThrow(RemoteDataError);
  });

  it('keeps template-step and snapshot subtask relations', () => {
    const rootId = 'stp-00000001';
    const childId = 'stp-00000002';
    const legacyTemplateStep = {
      ...base(rootId),
      entityType: 'template_step' as const,
      id: rootId,
      templateId: 'tpl-00000001',
      sortOrder: 0,
      title: 'Root',
      notes: '',
      assetKey: null,
      customImageId: null,
    };
    expect(parseRemoteRecord(legacyTemplateStep, 'template_step')).toMatchObject({
      parentStepId: null,
    });
    expect(
      parseRemoteRecord(
        { ...legacyTemplateStep, parentStepId: childId },
        'template_step',
      ),
    ).toMatchObject({ parentStepId: childId });
    expect(() =>
      parseRemoteRecord(
        { ...legacyTemplateStep, parentStepId: rootId },
        'template_step',
      ),
    ).toThrow(/own parent/i);

    const source = instanceRecord().snapshot.steps[0];
    const snapshot = {
      ...instanceRecord().snapshot,
      steps: [
        { ...source, sourceStepId: rootId, parentSourceStepId: null },
        { ...source, sourceStepId: childId, parentSourceStepId: rootId },
      ],
    };
    expect(
      (parseRemoteRecord({ ...instanceRecord(), snapshot }, 'instance') as InstanceRemoteRecord)
        .snapshot.steps[1].parentSourceStepId,
    ).toBe(rootId);

    const legacySnapshot = {
      ...snapshot,
      steps: snapshot.steps.map((step) => ({
        sourceStepId: step.sourceStepId,
        title: step.title,
        notes: step.notes,
        assetKey: step.assetKey,
        customImageId: step.customImageId,
      })),
    };
    expect(
      (
        parseRemoteRecord(
          { ...instanceRecord(), snapshot: legacySnapshot },
          'instance',
        ) as InstanceRemoteRecord
      ).snapshot.steps[0].parentSourceStepId,
    ).toBeNull();
  });

  it('rejects broken or too-deep remote snapshot subtask trees', () => {
    const source = instanceRecord().snapshot.steps[0];
    const missingParent = {
      ...instanceRecord().snapshot,
      steps: [{ ...source, parentSourceStepId: 'stp-missing-1' }],
    };
    expect(() =>
      parseRemoteRecord({ ...instanceRecord(), snapshot: missingParent }, 'instance'),
    ).toThrow(/missing parent/i);

    const cycle = {
      ...instanceRecord().snapshot,
      steps: [
        { ...source, sourceStepId: 'stp-00000001', parentSourceStepId: 'stp-00000002' },
        { ...source, sourceStepId: 'stp-00000002', parentSourceStepId: 'stp-00000001' },
      ],
    };
    expect(() =>
      parseRemoteRecord({ ...instanceRecord(), snapshot: cycle }, 'instance'),
    ).toThrow(/subtask cycle/i);

    const deep = {
      ...instanceRecord().snapshot,
      steps: Array.from({ length: 7 }, (_, index) => ({
        ...source,
        sourceStepId: `stp-deep-000${index}`,
        parentSourceStepId: index === 0 ? null : `stp-deep-000${index - 1}`,
      })),
    };
    expect(() =>
      parseRemoteRecord({ ...instanceRecord(), snapshot: deep }, 'instance'),
    ).toThrow(/5 levels deep/i);
  });
});
