import { DATA_RECORD_PREFIX, DATA_SCHEMA_VERSION } from '@/config';
import { MAX_SUBTASK_LAYERS } from '@/domain/checklistTree';
import {
  ENTITY_TYPES,
  type Attachment,
  type Category,
  type EntityType,
  type InstanceStep,
  type SnapshotStep,
  type TaskInstance,
  type TaskStatus,
  type Template,
  type TemplateSnapshot,
  type TemplateStep,
} from '@/domain/models';
import { sha256Hex } from '@/lib/sha256';
import { stableStringify } from '@/lib/stableStringify';

const ENTITY_CODES: Record<EntityType, string> = {
  category: 'cat',
  template: 'tpl',
  template_step: 'stp',
  instance: 'tsk',
  instance_step: 'ist',
  attachment: 'att',
};

const CODE_TO_ENTITY: Record<string, EntityType> = Object.fromEntries(
  Object.entries(ENTITY_CODES).map(([entity, code]) => [code, entity as EntityType]),
);

const ID_PATTERN = /^[A-Za-z0-9_-]{8,80}$/;
const ASSET_KEY_PATTERN = /^[a-z0-9-]{1,40}$/;
const HASH_PATTERN = /^[a-f0-9]{64}$/i;
const MIME_PATTERN = /^image\/(jpeg|jpg|png|webp|gif)$/i;
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
const MAX_TEXT = 4_000;
const MAX_TITLE = 200;
const MAX_STEPS = 500;
export const MAX_ATTACHMENT_BASE64_CHARS = 4_000_000;

export const REMOTE_STATUSES: readonly TaskStatus[] = ['active', 'paused', 'completed', 'archived'];

export class RemoteDataError extends Error {
  code: 'invalid';

  constructor(message: string) {
    super(message);
    this.name = 'RemoteDataError';
    this.code = 'invalid';
  }
}

type BaseRemote = {
  schema: typeof DATA_SCHEMA_VERSION;
  entityType: EntityType;
  id: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};

export type CategoryRemoteRecord = BaseRemote & {
  entityType: 'category';
  label: string;
};

export type TemplateRemoteRecord = BaseRemote & {
  entityType: 'template';
  title: string;
  categoryId: string;
  coverAsset: string | null;
  customImageId: string | null;
  description: string;
  stepOrder: string[];
};

export type TemplateStepRemoteRecord = BaseRemote & {
  entityType: 'template_step';
  templateId: string;
  parentStepId: string | null;
  sortOrder: number;
  title: string;
  notes: string;
  assetKey: string | null;
  customImageId: string | null;
};

export type InstanceRemoteRecord = BaseRemote & {
  entityType: 'instance';
  title: string;
  sourceTemplateId: string | null;
  sourceTemplateTitle: string;
  categoryId: string;
  categoryLabel: string;
  coverAsset: string | null;
  customImageId: string | null;
  description: string;
  snapshot: TemplateSnapshot;
  status: TaskStatus;
  instanceNote: string;
  completedAt: string | null;
};

export type InstanceStepRemoteRecord = BaseRemote & {
  entityType: 'instance_step';
  instanceId: string;
  sourceStepId: string | null;
  parentInstanceStepId: string | null;
  sortOrder: number;
  title: string;
  notes: string;
  assetKey: string | null;
  customImageId: string | null;
  checked: boolean;
  checkedAt: string | null;
};

export type AttachmentRemoteRecord = BaseRemote & {
  entityType: 'attachment';
  contentHash: string;
  mimeType: string;
  dataBase64: string;
  size: number;
};

export type RemoteRecord =
  | CategoryRemoteRecord
  | TemplateRemoteRecord
  | TemplateStepRemoteRecord
  | InstanceRemoteRecord
  | InstanceStepRemoteRecord
  | AttachmentRemoteRecord;

export function remoteRecordCode(entityType: EntityType): string {
  return ENTITY_CODES[entityType];
}

export function recordDriveName(entityType: EntityType, entityId: string): string {
  return `${DATA_RECORD_PREFIX}.${ENTITY_CODES[entityType]}.${entityId}.json`;
}

