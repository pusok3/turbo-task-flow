import { getDatabase } from '@/db/client';
import type {
  AttachmentRow,
  CategoryRow,
  InstanceStepRow,
  TaskRow,
  TemplateRow,
  TemplateStepRow,
} from '@/db/mappers';
import {
  rowToAttachment,
  rowToCategory,
  rowToInstanceStep,
  rowToTask,
  rowToTemplate,
  rowToTemplateStep,
} from '@/db/mappers';
import type {
  Attachment,
  Category,
  EntityType,
  InstanceStep,
  LocalSyncSummary,
  OutboxEntry,
  SyncConflict,
  TaskInstance,
  TaskStatus,
  TaskWithSteps,
  Template,
  TemplateStep,
  TemplateWithSteps,
} from '@/domain/models';
import { progressCount } from '@/domain/models';

export async function listCategories(includeDeleted = false): Promise<Category[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<CategoryRow>(
    `SELECT * FROM categories ${includeDeleted ? '' : 'WHERE deleted_at IS NULL'}
     ORDER BY created_at ASC, rowid ASC`,
  );
  return rows.map(rowToCategory);
}

export async function getCategory(
  id: string,
  includeDeleted = false,
): Promise<Category | null> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<CategoryRow>(
    `SELECT * FROM categories WHERE id = ? ${includeDeleted ? '' : 'AND deleted_at IS NULL'}`,
    id,
  );
  return row ? rowToCategory(row) : null;
}

export async function listTemplatesWithSteps(
  includeDeleted = false,
): Promise<TemplateWithSteps[]> {
  const db = await getDatabase();
  const templateRows = await db.getAllAsync<TemplateRow>(
    `SELECT * FROM templates ${includeDeleted ? '' : 'WHERE deleted_at IS NULL'}
     ORDER BY updated_at DESC, title COLLATE NOCASE ASC`,
  );
  const stepRows = await db.getAllAsync<TemplateStepRow>(
    `SELECT * FROM template_steps ${includeDeleted ? '' : 'WHERE deleted_at IS NULL'}
     ORDER BY sort_order ASC, id ASC`,
  );
  const stepsByTemplate = new Map<string, TemplateStepRow[]>();
  for (const row of stepRows) {
    const list = stepsByTemplate.get(row.template_id) ?? [];
    list.push(row);
    stepsByTemplate.set(row.template_id, list);
  }
  return templateRows.map((row) => ({
    ...rowToTemplate(row),
    steps: (stepsByTemplate.get(row.id) ?? []).map(rowToTemplateStep),
  }));
}

export async function getTemplateWithSteps(
  id: string,
  includeDeleted = false,
): Promise<TemplateWithSteps | null> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<TemplateRow>(
    `SELECT * FROM templates WHERE id = ? ${includeDeleted ? '' : 'AND deleted_at IS NULL'}`,
    id,
  );
  if (!row) return null;
  const steps = await db.getAllAsync<TemplateStepRow>(
    `SELECT * FROM template_steps
     WHERE template_id = ? ${includeDeleted ? '' : 'AND deleted_at IS NULL'}
     ORDER BY sort_order ASC, id ASC`,
    id,
  );
  return { ...rowToTemplate(row), steps: steps.map(rowToTemplateStep) };
}

export async function listTasksWithSteps(
  statuses?: readonly TaskStatus[],
  includeDeleted = false,
): Promise<TaskWithSteps[]> {
  const db = await getDatabase();
  const clauses: string[] = [];
  const params: string[] = [];
  if (!includeDeleted) clauses.push('deleted_at IS NULL');
  if (statuses && statuses.length > 0) {
    clauses.push(`status IN (${statuses.map(() => '?').join(', ')})`);
    params.push(...statuses);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const taskRows = await db.getAllAsync<TaskRow>(
    `SELECT * FROM task_instances ${where} ORDER BY updated_at DESC, created_at DESC`,
    ...params,
  );
  const stepRows = await db.getAllAsync<InstanceStepRow>(
    `SELECT * FROM instance_steps ${includeDeleted ? '' : 'WHERE deleted_at IS NULL'}
     ORDER BY sort_order ASC, id ASC`,
  );
  const stepsByTask = new Map<string, InstanceStepRow[]>();
  for (const row of stepRows) {
    const list = stepsByTask.get(row.instance_id) ?? [];
    list.push(row);
    stepsByTask.set(row.instance_id, list);
  }
  return taskRows.map((row) => ({
    ...rowToTask(row),
    steps: (stepsByTask.get(row.id) ?? []).map(rowToInstanceStep),
  }));
}

export async function getTaskWithSteps(
  id: string,
  includeDeleted = false,
): Promise<TaskWithSteps | null> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<TaskRow>(
    `SELECT * FROM task_instances WHERE id = ? ${includeDeleted ? '' : 'AND deleted_at IS NULL'}`,
    id,
  );
  if (!row) return null;
  const steps = await db.getAllAsync<InstanceStepRow>(
    `SELECT * FROM instance_steps
     WHERE instance_id = ? ${includeDeleted ? '' : 'AND deleted_at IS NULL'}
     ORDER BY sort_order ASC, id ASC`,
    id,
  );
  return { ...rowToTask(row), steps: steps.map(rowToInstanceStep) };
}

