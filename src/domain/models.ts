export type EntityType =
  | 'category'
  | 'template'
  | 'template_step'
  | 'instance'
  | 'instance_step'
  | 'attachment';

export const ENTITY_TYPES: readonly EntityType[] = [
  'category',
  'template',
  'template_step',
  'instance',
  'instance_step',
  'attachment',
];

export type SyncFields = {
  revision: number;
  baseRevision: number;
  baseHash: string | null;
  remoteFileId: string | null;
  remoteFingerprint: string | null;
  dirty: boolean;
  syncedAt: string | null;
};

export type SyncTimestamps = {
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};

export type Category = SyncFields &
  SyncTimestamps & {
    id: string;
    label: string;
  };

export type Template = SyncFields &
  SyncTimestamps & {
    id: string;
    title: string;
    categoryId: string;
    /** Built-in illustration key, or null when a custom photo / generic mark is used. */
    coverAsset: string | null;
    customImageId: string | null;
    description: string;
    /** Ordered IDs of the template's steps. */
    stepOrder: string[];
  };

export type TemplateStep = SyncFields &
  SyncTimestamps & {
    id: string;
    templateId: string;
    /** Parent checklist item when this is a nested subtask; null for a root step. */
    parentStepId: string | null;
    sortOrder: number;
    title: string;
    notes: string;
    assetKey: string | null;
    customImageId: string | null;
  };

export type TemplateWithSteps = Template & {
  steps: TemplateStep[];
};

export type TaskStatus = 'active' | 'paused' | 'completed' | 'archived';

export const TASK_STATUSES: readonly TaskStatus[] = [
  'active',
  'paused',
  'completed',
  'archived',
];

export type SnapshotStep = {
  sourceStepId: string;
  parentSourceStepId: string | null;
  title: string;
  notes: string;
  assetKey: string | null;
  customImageId: string | null;
};

/**
 * Immutable copy of the template at the moment a task was started. It is the
 * fallback source for "Do This Task Again" when the live template is deleted.
 */
export type TemplateSnapshot = {
  templateId: string;
  title: string;
  description: string;
  coverAsset: string | null;
  customImageId: string | null;
  categoryId: string;
  categoryLabel: string;
  steps: SnapshotStep[];
};

export type TaskInstance = SyncFields &
  SyncTimestamps & {
    id: string;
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

export type InstanceStep = SyncFields &
  SyncTimestamps & {
    id: string;
    instanceId: string;
    sourceStepId: string | null;
    /** Parent checklist item when this is a nested subtask; null for a root step. */
    parentInstanceStepId: string | null;
    sortOrder: number;
    title: string;
    notes: string;
    assetKey: string | null;
    customImageId: string | null;
    checked: boolean;
    checkedAt: string | null;
  };

export type TaskWithSteps = TaskInstance & {
  steps: InstanceStep[];
};

export type Attachment = SyncFields &
  SyncTimestamps & {
    id: string;
    contentHash: string;
    mimeType: string;
    localPath: string;
    dataBase64: string;
    size: number;
  };

export type StepDraft = {
  id?: string;
  parentStepId?: string | null;
  title: string;
  notes: string;
  assetKey: string | null;
  customImageId: string | null;
};

export type TemplateDraft = {
  id?: string;
  title: string;
  categoryId: string;
  coverAsset: string | null;
  customImageId: string | null;
  description: string;
  steps: StepDraft[];
};

export type CategoryRow = {
  id: string;
  label: string;
};

export type OutboxEntry = {
  opId: string;
  entityType: EntityType;
  entityId: string;
  createdAt: string;
  updatedAt: string;
  attempts: number;
  nextAttemptAt: string | null;
  lastError: string | null;
};

export type SyncConflict = {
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
};

export type LocalSyncSummary = {
  entityType: EntityType;
  entityId: string;
  revision: number;
  remoteFileId: string | null;
  remoteFingerprint: string | null;
  baseRevision: number;
  baseHash: string | null;
  dirty: boolean;
  deleted: boolean;
  label: string;
};

export type ProgressCount = {
  checked: number;
  total: number;
  ratio: number;
};

export function progressCount(steps: readonly { checked: boolean }[]): ProgressCount {
  const total = steps.length;
  const checked = steps.reduce((count, step) => count + (step.checked ? 1 : 0), 0);
  return { checked, total, ratio: total === 0 ? 0 : checked / total };
}

export function taskStatusLabel(status: TaskStatus): string {
  switch (status) {
    case 'active':
      return 'In progress';
    case 'paused':
      return 'Paused';
    case 'completed':
      return 'Completed';
    case 'archived':
      return 'Archived';
  }
}