export function parseRecordDriveName(
  name: string,
): { entityType: EntityType; entityId: string } | null {
  const prefix = `${DATA_RECORD_PREFIX}.`;
  if (!name.startsWith(prefix) || !name.endsWith('.json')) return null;
  const parts = name.slice(prefix.length, -'.json'.length).split('.');
  if (parts.length !== 2) return null;
  const [code, entityId] = parts;
  const entityType = CODE_TO_ENTITY[code];
  if (!entityType || !ID_PATTERN.test(entityId)) return null;
  return { entityType, entityId };
}

export function isRecordKey(entityType: EntityType, entityId: string): boolean {
  return ID_PATTERN.test(entityId) && ENTITY_TYPES.includes(entityType);
}

function assertRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new RemoteDataError('Remote record is not a JSON object.');
  }
  return value as Record<string, unknown>;
}

function text(
  record: Record<string, unknown>,
  key: string,
  options: { allowEmpty?: boolean; max?: number } = {},
): string {
  const value = record[key];
  if (typeof value !== 'string') throw new RemoteDataError(`Field "${key}" must be text.`);
  if (!options.allowEmpty && !value.trim()) {
    throw new RemoteDataError(`Field "${key}" cannot be empty.`);
  }
  if (value.length > (options.max ?? MAX_TEXT)) {
    throw new RemoteDataError(`Field "${key}" is too long.`);
  }
  return value;
}

function idValue(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  if (typeof value !== 'string' || !ID_PATTERN.test(value)) {
    throw new RemoteDataError(`Field "${key}" is not a valid record ID.`);
  }
  return value;
}

function nullableId(record: Record<string, unknown>, key: string): string | null {
  if (record[key] === null) return null;
  return idValue(record, key);
}

/**
 * Adds a new nullable relation without invalidating older records that predate
 * it. A missing property is treated the same as an explicit null.
 */
function optionalNullableId(record: Record<string, unknown>, key: string): string | null {
  if (record[key] === undefined || record[key] === null) return null;
  return idValue(record, key);
}

function timestamp(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
    throw new RemoteDataError(`Field "${key}" is not a valid timestamp.`);
  }
  return value;
}

function nullableTimestamp(record: Record<string, unknown>, key: string): string | null {
  if (record[key] === null) return null;
  return timestamp(record, key);
}

function integer(record: Record<string, unknown>, key: string, min = 0): number {
  const value = record[key];
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) {
    throw new RemoteDataError(`Field "${key}" is not a valid integer.`);
  }
  return value;
}

function bool(record: Record<string, unknown>, key: string): boolean {
  const value = record[key];
  if (typeof value !== 'boolean') throw new RemoteDataError(`Field "${key}" must be true or false.`);
  return value;
}

function assetKey(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  if (value === null) return null;
  if (typeof value !== 'string' || !ASSET_KEY_PATTERN.test(value)) {
    throw new RemoteDataError(`Field "${key}" is not a valid built-in illustration key.`);
  }
  return value;
}

function stripBase(record: Record<string, unknown>): BaseRemote {
  if (record.schema !== DATA_SCHEMA_VERSION) {
    throw new RemoteDataError(
      `Unsupported remote schema version: ${String(record.schema ?? 'missing')}.`,
    );
  }
  const entityType = record.entityType;
  if (typeof entityType !== 'string' || !ENTITY_TYPES.includes(entityType as EntityType)) {
    throw new RemoteDataError('Remote record has an unknown entity type.');
  }
  return {
    schema: DATA_SCHEMA_VERSION,
    entityType: entityType as EntityType,
    id: idValue(record, 'id'),
    revision: integer(record, 'revision', 1),
    createdAt: timestamp(record, 'createdAt'),
    updatedAt: timestamp(record, 'updatedAt'),
    deletedAt: nullableTimestamp(record, 'deletedAt'),
  };
}