export async function listActiveTasks(): Promise<TaskWithSteps[]> {
  return listTasksWithSteps(['active', 'paused']);
}

export async function listHistoryTasks(): Promise<TaskWithSteps[]> {
  return listTasksWithSteps(['completed', 'archived']);
}

export async function listAttachments(includeDeleted = false): Promise<Attachment[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<AttachmentRow>(
    `SELECT * FROM attachments ${includeDeleted ? '' : 'WHERE deleted_at IS NULL'}
     ORDER BY updated_at DESC`,
  );
  return rows.map(rowToAttachment);
}

export async function getAttachment(
  id: string,
  includeDeleted = false,
): Promise<Attachment | null> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<AttachmentRow>(
    `SELECT * FROM attachments WHERE id = ? ${includeDeleted ? '' : 'AND deleted_at IS NULL'}`,
    id,
  );
  return row ? rowToAttachment(row) : null;
}

export async function getAttachmentByHash(
  contentHash: string,
  includeDeleted = true,
): Promise<Attachment | null> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<AttachmentRow>(
    `SELECT * FROM attachments WHERE content_hash = ? ${
      includeDeleted ? '' : 'AND deleted_at IS NULL'
    }`,
    contentHash.toLowerCase(),
  );
  return row ? rowToAttachment(row) : null;
}

export async function getAttachmentUriMap(): Promise<Record<string, string>> {
  const attachments = await listAttachments();
  const map: Record<string, string> = {};
  for (const attachment of attachments) {
    if (attachment.localPath) map[attachment.id] = attachment.localPath;
  }
  return map;
}

export async function listOutboxEntries(): Promise<OutboxEntry[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<{
    op_id: string;
    entity_type: EntityType;
    entity_id: string;
    created_at: string;
    updated_at: string;
    attempts: number;
    next_attempt_at: string | null;
    last_error: string | null;
  }>('SELECT * FROM outbox ORDER BY created_at ASC, entity_type ASC, entity_id ASC');
  return rows.map((row) => ({
    opId: row.op_id,
    entityType: row.entity_type,
    entityId: row.entity_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    attempts: Number(row.attempts),
    nextAttemptAt: row.next_attempt_at,
    lastError: row.last_error,
  }));
}

export async function getOutboxEntry(
  entityType: EntityType,
  entityId: string,
): Promise<OutboxEntry | null> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{
    op_id: string;
    entity_type: EntityType;
    entity_id: string;
    created_at: string;
    updated_at: string;
    attempts: number;
    next_attempt_at: string | null;
    last_error: string | null;
  }>(
    'SELECT * FROM outbox WHERE entity_type = ? AND entity_id = ?',
    entityType,
    entityId,
  );
  if (!row) return null;
  return {
    opId: row.op_id,
    entityType: row.entity_type,
    entityId: row.entity_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    attempts: Number(row.attempts),
    nextAttemptAt: row.next_attempt_at,
    lastError: row.last_error,
  };
}

export async function listSyncConflicts(): Promise<SyncConflict[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<{
    entity_type: EntityType;
    entity_id: string;
    entity_label: string;
    local_revision: number;
    local_hash: string | null;
    remote_revision: number | null;
    remote_hash: string | null;
    remote_file_id: string | null;
    remote_payload: string | null;
    detected_at: string;
  }>('SELECT * FROM sync_conflicts ORDER BY detected_at DESC');
  return rows.map((row) => ({
    entityType: row.entity_type,
    entityId: row.entity_id,
    entityLabel: row.entity_label || row.entity_id,
    localRevision: Number(row.local_revision),
    localHash: row.local_hash,
    remoteRevision: row.remote_revision == null ? null : Number(row.remote_revision),
    remoteHash: row.remote_hash,
    remoteFileId: row.remote_file_id,
    remotePayload: row.remote_payload,
    detectedAt: row.detected_at,
  }));
}

export async function getSyncConflict(
  entityType: EntityType,
  entityId: string,
): Promise<SyncConflict | null> {
  const conflicts = await listSyncConflicts();
  return (
    conflicts.find(
      (conflict) => conflict.entityType === entityType && conflict.entityId === entityId,
    ) ?? null
  );
}

