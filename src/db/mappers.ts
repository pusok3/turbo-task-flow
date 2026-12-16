import type {
  Attachment,
  Category,
  InstanceStep,
  SyncFields,
  TaskInstance,
  TaskStatus,
  Template,
  TemplateSnapshot,
  TemplateStep,
} from '@/domain/models';

export type SyncRow = {
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  revision: number;
  base_revision: number;
  base_hash: string | null;
  remote_file_id: string | null;
  remote_fingerprint: string | null;
  dirty: number;
  synced_at: string | null;
};

export type CategoryRow = SyncRow & {
  id: string;
  label: string;
};

export type TemplateRow = SyncRow & {
  id: string;
  title: string;
  category_id: string;
  cover_asset: string | null;
  custom_image_id: string | null;
  description: string;
  step_order: string;
};

export type TemplateStepRow = SyncRow & {
  id: string;
  template_id: string;
  parent_step_id: string | null;
  sort_order: number;
  title: string;
  notes: string;
  asset_key: string | null;
  custom_image_id: string | null;
};

export type TaskRow = SyncRow & {
  id: string;
  title: string;
  source_template_id: string | null;
  source_template_title: string;
  category_id: string;
  category_label: string;
  cover_asset: string | null;
  custom_image_id: string | null;
  description: string;
  snapshot_json: string;
  status: TaskStatus;
  instance_note: string;
  completed_at: string | null;
};

export type InstanceStepRow = SyncRow & {
  id: string;
  instance_id: string;
  source_step_id: string | null;
  parent_instance_step_id: string | null;
  sort_order: number;
  title: string;
  notes: string;
  asset_key: string | null;
  custom_image_id: string | null;
  checked: number;
  checked_at: string | null;
};

export type AttachmentRow = SyncRow & {
  id: string;
  content_hash: string;
  mime_type: string;
  local_path: string;
  data_base64: string;
  size: number;
};

export function syncFields(row: SyncRow): SyncFields {
  return {
    revision: Number(row.revision),
    baseRevision: Number(row.base_revision),
    baseHash: row.base_hash,
    remoteFileId: row.remote_file_id,
    remoteFingerprint: row.remote_fingerprint,
    dirty: Number(row.dirty) === 1,
    syncedAt: row.synced_at,
  };
}

export function syncStamps(row: SyncRow) {
  return {
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
  };
}

function parseStringArray(value: string): string[] {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry): entry is string => typeof entry === 'string');
  } catch {
    return [];
  }
}

export function rowToCategory(row: CategoryRow): Category {
  return { id: row.id, label: row.label, ...syncStamps(row), ...syncFields(row) };
}

export function rowToTemplate(row: TemplateRow): Template {
  return {
    id: row.id,
    title: row.title,
    categoryId: row.category_id,
    coverAsset: row.cover_asset,
    customImageId: row.custom_image_id,
    description: row.description,
    stepOrder: parseStringArray(row.step_order),
    ...syncStamps(row),
    ...syncFields(row),
  };
}

export function rowToTemplateStep(row: TemplateStepRow): TemplateStep {
  return {
    id: row.id,
    templateId: row.template_id,
    parentStepId: row.parent_step_id ?? null,
    sortOrder: Number(row.sort_order),
    title: row.title,
    notes: row.notes,
    assetKey: row.asset_key,
    customImageId: row.custom_image_id,
    ...syncStamps(row),
    ...syncFields(row),
  };
}

function parseSnapshot(row: TaskRow): TemplateSnapshot {
  try {
    const parsed = JSON.parse(row.snapshot_json) as Partial<TemplateSnapshot> | null;
    if (
      parsed &&
      typeof parsed === 'object' &&
      typeof parsed.title === 'string' &&
      Array.isArray(parsed.steps)
    ) {
      return {
        templateId: typeof parsed.templateId === 'string' ? parsed.templateId : '',
        title: parsed.title,
        description: typeof parsed.description === 'string' ? parsed.description : '',
        coverAsset: typeof parsed.coverAsset === 'string' ? parsed.coverAsset : null,
        customImageId: typeof parsed.customImageId === 'string' ? parsed.customImageId : null,
        categoryId: typeof parsed.categoryId === 'string' ? parsed.categoryId : row.category_id,
        categoryLabel:
          typeof parsed.categoryLabel === 'string' ? parsed.categoryLabel : row.category_label,
        steps: parsed.steps
          .filter((step) => step && typeof step.title === 'string')
          .map((step) => ({
            sourceStepId: typeof step.sourceStepId === 'string' ? step.sourceStepId : '',
            parentSourceStepId:
              typeof step.parentSourceStepId === 'string' ? step.parentSourceStepId : null,
            title: step.title,
            notes: typeof step.notes === 'string' ? step.notes : '',
            assetKey: typeof step.assetKey === 'string' ? step.assetKey : null,
            customImageId: typeof step.customImageId === 'string' ? step.customImageId : null,
          })),
      };
    }
  } catch {
    // Fall through to a minimal, readable snapshot.
  }
  return {
    templateId: row.source_template_id ?? '',
    title: row.source_template_title || row.title,
    description: row.description,
    coverAsset: row.cover_asset,
    customImageId: row.custom_image_id,
    categoryId: row.category_id,
    categoryLabel: row.category_label,
    steps: [],
  };
}

export function rowToTask(row: TaskRow): TaskInstance {
  return {
    id: row.id,
    title: row.title,
    sourceTemplateId: row.source_template_id,
    sourceTemplateTitle: row.source_template_title,
    categoryId: row.category_id,
    categoryLabel: row.category_label,
    coverAsset: row.cover_asset,
    customImageId: row.custom_image_id,
    description: row.description,
    snapshot: parseSnapshot(row),
    status: row.status,
    instanceNote: row.instance_note,
    completedAt: row.completed_at,
    ...syncStamps(row),
    ...syncFields(row),
  };
}

export function rowToInstanceStep(row: InstanceStepRow): InstanceStep {
  return {
    id: row.id,
    instanceId: row.instance_id,
    sourceStepId: row.source_step_id,
    parentInstanceStepId: row.parent_instance_step_id ?? null,
    sortOrder: Number(row.sort_order),
    title: row.title,
    notes: row.notes,
    assetKey: row.asset_key,
    customImageId: row.custom_image_id,
    checked: Number(row.checked) === 1,
    checkedAt: row.checked_at,
    ...syncStamps(row),
    ...syncFields(row),
  };
}

export function rowToAttachment(row: AttachmentRow): Attachment {
  return {
    id: row.id,
    contentHash: row.content_hash,
    mimeType: row.mime_type,
    localPath: row.local_path,
    dataBase64: row.data_base64,
    size: Number(row.size),
    ...syncStamps(row),
    ...syncFields(row),
  };
}