function validateSnapshotStep(value: unknown): SnapshotStep {
  const step = assertRecord(value);
  const sourceStepId = idValue(step, 'sourceStepId');
  const parentSourceStepId = optionalNullableId(step, 'parentSourceStepId');
  if (parentSourceStepId === sourceStepId) {
    throw new RemoteDataError('A template snapshot step cannot be its own parent.');
  }
  return {
    sourceStepId,
    parentSourceStepId,
    title: text(step, 'title', { max: MAX_TITLE }),
    notes: text(step, 'notes', { allowEmpty: true }),
    assetKey: assetKey(step, 'assetKey'),
    customImageId: nullableId(step, 'customImageId'),
  };
}

function validateSnapshot(value: unknown): TemplateSnapshot {
  const snapshot = assertRecord(value);
  const stepsValue = snapshot.steps;
  if (!Array.isArray(stepsValue) || stepsValue.length > MAX_STEPS) {
    throw new RemoteDataError('Template snapshot steps are invalid.');
  }
  const steps = stepsValue.map(validateSnapshotStep);
  const parentById = new Map(steps.map((step) => [step.sourceStepId, step.parentSourceStepId]));
  if (parentById.size !== steps.length) {
    throw new RemoteDataError('Template snapshot contains duplicate step IDs.');
  }
  for (const step of steps) {
    let parentId = step.parentSourceStepId;
    let depth = 0;
    const seen = new Set<string>([step.sourceStepId]);
    while (parentId) {
      if (seen.has(parentId)) {
        throw new RemoteDataError('Template snapshot contains a subtask cycle.');
      }
      if (!parentById.has(parentId)) {
        throw new RemoteDataError('Template snapshot references a missing parent step.');
      }
      seen.add(parentId);
      depth += 1;
      if (depth > MAX_SUBTASK_LAYERS) {
        throw new RemoteDataError(
          `Template snapshot subtasks cannot be nested more than ${MAX_SUBTASK_LAYERS} levels deep.`,
        );
      }
      parentId = parentById.get(parentId) ?? null;
    }
  }
  return {
    templateId: idValue(snapshot, 'templateId'),
    title: text(snapshot, 'title', { max: MAX_TITLE }),
    description: text(snapshot, 'description', { allowEmpty: true }),
    coverAsset: assetKey(snapshot, 'coverAsset'),
    customImageId: nullableId(snapshot, 'customImageId'),
    categoryId: idValue(snapshot, 'categoryId'),
    categoryLabel: text(snapshot, 'categoryLabel', { max: 80 }),
    steps,
  };
}

function validateBaseEntityType(raw: unknown, expected?: EntityType): Record<string, unknown> {
  const record = assertRecord(raw);
  const base = stripBase(record);
  if (expected && base.entityType !== expected) {
    throw new RemoteDataError(
      `Expected a ${expected} record but found ${base.entityType}.`,
    );
  }
  return record;
}