export async function getPendingCounts(): Promise<{
  outbox: number;
  conflicts: number;
  dirty: number;
}> {
  const db = await getDatabase();
  const [outboxRow, conflictRow] = await Promise.all([
    db.getFirstAsync<{ count: number }>('SELECT COUNT(*) AS count FROM outbox'),
    db.getFirstAsync<{ count: number }>('SELECT COUNT(*) AS count FROM sync_conflicts'),
  ]);
  const dirtyQueries = [
    'categories',
    'templates',
    'template_steps',
    'task_instances',
    'instance_steps',
    'attachments',
  ];
  let dirty = 0;
  for (const table of dirtyQueries) {
    const row = await db.getFirstAsync<{ count: number }>(
      `SELECT COUNT(*) AS count FROM ${table} WHERE dirty = 1`,
    );
    dirty += Number(row?.count ?? 0);
  }
  return {
    outbox: Number(outboxRow?.count ?? 0),
    conflicts: Number(conflictRow?.count ?? 0),
    dirty,
  };
}

function summaryLabel(row: { entity_type: EntityType; label?: string | null }): string {
  if (row.label) return row.label;
  return row.entity_type;
}

type SummaryRow = {
  entity_type: EntityType;
  entity_id: string;
  revision: number;
  remote_file_id: string | null;
  remote_fingerprint: string | null;
  base_revision: number;
  base_hash: string | null;
  dirty: number;
  deleted_at: string | null;
  label: string | null;
};

/** Lightweight metadata for every syncable local record, including tombstones. */
export async function listLocalSyncSummaries(): Promise<LocalSyncSummary[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<SummaryRow>(`
    SELECT 'category' AS entity_type, id AS entity_id, revision, remote_file_id,
           remote_fingerprint, base_revision, base_hash, dirty, deleted_at, label AS label
    FROM categories
    UNION ALL
    SELECT 'template', id, revision, remote_file_id, remote_fingerprint, base_revision,
           base_hash, dirty, deleted_at, title FROM templates
    UNION ALL
    SELECT 'template_step', id, revision, remote_file_id, remote_fingerprint, base_revision,
           base_hash, dirty, deleted_at, title FROM template_steps
    UNION ALL
    SELECT 'instance', id, revision, remote_file_id, remote_fingerprint, base_revision,
           base_hash, dirty, deleted_at, title FROM task_instances
    UNION ALL
    SELECT 'instance_step', id, revision, remote_file_id, remote_fingerprint, base_revision,
           base_hash, dirty, deleted_at, title FROM instance_steps
    UNION ALL
    SELECT 'attachment', id, revision, remote_file_id, remote_fingerprint, base_revision,
           base_hash, dirty, deleted_at, 'Image ' || substr(content_hash, 1, 8)
    FROM attachments
  `);
  return rows.map((row) => ({
    entityType: row.entity_type,
    entityId: row.entity_id,
    revision: Number(row.revision),
    remoteFileId: row.remote_file_id,
    remoteFingerprint: row.remote_fingerprint,
    baseRevision: Number(row.base_revision),
    baseHash: row.base_hash,
    dirty: Number(row.dirty) === 1,
    deleted: row.deleted_at != null,
    label: summaryLabel(row),
  }));
}

export async function getEntityForSync(
  entityType: EntityType,
  entityId: string,
): Promise<Category | Template | TemplateStep | TaskInstance | InstanceStep | Attachment | null> {
  const db = await getDatabase();
  switch (entityType) {
    case 'category': {
      const row = await db.getFirstAsync<CategoryRow>('SELECT * FROM categories WHERE id = ?', entityId);
      return row ? rowToCategory(row) : null;
    }
    case 'template': {
      const row = await db.getFirstAsync<TemplateRow>('SELECT * FROM templates WHERE id = ?', entityId);
      return row ? rowToTemplate(row) : null;
    }
    case 'template_step': {
      const row = await db.getFirstAsync<TemplateStepRow>(
        'SELECT * FROM template_steps WHERE id = ?',
        entityId,
      );
      return row ? rowToTemplateStep(row) : null;
    }
    case 'instance': {
      const row = await db.getFirstAsync<TaskRow>(
        'SELECT * FROM task_instances WHERE id = ?',
        entityId,
      );
      return row ? rowToTask(row) : null;
    }
    case 'instance_step': {
      const row = await db.getFirstAsync<InstanceStepRow>(
        'SELECT * FROM instance_steps WHERE id = ?',
        entityId,
      );
      return row ? rowToInstanceStep(row) : null;
    }
    case 'attachment': {
      const row = await db.getFirstAsync<AttachmentRow>(
        'SELECT * FROM attachments WHERE id = ?',
        entityId,
      );
      return row ? rowToAttachment(row) : null;
    }
  }
}

export function taskProgress(task: TaskWithSteps) {
  return progressCount(task.steps);
}