export function parseRemoteRecord(raw: unknown, expected?: EntityType): RemoteRecord {
  const record = validateBaseEntityType(raw, expected);
  const base = stripBase(record);

  switch (base.entityType) {
    case 'category':
      return { ...base, entityType: 'category', label: text(record, 'label', { max: 80 }) };
    case 'template': {
      const stepOrder = record.stepOrder;
      if (!Array.isArray(stepOrder) || stepOrder.length > MAX_STEPS) {
        throw new RemoteDataError('Template step order is invalid.');
      }
      const order = stepOrder.map((entry) => {
        if (typeof entry !== 'string' || !ID_PATTERN.test(entry)) {
          throw new RemoteDataError('Template step order contains an invalid step ID.');
        }
        return entry;
      });
      return {
        ...base,
        entityType: 'template',
        title: text(record, 'title', { max: MAX_TITLE }),
        categoryId: idValue(record, 'categoryId'),
        coverAsset: assetKey(record, 'coverAsset'),
        customImageId: nullableId(record, 'customImageId'),
        description: text(record, 'description', { allowEmpty: true }),
        stepOrder: order,
      };
    }
    case 'template_step': {
      const parentStepId = optionalNullableId(record, 'parentStepId');
      if (parentStepId === base.id) {
        throw new RemoteDataError('A template step cannot be its own parent.');
      }
      return {
        ...base,
        entityType: 'template_step',
        templateId: idValue(record, 'templateId'),
        parentStepId,
        sortOrder: integer(record, 'sortOrder'),
        title: text(record, 'title', { max: MAX_TITLE }),
        notes: text(record, 'notes', { allowEmpty: true }),
        assetKey: assetKey(record, 'assetKey'),
        customImageId: nullableId(record, 'customImageId'),
      };
    }
    case 'instance': {
      const status = record.status;
      if (typeof status !== 'string' || !REMOTE_STATUSES.includes(status as TaskStatus)) {
        throw new RemoteDataError('Instance status is invalid.');
      }
      return {
        ...base,
        entityType: 'instance',
        title: text(record, 'title', { max: MAX_TITLE }),
        sourceTemplateId: nullableId(record, 'sourceTemplateId'),
        sourceTemplateTitle: text(record, 'sourceTemplateTitle', {
          allowEmpty: true,
          max: MAX_TITLE,
        }),
        categoryId: idValue(record, 'categoryId'),
        categoryLabel: text(record, 'categoryLabel', { max: 80 }),
        coverAsset: assetKey(record, 'coverAsset'),
        customImageId: nullableId(record, 'customImageId'),
        description: text(record, 'description', { allowEmpty: true }),
        snapshot: validateSnapshot(record.snapshot),
        status: status as TaskStatus,
        instanceNote: text(record, 'instanceNote', { allowEmpty: true }),
        completedAt: nullableTimestamp(record, 'completedAt'),
      };
    }
    case 'instance_step': {
      const parentInstanceStepId = optionalNullableId(record, 'parentInstanceStepId');
      if (parentInstanceStepId === base.id) {
        throw new RemoteDataError('An instance step cannot be its own parent.');
      }
      return {
        ...base,
        entityType: 'instance_step',
        instanceId: idValue(record, 'instanceId'),
        sourceStepId: nullableId(record, 'sourceStepId'),
        parentInstanceStepId,
        sortOrder: integer(record, 'sortOrder'),
        title: text(record, 'title', { max: MAX_TITLE }),
        notes: text(record, 'notes', { allowEmpty: true }),
        assetKey: assetKey(record, 'assetKey'),
        customImageId: nullableId(record, 'customImageId'),
        checked: bool(record, 'checked'),
        checkedAt: nullableTimestamp(record, 'checkedAt'),
      };
    }
    case 'attachment': {
      const contentHash = text(record, 'contentHash', { max: 64 });
      if (!HASH_PATTERN.test(contentHash)) {
        throw new RemoteDataError('Attachment content hash is invalid.');
      }
      const mimeType = text(record, 'mimeType', { max: 40 });
      if (!MIME_PATTERN.test(mimeType)) {
        throw new RemoteDataError('Attachment MIME type is not a supported image type.');
      }
      const dataBase64 = text(record, 'dataBase64', {
        max: MAX_ATTACHMENT_BASE64_CHARS + 1,
      });
      if (!dataBase64 || !BASE64_PATTERN.test(dataBase64)) {
        throw new RemoteDataError('Attachment image data is not valid base64.');
      }
      if (sha256Hex(dataBase64) !== contentHash.toLowerCase()) {
        throw new RemoteDataError('Attachment content hash does not match its image data.');
      }
      return {
        ...base,
        entityType: 'attachment',
        contentHash: contentHash.toLowerCase(),
        mimeType,
        dataBase64,
        size: integer(record, 'size'),
      };
    }
  }
}

export function parseRemoteRecordJson(
  textValue: string,
  expected?: EntityType,
): RemoteRecord {
  let raw: unknown;
  try {
    raw = JSON.parse(textValue);
  } catch {
    throw new RemoteDataError('Remote record is not valid JSON.');
  }
  return parseRemoteRecord(raw, expected);
}

export function recordLabel(record: RemoteRecord): string {
  switch (record.entityType) {
    case 'category':
      return record.label;
    case 'template':
    case 'template_step':
    case 'instance':
    case 'instance_step':
      return record.title;
    case 'attachment':
      return `Image ${record.contentHash.slice(0, 8)}`;
  }
}

/** Drive appProperties are short strings; keep labels compact and single-line. */
export function appPropertyLabel(record: RemoteRecord): string {
  const compact = recordLabel(record)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return truncateUtf8(compact, 110);
}

/** Truncates a string without splitting a UTF-8 code point. */
export function truncateUtf8(value: string, maxBytes: number): string {
  let bytes = 0;
  let output = '';
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0;
    const size =
      codePoint <= 0x7f ? 1 : codePoint <= 0x7ff ? 2 : codePoint <= 0xffff ? 3 : 4;
    if (bytes + size > maxBytes) break;
    output += character;
    bytes += size;
  }
  return output;
}

export function recordContentHash(record: RemoteRecord): string {
  return sha256Hex(stableStringify(record));
}

/** Metadata attached to each Drive record file for listings and conflict cues. */
export function recordAppProperties(
  record: RemoteRecord,
  contentHash = recordContentHash(record),
): Record<string, string> {
  return {
    app: 'turbo-task-flow',
    entityType: record.entityType,
    entityId: record.id,
    revision: String(record.revision),
    hash: contentHash,
    deleted: record.deletedAt ? '1' : '0',
    label: appPropertyLabel(record),
  };
}

// ---------------------------------------------------------------------------
// Local entity -> remote record builders
// ---------------------------------------------------------------------------

function baseFrom(
  entity: Category | Template | TemplateStep | TaskInstance | InstanceStep | Attachment,
  entityType: EntityType,
): BaseRemote {
  return {
    schema: DATA_SCHEMA_VERSION,
    entityType,
    id: entity.id,
    revision: entity.revision,
    createdAt: entity.createdAt,
    updatedAt: entity.updatedAt,
    deletedAt: entity.deletedAt,
  };
}

export function categoryToRemote(category: Category): CategoryRemoteRecord {
  return { ...baseFrom(category, 'category'), entityType: 'category', label: category.label };
}

export function templateToRemote(template: Template): TemplateRemoteRecord {
  return {
    ...baseFrom(template, 'template'),
    entityType: 'template',
    title: template.title,
    categoryId: template.categoryId,
    coverAsset: template.coverAsset,
    customImageId: template.customImageId,
    description: template.description,
    stepOrder: template.stepOrder,
  };
}

export function templateStepToRemote(step: TemplateStep): TemplateStepRemoteRecord {
  return {
    ...baseFrom(step, 'template_step'),
    entityType: 'template_step',
    templateId: step.templateId,
    parentStepId: step.parentStepId,
    sortOrder: step.sortOrder,
    title: step.title,
    notes: step.notes,
    assetKey: step.assetKey,
    customImageId: step.customImageId,
  };
}

export function instanceToRemote(task: TaskInstance): InstanceRemoteRecord {
  return {
    ...baseFrom(task, 'instance'),
    entityType: 'instance',
    title: task.title,
    sourceTemplateId: task.sourceTemplateId,
    sourceTemplateTitle: task.sourceTemplateTitle,
    categoryId: task.categoryId,
    categoryLabel: task.categoryLabel,
    coverAsset: task.coverAsset,
    customImageId: task.customImageId,
    description: task.description,
    snapshot: task.snapshot,
    status: task.status,
    instanceNote: task.instanceNote,
    completedAt: task.completedAt,
  };
}

export function instanceStepToRemote(step: InstanceStep): InstanceStepRemoteRecord {
  return {
    ...baseFrom(step, 'instance_step'),
    entityType: 'instance_step',
    instanceId: step.instanceId,
    sourceStepId: step.sourceStepId,
    parentInstanceStepId: step.parentInstanceStepId,
    sortOrder: step.sortOrder,
    title: step.title,
    notes: step.notes,
    assetKey: step.assetKey,
    customImageId: step.customImageId,
    checked: step.checked,
    checkedAt: step.checkedAt,
  };
}

export function attachmentToRemote(attachment: Attachment): AttachmentRemoteRecord {
  return {
    ...baseFrom(attachment, 'attachment'),
    entityType: 'attachment',
    contentHash: attachment.contentHash,
    mimeType: attachment.mimeType,
    dataBase64: attachment.dataBase64,
    size: attachment.size,
  };
}

export function toRemoteRecord(
  entityType: EntityType,
  entity: Category | Template | TemplateStep | TaskInstance | InstanceStep | Attachment,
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
