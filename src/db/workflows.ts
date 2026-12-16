import { getDatabase } from '@/db/client';
import type { SqlDriver } from '@/db/driver';
import type { CategoryRow, InstanceStepRow, TaskRow, TemplateRow, TemplateStepRow } from '@/db/mappers';
import {
  rowToAttachment,
  rowToTask,
  rowToTemplate,
  rowToTemplateStep,
} from '@/db/mappers';
import { enqueueEntity } from '@/db/outbox';
import { SEED_DONE_KEY, getSetting } from '@/db/settings';
import type {
  Attachment,
  Category,
  SnapshotStep,
  StepDraft,
  TaskStatus,
  TemplateDraft,
  TemplateSnapshot,
} from '@/domain/models';
import { MAX_SUBTASK_LAYERS, buildTemplateStepTree } from '@/domain/checklistTree';
import {
  STARTER_CATEGORIES,
  STARTER_SEED_TIMESTAMP,
  STARTER_TEMPLATES,
} from '@/domain/starters';
import { newId } from '@/lib/id';

const MAX_TITLE = 120;
const MAX_STEP_TITLE = 160;
const MAX_DESCRIPTION = 1200;
const MAX_NOTES = 4000;
const MAX_STEPS = 300;
const MAX_CATEGORY_LABEL = 60;
const MAX_INSTANCE_NOTE = 4000;

export class DataValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DataValidationError';
  }
}

function nowIso(): string {
  return new Date().toISOString();
}

function requiredTitle(value: string, label: string, max = MAX_TITLE): string {
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (!normalized) throw new DataValidationError(`${label} is required.`);
  if (normalized.length > max) {
    throw new DataValidationError(`${label} must be ${max} characters or fewer.`);
  }
  return normalized;
}

function optionalText(value: string, max: number): string {
  const normalized = value.replace(/\r\n/g, '\n').trim();
  if (normalized.length > max) {
    throw new DataValidationError(`Text must be ${max} characters or fewer.`);
  }
  return normalized;
}

function taskTitle(value: string, fallback: string): string {
  const normalized = value.replace(/\s+/g, ' ').trim();
  return (normalized || fallback).slice(0, MAX_TITLE);
}

function pickNullable(value: string | null | undefined): string | null {
  const normalized = value?.trim() ?? '';
  return normalized ? normalized : null;
}

function normalizeArt(assetKey: string | null | undefined, customImageId: string | null | undefined) {
  const custom = pickNullable(customImageId ?? null);
  if (custom) return { assetKey: null, customImageId: custom };
  return { assetKey: pickNullable(assetKey ?? null), customImageId: null };
}

function validateStepDraft(step: StepDraft): StepDraft {
  const art = normalizeArt(step.assetKey, step.customImageId);
  return {
    id: step.id,
    parentStepId: pickNullable(step.parentStepId ?? null),
    title: requiredTitle(step.title, 'Step title', MAX_STEP_TITLE),
    notes: optionalText(step.notes ?? '', MAX_NOTES),
    assetKey: art.assetKey,
    customImageId: art.customImageId,
  };
}

/**
 * Validates the parent links of a template draft. Parent references must point
 * to another step in the same draft and the tree may not exceed five subtask
 * layers below a root. This complements the task-instance depth check.
 */
function validateStepHierarchy(steps: StepDraft[]): void {
  const byId = new Map<string, StepDraft>();
  for (const step of steps) {
    if (!step.id) continue;
    if (byId.has(step.id)) {
      throw new DataValidationError('Two steps have the same ID.');
    }
    byId.set(step.id, step);
  }
  for (const step of steps) {
    if (!step.parentStepId) continue;
    if (!step.id) {
      throw new DataValidationError('A subtask parent is not available. Reopen the template editor.');
    }
    let parentId: string | null = step.parentStepId;
    let depth = 0;
    const seen = new Set<string>([step.id]);
    while (parentId) {
      if (seen.has(parentId)) {
        throw new DataValidationError('A template subtask cannot be its own ancestor.');
      }
      const parent = byId.get(parentId);
      if (!parent) {
        throw new DataValidationError('A subtask parent is no longer available in this template.');
      }
      seen.add(parentId);
      depth += 1;
      if (depth > MAX_SUBTASK_LAYERS) {
        throw new DataValidationError(
          `Subtasks can only be nested ${MAX_SUBTASK_LAYERS} levels deep.`,
        );
      }
      parentId = parent.parentStepId ?? null;
    }
  }
}

function validateTemplateDraft(input: TemplateDraft): {
  title: string;
  categoryId: string;
  coverAsset: string | null;
  customImageId: string | null;
  description: string;
  steps: StepDraft[];
} {
  const art = normalizeArt(input.coverAsset, input.customImageId);
  const steps = input.steps.map(validateStepDraft);
  if (steps.length === 0) throw new DataValidationError('Add at least one step.');
  if (steps.length > MAX_STEPS) {
    throw new DataValidationError(`A template can have at most ${MAX_STEPS} steps.`);
  }
  validateStepHierarchy(steps);
  const categoryId = input.categoryId.trim();
  if (!categoryId) throw new DataValidationError('Choose a category.');
  return {
    title: requiredTitle(input.title, 'Template title'),
    categoryId,
    coverAsset: art.assetKey,
    customImageId: art.customImageId,
    description: optionalText(input.description ?? '', MAX_DESCRIPTION),
    steps,
  };
}

async function assertActiveCategory(db: SqlDriver, categoryId: string): Promise<CategoryRow> {
  const row = await db.getFirstAsync<CategoryRow>(
    'SELECT * FROM categories WHERE id = ? AND deleted_at IS NULL',
    categoryId,
  );
  if (!row) throw new DataValidationError('Choose an available category.');
  return row;
}

async function assertImageExists(db: SqlDriver, customImageId: string | null): Promise<void> {
  if (!customImageId) return;
  const row = await db.getFirstAsync<{ id: string }>(
    'SELECT id FROM attachments WHERE id = ? AND deleted_at IS NULL',
    customImageId,
  );
  if (!row) throw new DataValidationError('That image is no longer available. Pick another image.');
}

async function insertTemplateRecord(
  db: SqlDriver,
  input: {
    id?: string;
    title: string;
    categoryId: string;
    coverAsset: string | null;
    customImageId: string | null;
    description: string;
    steps: StepDraft[];
    stepIds?: string[];
    now: string;
    enqueue?: boolean;
    dirty?: boolean;
  },
): Promise<{ templateId: string; stepIds: string[] }> {
  const templateId = input.id ?? newId();
  const stepIds: string[] = input.steps.map(
    (step, index) => step.id ?? input.stepIds?.[index] ?? newId(),
  );
  const dirty = input.dirty === false ? 0 : 1;
  await db.runAsync(
    `INSERT INTO templates (
       id, title, category_id, cover_asset, custom_image_id, description, step_order,
       created_at, updated_at, deleted_at, revision, base_revision, base_hash,
       remote_file_id, remote_fingerprint, dirty, synced_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 1, 0, NULL, NULL, NULL, ?, NULL)`,
    templateId,
    input.title,
    input.categoryId,
    input.coverAsset,
    input.customImageId,
    input.description,
    JSON.stringify(stepIds),
    input.now,
    input.now,
    dirty,
  );
  for (let index = 0; index < input.steps.length; index += 1) {
    const step = input.steps[index];
    await db.runAsync(
      `INSERT INTO template_steps (
         id, template_id, parent_step_id, sort_order, title, notes, asset_key, custom_image_id,
         created_at, updated_at, deleted_at, revision, base_revision, base_hash,
         remote_file_id, remote_fingerprint, dirty, synced_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 1, 0, NULL, NULL, NULL, ?, NULL)`,
      stepIds[index],
      templateId,
      step.parentStepId ?? null,
      index,
      step.title,
      step.notes,
      step.assetKey,
      step.customImageId,
      input.now,
      input.now,
      dirty,
    );
    if (input.enqueue !== false && dirty === 1) {
      await enqueueEntity(db, 'template_step', stepIds[index], input.now);
    }
  }
  if (input.enqueue !== false && dirty === 1) {
    await enqueueEntity(db, 'template', templateId, input.now);
  }
  return { templateId, stepIds };
}

// ---------------------------------------------------------------------------
// Seeding
// ---------------------------------------------------------------------------

/** Inserts starter categories/templates exactly once. Deleting them later never re-seeds. */
export async function ensureSeedData(): Promise<void> {
  const db = await getDatabase();
  const alreadySeeded = await getSetting(SEED_DONE_KEY);
  if (alreadySeeded) return;
  const now = STARTER_SEED_TIMESTAMP;
  await db.withTransactionAsync(async () => {
    const existing = await db.getFirstAsync<{ value: string }>(
      'SELECT value FROM app_settings WHERE key = ?',
      SEED_DONE_KEY,
    );
    if (existing) return;
    for (const category of STARTER_CATEGORIES) {
      await db.runAsync(
        `INSERT INTO categories (
           id, label, created_at, updated_at, deleted_at, revision, base_revision, base_hash,
         remote_file_id, remote_fingerprint, dirty, synced_at
           ) VALUES (?, ?, ?, ?, NULL, 1, 0, NULL, NULL, NULL, 1, NULL)`,
        category.id,
        category.label,
        now,
        now,
      );
      await enqueueEntity(db, 'category', category.id, now);
    }
    for (const template of STARTER_TEMPLATES) {
      await insertTemplateRecord(db, {
        id: template.id,
        title: template.title,
        categoryId: template.categoryId,
        coverAsset: template.coverAsset,
        customImageId: null,
        description: template.description,
        steps: template.steps.map((step) => ({
          title: step.title,
          notes: step.notes ?? '',
          assetKey: step.assetKey,
          customImageId: null,
        })),
        stepIds: template.steps.map((step) => step.id),
        now,
      });
    }
    await db.runAsync(
      'INSERT INTO app_settings (key, value) VALUES (?, ?)',
      SEED_DONE_KEY,
      new Date().toISOString(),
    );
  });
}

// ---------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------

export async function createCategory(label: string): Promise<Category> {
  const db = await getDatabase();
  const id = newId();
  const normalized = requiredTitle(label, 'Category name', MAX_CATEGORY_LABEL);
  const now = nowIso();
  await db.withTransactionAsync(async () => {
    const duplicate = await db.getFirstAsync<{ id: string }>(
      `SELECT id FROM categories WHERE deleted_at IS NULL AND lower(label) = lower(?)`,
      normalized,
    );
    if (duplicate) throw new DataValidationError('A category with that name already exists.');
    await db.runAsync(
      `INSERT INTO categories (
         id, label, created_at, updated_at, deleted_at, revision, base_revision, base_hash,
         remote_file_id, remote_fingerprint, dirty, synced_at
       ) VALUES (?, ?, ?, ?, NULL, 1, 0, NULL, NULL, NULL, 1, NULL)`,
      id,
      normalized,
      now,
      now,
    );
    await enqueueEntity(db, 'category', id, now);
  });
  return {
    id,
    label: normalized,
    createdAt: now,
    updatedAt: now,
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

export async function renameCategory(id: string, label: string): Promise<void> {
  const db = await getDatabase();
  const normalized = requiredTitle(label, 'Category name', MAX_CATEGORY_LABEL);
  await db.withTransactionAsync(async () => {
    const row = await db.getFirstAsync<CategoryRow>(
      'SELECT * FROM categories WHERE id = ? AND deleted_at IS NULL',
      id,
    );
    if (!row) throw new DataValidationError('Category not found.');
    if (row.label === normalized) return;
    const duplicate = await db.getFirstAsync<{ id: string }>(
      `SELECT id FROM categories WHERE deleted_at IS NULL AND lower(label) = lower(?) AND id <> ?`,
      normalized,
      id,
    );
    if (duplicate) throw new DataValidationError('A category with that name already exists.');
    const now = nowIso();
    await db.runAsync(
      `UPDATE categories
       SET label = ?, updated_at = ?, revision = revision + 1, dirty = 1
       WHERE id = ?`,
      normalized,
      now,
      id,
    );
    await enqueueEntity(db, 'category', id, now);
  });
}

export async function deleteCategory(id: string): Promise<void> {
  const db = await getDatabase();
  await db.withTransactionAsync(async () => {
    const row = await db.getFirstAsync<CategoryRow>(
      'SELECT * FROM categories WHERE id = ? AND deleted_at IS NULL',
      id,
    );
    if (!row) return;
    const usage = await db.getFirstAsync<{ count: number }>(
      'SELECT COUNT(*) AS count FROM templates WHERE category_id = ? AND deleted_at IS NULL',
      id,
    );
    if (Number(usage?.count ?? 0) > 0) {
      throw new DataValidationError(
        'This category is used by templates. Move or delete those templates first.',
      );
    }
    const now = nowIso();
    await db.runAsync(
      `UPDATE categories
       SET deleted_at = ?, updated_at = ?, revision = revision + 1, dirty = 1
       WHERE id = ?`,
      now,
      now,
      id,
    );
    await enqueueEntity(db, 'category', id, now);
  });
}

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

export async function createTemplate(input: TemplateDraft): Promise<string> {
  const db = await getDatabase();
  const normalized = validateTemplateDraft(input);
  const now = nowIso();
  let templateId = '';
  await db.withTransactionAsync(async () => {
    await assertActiveCategory(db, normalized.categoryId);
    await assertImageExists(db, normalized.customImageId);
    for (const step of normalized.steps) {
      await assertImageExists(db, step.customImageId);
    }
    const result = await insertTemplateRecord(db, {
      title: normalized.title,
      categoryId: normalized.categoryId,
      coverAsset: normalized.coverAsset,
      customImageId: normalized.customImageId,
      description: normalized.description,
      steps: normalized.steps,
      now,
    });
    templateId = result.templateId;
  });
  return templateId;
}

export async function updateTemplate(templateId: string, input: TemplateDraft): Promise<void> {
  const db = await getDatabase();
  const normalized = validateTemplateDraft(input);
  const now = nowIso();
  await db.withTransactionAsync(async () => {
    const row = await db.getFirstAsync<TemplateRow>(
      'SELECT * FROM templates WHERE id = ? AND deleted_at IS NULL',
      templateId,
    );
    if (!row) throw new DataValidationError('Template not found.');
    await assertActiveCategory(db, normalized.categoryId);
    await assertImageExists(db, normalized.customImageId);
    for (const step of normalized.steps) {
      await assertImageExists(db, step.customImageId);
    }
    const activeSteps = await db.getAllAsync<TemplateStepRow>(
      'SELECT * FROM template_steps WHERE template_id = ? AND deleted_at IS NULL',
      templateId,
    );
    const existingById = new Map(activeSteps.map((step) => [step.id, step]));
    const allKnownStepIds = new Set(
      (await db.getAllAsync<{ id: string }>('SELECT id FROM template_steps')).map(
        (step) => step.id,
      ),
    );
    const nextIds: string[] = [];
    for (const step of normalized.steps) {
      if (step.id && existingById.has(step.id)) {
        nextIds.push(step.id);
        continue;
      }
      if (step.id && allKnownStepIds.has(step.id)) {
        throw new DataValidationError('A new step reused an existing step ID.');
      }
      const reuse = step.id ?? newId();
      nextIds.push(reuse);
    }

    const metadataChanged =
      row.title !== normalized.title ||
      row.category_id !== normalized.categoryId ||
      (row.cover_asset ?? null) !== normalized.coverAsset ||
      (row.custom_image_id ?? null) !== normalized.customImageId ||
      row.description !== normalized.description ||
      row.step_order !== JSON.stringify(nextIds);

    if (metadataChanged) {
      await db.runAsync(
        `UPDATE templates
         SET title = ?, category_id = ?, cover_asset = ?, custom_image_id = ?, description = ?,
             step_order = ?, updated_at = ?, revision = revision + 1, dirty = 1
         WHERE id = ?`,
        normalized.title,
        normalized.categoryId,
        normalized.coverAsset,
        normalized.customImageId,
        normalized.description,
        JSON.stringify(nextIds),
        now,
        templateId,
      );
      await enqueueEntity(db, 'template', templateId, now);
    }

    for (let index = 0; index < normalized.steps.length; index += 1) {
      const step = normalized.steps[index];
      const stepId = nextIds[index];
      const existing = existingById.get(stepId);
      if (!existing) {
        await db.runAsync(
          `INSERT INTO template_steps (
             id, template_id, parent_step_id, sort_order, title, notes, asset_key, custom_image_id,
             created_at, updated_at, deleted_at, revision, base_revision, base_hash,
             remote_file_id, remote_fingerprint, dirty, synced_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 1, 0, NULL, NULL, NULL, 1, NULL)`,
          stepId,
          templateId,
          step.parentStepId ?? null,
          index,
          step.title,
          step.notes,
          step.assetKey,
          step.customImageId,
          now,
          now,
        );
        await enqueueEntity(db, 'template_step', stepId, now);
      } else if (
        Number(existing.sort_order) !== index ||
        (existing.parent_step_id ?? null) !== (step.parentStepId ?? null) ||
        existing.title !== step.title ||
        existing.notes !== step.notes ||
        (existing.asset_key ?? null) !== step.assetKey ||
        (existing.custom_image_id ?? null) !== step.customImageId
      ) {
        await db.runAsync(
          `UPDATE template_steps
           SET parent_step_id = ?, sort_order = ?, title = ?, notes = ?, asset_key = ?,
               custom_image_id = ?,
               updated_at = ?, revision = revision + 1, dirty = 1
           WHERE id = ?`,
          step.parentStepId ?? null,
          index,
          step.title,
          step.notes,
          step.assetKey,
          step.customImageId,
          now,
          stepId,
        );
        await enqueueEntity(db, 'template_step', stepId, now);
      }
    }

    const keptIds = new Set(nextIds);
    for (const existing of activeSteps) {
      if (keptIds.has(existing.id)) continue;
      await db.runAsync(
        `UPDATE template_steps
         SET deleted_at = ?, updated_at = ?, revision = revision + 1, dirty = 1
         WHERE id = ?`,
        now,
        now,
        existing.id,
      );
      await enqueueEntity(db, 'template_step', existing.id, now);
    }
  });
}

export async function duplicateTemplate(templateId: string): Promise<string> {
  const db = await getDatabase();
  const now = nowIso();
  let newTemplateId = '';
  await db.withTransactionAsync(async () => {
    const row = await db.getFirstAsync<TemplateRow>(
      'SELECT * FROM templates WHERE id = ? AND deleted_at IS NULL',
      templateId,
    );
    if (!row) throw new DataValidationError('Template not found.');
    const stepRows = await db.getAllAsync<TemplateStepRow>(
      `SELECT * FROM template_steps WHERE template_id = ? AND deleted_at IS NULL
       ORDER BY sort_order ASC, id ASC`,
      templateId,
    );
    const orderedSteps = buildTemplateStepTree(stepRows.map(rowToTemplateStep)).rows.map(
      (row) => row.step,
    );
    const idMap = new Map(orderedSteps.map((step) => [step.id, newId()]));
    const suffix = ' (copy)';
    const baseTitle = row.title.slice(0, MAX_TITLE - suffix.length);
    const result = await insertTemplateRecord(db, {
      title: `${baseTitle}${suffix}`,
      categoryId: row.category_id,
      coverAsset: row.cover_asset,
      customImageId: row.custom_image_id,
      description: row.description,
      steps: orderedSteps.map((step) => ({
        title: step.title,
        notes: step.notes,
        parentStepId: step.parentStepId ? (idMap.get(step.parentStepId) ?? null) : null,
        assetKey: step.assetKey,
        customImageId: step.customImageId,
      })),
      stepIds: orderedSteps.map((step) => idMap.get(step.id)!),
      now,
    });
    newTemplateId = result.templateId;
  });
  return newTemplateId;
}

export async function deleteTemplate(templateId: string): Promise<void> {
  const db = await getDatabase();
  await db.withTransactionAsync(async () => {
    const row = await db.getFirstAsync<TemplateRow>(
      'SELECT * FROM templates WHERE id = ? AND deleted_at IS NULL',
      templateId,
    );
    if (!row) return;
    const now = nowIso();
    await db.runAsync(
      `UPDATE templates
       SET deleted_at = ?, updated_at = ?, revision = revision + 1, dirty = 1
       WHERE id = ?`,
      now,
      now,
      templateId,
    );
    await enqueueEntity(db, 'template', templateId, now);
    const steps = await db.getAllAsync<TemplateStepRow>(
      'SELECT * FROM template_steps WHERE template_id = ? AND deleted_at IS NULL',
      templateId,
    );
    for (const step of steps) {
      await db.runAsync(
        `UPDATE template_steps
         SET deleted_at = ?, updated_at = ?, revision = revision + 1, dirty = 1
         WHERE id = ?`,
        now,
        now,
        step.id,
      );
      await enqueueEntity(db, 'template_step', step.id, now);
    }
  });
}

// ---------------------------------------------------------------------------
// Task instances
// ---------------------------------------------------------------------------

function snapshotFromTemplate(
  template: { id: string; title: string; description: string; coverAsset: string | null; customImageId: string | null; categoryId: string },
  categoryLabel: string,
  steps: {
    id: string;
    parentStepId: string | null;
    title: string;
    notes: string;
    assetKey: string | null;
    customImageId: string | null;
  }[],
): TemplateSnapshot {
  return {
    templateId: template.id,
    title: template.title,
    description: template.description,
    coverAsset: template.coverAsset,
    customImageId: template.customImageId,
    categoryId: template.categoryId,
    categoryLabel,
    steps: steps.map((step) => ({
      sourceStepId: step.id,
      parentSourceStepId: step.parentStepId ?? null,
      title: step.title,
      notes: step.notes,
      assetKey: step.assetKey,
      customImageId: step.customImageId,
    })),
  };
}

async function insertTaskFromSource(
  db: SqlDriver,
  input: {
    title: string;
    sourceTemplateId: string | null;
    snapshot: TemplateSnapshot;
    steps: SnapshotStep[];
    now: string;
  },
): Promise<string> {
  const id = newId();
  await db.runAsync(
    `INSERT INTO task_instances (
       id, title, source_template_id, source_template_title, category_id, category_label,
       cover_asset, custom_image_id, description, snapshot_json, status, instance_note,
       completed_at, created_at, updated_at, deleted_at, revision, base_revision, base_hash,
       remote_file_id, remote_fingerprint, dirty, synced_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', '', NULL, ?, ?, NULL, 1, 0, NULL, NULL, NULL, 1, NULL)`,
    id,
    input.title,
    input.sourceTemplateId,
    input.snapshot.title,
    input.snapshot.categoryId,
    input.snapshot.categoryLabel,
    input.snapshot.coverAsset,
    input.snapshot.customImageId,
    input.snapshot.description,
    JSON.stringify(input.snapshot),
    input.now,
    input.now,
  );
  await enqueueEntity(db, 'instance', id, input.now);
  const instanceStepIds = input.steps.map(() => newId());
  const idBySourceStep = new Map<string, string>();
  input.steps.forEach((step, index) => {
    if (step.sourceStepId) idBySourceStep.set(step.sourceStepId, instanceStepIds[index]);
  });
  for (let index = 0; index < input.steps.length; index += 1) {
    const step = input.steps[index];
    const stepId = instanceStepIds[index];
    const sourceStepId = step.sourceStepId || null;
    const parentInstanceStepId = step.parentSourceStepId
      ? (idBySourceStep.get(step.parentSourceStepId) ?? null)
      : null;
    await db.runAsync(
      `INSERT INTO instance_steps (
         id, instance_id, source_step_id, parent_instance_step_id, sort_order, title, notes,
         asset_key, custom_image_id,
         checked, checked_at, created_at, updated_at, deleted_at, revision, base_revision,
         base_hash, remote_file_id, remote_fingerprint, dirty, synced_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?, NULL, 1, 0, NULL, NULL, NULL, 1, NULL)`,
      stepId,
      id,
      sourceStepId,
      parentInstanceStepId,
      index,
      step.title,
      step.notes,
      step.assetKey,
      step.customImageId,
      input.now,
      input.now,
    );
    await enqueueEntity(db, 'instance_step', stepId, input.now);
  }
  return id;
}

export async function startTaskFromTemplate(
  templateId: string,
  customTitle: string,
): Promise<string> {
  const db = await getDatabase();
  const now = nowIso();
  let taskId = '';
  await db.withTransactionAsync(async () => {
    const templateRow = await db.getFirstAsync<TemplateRow>(
      'SELECT * FROM templates WHERE id = ? AND deleted_at IS NULL',
      templateId,
    );
    if (!templateRow) throw new DataValidationError('Template not found.');
    const stepRows = await db.getAllAsync<TemplateStepRow>(
      `SELECT * FROM template_steps WHERE template_id = ? AND deleted_at IS NULL
       ORDER BY sort_order ASC, id ASC`,
      templateId,
    );
    if (stepRows.length === 0) throw new DataValidationError('This template has no steps.');
    const category = await db.getFirstAsync<CategoryRow>(
      'SELECT * FROM categories WHERE id = ?',
      templateRow.category_id,
    );
    const stepTree = buildTemplateStepTree(stepRows.map(rowToTemplateStep));
    const snapshot = snapshotFromTemplate(
      rowToTemplate(templateRow),
      category?.label ?? 'Other',
      stepTree.rows.map((row) => row.step),
    );
    taskId = await insertTaskFromSource(db, {
      title: taskTitle(customTitle, templateRow.title),
      sourceTemplateId: templateId,
      snapshot,
      steps: snapshot.steps,
      now,
    });
  });
  return taskId;
}

export async function toggleInstanceStep(stepId: string, checked: boolean): Promise<void> {
  const db = await getDatabase();
  const now = nowIso();
  await db.withTransactionAsync(async () => {
    const row = await db.getFirstAsync<InstanceStepRow>(
      'SELECT * FROM instance_steps WHERE id = ? AND deleted_at IS NULL',
      stepId,
    );
    if (!row) throw new DataValidationError('Step not found.');
    if ((Number(row.checked) === 1) === checked) return;
    const task = await db.getFirstAsync<TaskRow>(
      'SELECT * FROM task_instances WHERE id = ? AND deleted_at IS NULL',
      row.instance_id,
    );
    if (!task) throw new DataValidationError('Task not found.');
    if (task.status !== 'active' && task.status !== 'paused') {
      throw new DataValidationError('This task is no longer active.');
    }
    await db.runAsync(
      `UPDATE instance_steps
       SET checked = ?, checked_at = ?, updated_at = ?, revision = revision + 1, dirty = 1
       WHERE id = ?`,
      checked ? 1 : 0,
      checked ? now : null,
      now,
      stepId,
    );
    await enqueueEntity(db, 'instance_step', stepId, now);
  });
}

export async function updateInstanceStep(
  stepId: string,
  input: { title: string; notes: string; assetKey: string | null; customImageId: string | null },
): Promise<void> {
  const db = await getDatabase();
  const now = nowIso();
  await db.withTransactionAsync(async () => {
    const row = await db.getFirstAsync<InstanceStepRow>(
      'SELECT * FROM instance_steps WHERE id = ? AND deleted_at IS NULL',
      stepId,
    );
    if (!row) throw new DataValidationError('Step not found.');
    const task = await db.getFirstAsync<TaskRow>(
      'SELECT * FROM task_instances WHERE id = ? AND deleted_at IS NULL',
      row.instance_id,
    );
    if (!task) throw new DataValidationError('Task not found.');
    if (task.status !== 'active' && task.status !== 'paused') {
      throw new DataValidationError('Only active tasks can be edited.');
    }
    const title = requiredTitle(input.title, 'Step title', MAX_STEP_TITLE);
    const notes = optionalText(input.notes, MAX_NOTES);
    const art = normalizeArt(input.assetKey, input.customImageId);
    await assertImageExists(db, art.customImageId);
    if (
      row.title === title &&
      row.notes === notes &&
      (row.asset_key ?? null) === art.assetKey &&
      (row.custom_image_id ?? null) === art.customImageId
    ) {
      return;
    }
    await db.runAsync(
      `UPDATE instance_steps
       SET title = ?, notes = ?, asset_key = ?, custom_image_id = ?, updated_at = ?,
           revision = revision + 1, dirty = 1
       WHERE id = ?`,
      title,
      notes,
      art.assetKey,
      art.customImageId,
      now,
      stepId,
    );
    await enqueueEntity(db, 'instance_step', stepId, now);
  });
}

export async function addAdhocStep(
  taskId: string,
  input: { title: string; notes: string; assetKey: string | null; customImageId: string | null },
  parentStepId: string | null = null,
): Promise<string> {
  const db = await getDatabase();
  const now = nowIso();
  const stepId = newId();
  await db.withTransactionAsync(async () => {
    const task = await db.getFirstAsync<TaskRow>(
      'SELECT * FROM task_instances WHERE id = ? AND deleted_at IS NULL',
      taskId,
    );
    if (!task) throw new DataValidationError('Task not found.');
    if (task.status !== 'active' && task.status !== 'paused') {
      throw new DataValidationError('Steps can only be added to active tasks.');
    }
    const title = requiredTitle(input.title, 'Step title', MAX_STEP_TITLE);
    const notes = optionalText(input.notes, MAX_NOTES);
    const art = normalizeArt(input.assetKey, input.customImageId);
    await assertImageExists(db, art.customImageId);
    let parentId: string | null = null;
    if (parentStepId) {
      parentId = parentStepId;
      let cursor: string | null = parentStepId;
      let depth = 0;
      const seen = new Set<string>();
      while (cursor) {
        if (seen.has(cursor)) {
          throw new DataValidationError('That subtask parent is invalid.');
        }
        seen.add(cursor);
        const parentRow: InstanceStepRow | null = await db.getFirstAsync<InstanceStepRow>(
          `SELECT * FROM instance_steps
           WHERE id = ? AND instance_id = ? AND deleted_at IS NULL`,
          cursor,
          taskId,
        );
        if (!parentRow) {
          throw new DataValidationError('The parent step is no longer available.');
        }
        depth += 1;
        if (depth > MAX_SUBTASK_LAYERS) {
          throw new DataValidationError(
            `Subtasks can only be nested ${MAX_SUBTASK_LAYERS} levels deep.`,
          );
        }
        cursor = parentRow.parent_instance_step_id;
      }
    }
    const orderRow = await db.getFirstAsync<{ next_order: number | null }>(
      'SELECT MAX(sort_order) + 1 AS next_order FROM instance_steps WHERE instance_id = ?',
      taskId,
    );
    await db.runAsync(
      `INSERT INTO instance_steps (
         id, instance_id, source_step_id, parent_instance_step_id, sort_order, title, notes,
         asset_key, custom_image_id,
         checked, checked_at, created_at, updated_at, deleted_at, revision, base_revision,
         base_hash, remote_file_id, remote_fingerprint, dirty, synced_at
       ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?, NULL, 1, 0, NULL, NULL, NULL, 1, NULL)`,
      stepId,
      taskId,
      parentId,
      Number(orderRow?.next_order ?? 0),
      title,
      notes,
      art.assetKey,
      art.customImageId,
      now,
      now,
    );
    await enqueueEntity(db, 'instance_step', stepId, now);
  });
  return stepId;
}

export async function deleteAdhocStep(stepId: string): Promise<void> {
  const db = await getDatabase();
  const now = nowIso();
  await db.withTransactionAsync(async () => {
    const row = await db.getFirstAsync<InstanceStepRow>(
      'SELECT * FROM instance_steps WHERE id = ? AND deleted_at IS NULL',
      stepId,
    );
    if (!row) return;
    if (row.source_step_id !== null) {
      throw new DataValidationError('Template steps cannot be removed from a task.');
    }
    const task = await db.getFirstAsync<TaskRow>(
      'SELECT * FROM task_instances WHERE id = ? AND deleted_at IS NULL',
      row.instance_id,
    );
    if (!task) throw new DataValidationError('Task not found.');
    if (task.status !== 'active' && task.status !== 'paused') {
      throw new DataValidationError('Only active tasks can be edited.');
    }
    const subtree = await db.getAllAsync<InstanceStepRow>(
      `WITH RECURSIVE subtree(id) AS (
         SELECT id FROM instance_steps
         WHERE id = ? AND instance_id = ? AND deleted_at IS NULL
         UNION
         SELECT child.id FROM instance_steps child
         JOIN subtree parent ON child.parent_instance_step_id = parent.id
         WHERE child.instance_id = ? AND child.deleted_at IS NULL
       )
       SELECT * FROM instance_steps WHERE id IN (SELECT id FROM subtree)`,
      stepId,
      row.instance_id,
      row.instance_id,
    );
    for (const descendant of subtree) {
      await db.runAsync(
        `UPDATE instance_steps
         SET deleted_at = ?, updated_at = ?, revision = revision + 1, dirty = 1
         WHERE id = ?`,
        now,
        now,
        descendant.id,
      );
      await enqueueEntity(db, 'instance_step', descendant.id, now);
      await db.runAsync(
        "DELETE FROM sync_conflicts WHERE entity_type = 'instance_step' AND entity_id = ?",
        descendant.id,
      );
    }
  });
}

export async function renameTask(taskId: string, title: string, instanceNote: string): Promise<void> {
  const db = await getDatabase();
  const now = nowIso();
  await db.withTransactionAsync(async () => {
    const row = await db.getFirstAsync<TaskRow>(
      'SELECT * FROM task_instances WHERE id = ? AND deleted_at IS NULL',
      taskId,
    );
    if (!row) throw new DataValidationError('Task not found.');
    const nextTitle = taskTitle(title, row.title);
    const nextNote = optionalText(instanceNote, MAX_INSTANCE_NOTE);
    if (row.title === nextTitle && row.instance_note === nextNote) return;
    await db.runAsync(
      `UPDATE task_instances
       SET title = ?, instance_note = ?, updated_at = ?, revision = revision + 1, dirty = 1
       WHERE id = ?`,
      nextTitle,
      nextNote,
      now,
      taskId,
    );
    await enqueueEntity(db, 'instance', taskId, now);
  });
}

export async function updateTaskCover(
  taskId: string,
  input: { coverAsset: string | null; customImageId: string | null },
): Promise<void> {
  const db = await getDatabase();
  const now = nowIso();
  await db.withTransactionAsync(async () => {
    const row = await db.getFirstAsync<TaskRow>(
      'SELECT * FROM task_instances WHERE id = ? AND deleted_at IS NULL',
      taskId,
    );
    if (!row) throw new DataValidationError('Task not found.');
    const art = normalizeArt(input.coverAsset, input.customImageId);
    await assertImageExists(db, art.customImageId);
    if (
      (row.cover_asset ?? null) === art.assetKey &&
      (row.custom_image_id ?? null) === art.customImageId
    ) {
      return;
    }
    await db.runAsync(
      `UPDATE task_instances
       SET cover_asset = ?, custom_image_id = ?, updated_at = ?,
           revision = revision + 1, dirty = 1
       WHERE id = ?`,
      art.assetKey,
      art.customImageId,
      now,
      taskId,
    );
    await enqueueEntity(db, 'instance', taskId, now);
  });
}

export async function setTaskPaused(taskId: string, paused: boolean): Promise<void> {
  const db = await getDatabase();
  const now = nowIso();
  await db.withTransactionAsync(async () => {
    const row = await db.getFirstAsync<TaskRow>(
      'SELECT * FROM task_instances WHERE id = ? AND deleted_at IS NULL',
      taskId,
    );
    if (!row) throw new DataValidationError('Task not found.');
    if (row.status !== 'active' && row.status !== 'paused') {
      throw new DataValidationError('Only active tasks can be paused or resumed.');
    }
    const nextStatus: TaskStatus = paused ? 'paused' : 'active';
    if (row.status === nextStatus) return;
    await db.runAsync(
      `UPDATE task_instances
       SET status = ?, updated_at = ?, revision = revision + 1, dirty = 1
       WHERE id = ?`,
      nextStatus,
      now,
      taskId,
    );
    await enqueueEntity(db, 'instance', taskId, now);
  });
}

export async function archiveTask(taskId: string): Promise<void> {
  const db = await getDatabase();
  const now = nowIso();
  await db.withTransactionAsync(async () => {
    const row = await db.getFirstAsync<TaskRow>(
      'SELECT * FROM task_instances WHERE id = ? AND deleted_at IS NULL',
      taskId,
    );
    if (!row) throw new DataValidationError('Task not found.');
    if (row.status === 'archived') return;
    await db.runAsync(
      `UPDATE task_instances
       SET status = 'archived', updated_at = ?, revision = revision + 1, dirty = 1
       WHERE id = ?`,
      now,
      taskId,
    );
    await enqueueEntity(db, 'instance', taskId, now);
  });
}

async function loadTaskAndSteps(
  db: SqlDriver,
  taskId: string,
  includeDeleted = false,
): Promise<{ task: TaskRow; steps: InstanceStepRow[] }> {
  const task = await db.getFirstAsync<TaskRow>(
    `SELECT * FROM task_instances WHERE id = ? ${includeDeleted ? '' : 'AND deleted_at IS NULL'}`,
    taskId,
  );
  if (!task) throw new DataValidationError('Task not found.');
  const steps = await db.getAllAsync<InstanceStepRow>(
    `SELECT * FROM instance_steps
     WHERE instance_id = ? ${includeDeleted ? '' : 'AND deleted_at IS NULL'}
     ORDER BY sort_order ASC, id ASC`,
    taskId,
  );
  return { task, steps };
}

export async function markTaskComplete(taskId: string): Promise<void> {
  const db = await getDatabase();
  const now = nowIso();
  await db.withTransactionAsync(async () => {
    const { task, steps } = await loadTaskAndSteps(db, taskId);
    if (task.status === 'completed') return;
    if (task.status === 'archived') {
      throw new DataValidationError('Archived tasks cannot be marked complete.');
    }
    if (steps.length === 0) throw new DataValidationError('This task has no steps to complete.');
    if (!steps.every((step) => Number(step.checked) === 1)) {
      throw new DataValidationError('Check every step before marking the task complete.');
    }
    await db.runAsync(
      `UPDATE task_instances
       SET status = 'completed', completed_at = ?, updated_at = ?, revision = revision + 1, dirty = 1
       WHERE id = ?`,
      now,
      now,
      taskId,
    );
    await enqueueEntity(db, 'instance', taskId, now);
  });
}

export async function deleteTask(taskId: string): Promise<void> {
  const db = await getDatabase();
  const now = nowIso();
  await db.withTransactionAsync(async () => {
    const { task, steps } = await loadTaskAndSteps(db, taskId);
    if (task.deleted_at) return;
    await db.runAsync(
      `UPDATE task_instances
       SET deleted_at = ?, updated_at = ?, revision = revision + 1, dirty = 1
       WHERE id = ?`,
      now,
      now,
      taskId,
    );
    await enqueueEntity(db, 'instance', taskId, now);
    for (const step of steps) {
      await db.runAsync(
        `UPDATE instance_steps
         SET deleted_at = ?, updated_at = ?, revision = revision + 1, dirty = 1
         WHERE id = ?`,
        now,
        now,
        step.id,
      );
      await enqueueEntity(db, 'instance_step', step.id, now);
    }
  });
}

async function deleteTaskSet(
  db: SqlDriver,
  tasks: TaskRow[],
  now: string,
): Promise<{ tasks: number; steps: number }> {
  if (tasks.length === 0) return { tasks: 0, steps: 0 };
  const taskIds = new Set(tasks.map((task) => task.id));
  const allSteps = await db.getAllAsync<InstanceStepRow>(
    'SELECT * FROM instance_steps WHERE deleted_at IS NULL',
  );
  const steps = allSteps.filter((step) => taskIds.has(step.instance_id));

  for (const task of tasks) {
    await db.runAsync(
      `UPDATE task_instances
       SET deleted_at = ?, updated_at = ?, revision = revision + 1, dirty = 1
       WHERE id = ?`,
      now,
      now,
      task.id,
    );
    await enqueueEntity(db, 'instance', task.id, now);
    await db.runAsync(
      "DELETE FROM sync_conflicts WHERE entity_type = 'instance' AND entity_id = ?",
      task.id,
    );
  }
  for (const step of steps) {
    await db.runAsync(
      `UPDATE instance_steps
       SET deleted_at = ?, updated_at = ?, revision = revision + 1, dirty = 1
       WHERE id = ?`,
      now,
      now,
      step.id,
    );
    await enqueueEntity(db, 'instance_step', step.id, now);
    await db.runAsync(
      "DELETE FROM sync_conflicts WHERE entity_type = 'instance_step' AND entity_id = ?",
      step.id,
    );
  }
  return { tasks: tasks.length, steps: steps.length };
}

/**
 * Removes completed and archived task history. Templates, categories, active
 * tasks and sync queue data for deletion propagation are preserved.
 */
export async function clearHistory(): Promise<{ tasks: number; steps: number }> {
  const db = await getDatabase();
  const now = nowIso();
  let summary = { tasks: 0, steps: 0 };
  await db.withTransactionAsync(async () => {
    const tasks = await db.getAllAsync<TaskRow>(
      `SELECT * FROM task_instances
       WHERE deleted_at IS NULL AND status IN ('completed', 'archived')`,
    );
    summary = await deleteTaskSet(db, tasks, now);
  });
  return summary;
}

/**
 * Removes every active, paused, completed and archived task. Templates and
 * categories remain available for starting fresh checklists.
 */
export async function deleteAllTaskProgress(): Promise<{ tasks: number; steps: number }> {
  const db = await getDatabase();
  const now = nowIso();
  let summary = { tasks: 0, steps: 0 };
  await db.withTransactionAsync(async () => {
    const tasks = await db.getAllAsync<TaskRow>(
      'SELECT * FROM task_instances WHERE deleted_at IS NULL',
    );
    summary = await deleteTaskSet(db, tasks, now);
  });
  return summary;
}

export async function repeatTask(
  taskId: string,
  options: { completeOriginal?: boolean } = {},
): Promise<string> {
  const db = await getDatabase();
  const now = nowIso();
  let newTaskId = '';
  await db.withTransactionAsync(async () => {
    const { task, steps } = await loadTaskAndSteps(db, taskId);
    if (options.completeOriginal && (task.status === 'active' || task.status === 'paused')) {
      if (steps.length === 0) throw new DataValidationError('This task has no steps to complete.');
      if (!steps.every((step) => Number(step.checked) === 1)) {
        throw new DataValidationError('Check every step before completing this task.');
      }
      await db.runAsync(
        `UPDATE task_instances
         SET status = 'completed', completed_at = ?, updated_at = ?, revision = revision + 1, dirty = 1
         WHERE id = ?`,
        now,
        now,
        taskId,
      );
      await enqueueEntity(db, 'instance', taskId, now);
    }

    let sourceTemplateId = task.source_template_id;
    let snapshot: TemplateSnapshot | null = null;
    let sourceSteps: SnapshotStep[] = [];

    if (sourceTemplateId) {
      const templateRow = await db.getFirstAsync<TemplateRow>(
        'SELECT * FROM templates WHERE id = ? AND deleted_at IS NULL',
        sourceTemplateId,
      );
      if (templateRow) {
        const templateSteps = await db.getAllAsync<TemplateStepRow>(
          `SELECT * FROM template_steps WHERE template_id = ? AND deleted_at IS NULL
           ORDER BY sort_order ASC, id ASC`,
          sourceTemplateId,
        );
        if (templateSteps.length > 0) {
          const category = await db.getFirstAsync<CategoryRow>(
            'SELECT * FROM categories WHERE id = ?',
            templateRow.category_id,
          );
          const template = rowToTemplate(templateRow);
          const stepTree = buildTemplateStepTree(templateSteps.map(rowToTemplateStep));
          snapshot = snapshotFromTemplate(
            template,
            category?.label ?? task.category_label,
            stepTree.rows.map((row) => row.step),
          );
          sourceSteps = snapshot.steps;
        }
      }
    }

    if (!snapshot) {
      // The live template is gone: fall back to the immutable snapshot saved with the original task.
      const parsed = rowToTask(task).snapshot;
      if (parsed.steps.length === 0) {
        throw new DataValidationError(
          'The original template is unavailable and this task has no saved steps to repeat.',
        );
      }
      snapshot = parsed;
      sourceSteps = parsed.steps;
      sourceTemplateId = null;
      if (task.source_template_id) sourceTemplateId = task.source_template_id;
    }

    newTaskId = await insertTaskFromSource(db, {
      title: task.title,
      sourceTemplateId: snapshot.templateId || task.source_template_id || null,
      snapshot,
      steps: sourceSteps,
      now,
    });
  });
  return newTaskId;
}

// ---------------------------------------------------------------------------
// Attachments
// ---------------------------------------------------------------------------

export async function saveAttachment(input: {
  id: string;
  contentHash: string;
  mimeType: string;
  localPath: string;
  dataBase64: string;
  size: number;
}): Promise<Attachment> {
  const db = await getDatabase();
  const now = nowIso();
  let result: Attachment | null = null;
  await db.withTransactionAsync(async () => {
    const existing = await db.getFirstAsync<
      import('@/db/mappers').AttachmentRow
    >('SELECT * FROM attachments WHERE content_hash = ?', input.contentHash.toLowerCase());
    if (existing) {
      if (!existing.deleted_at) {
        if (existing.local_path !== input.localPath) {
          await db.runAsync(
            'UPDATE attachments SET local_path = ? WHERE id = ?',
            input.localPath,
            existing.id,
          );
          existing.local_path = input.localPath;
        }
        result = rowToAttachment(existing);
        return;
      }
      const updatedAt = now;
      await db.runAsync(
        `UPDATE attachments
         SET deleted_at = NULL, local_path = ?, data_base64 = ?, mime_type = ?, size = ?,
             updated_at = ?, revision = revision + 1, dirty = 1
         WHERE id = ?`,
        input.localPath,
        input.dataBase64,
        input.mimeType,
        input.size,
        updatedAt,
        existing.id,
      );
      await enqueueEntity(db, 'attachment', existing.id, now);
      const row = await db.getFirstAsync<import('@/db/mappers').AttachmentRow>(
        'SELECT * FROM attachments WHERE id = ?',
        existing.id,
      );
      if (row) result = rowToAttachment(row);
      return;
    }
    await db.runAsync(
      `INSERT INTO attachments (
         id, content_hash, mime_type, local_path, data_base64, size, created_at, updated_at,
         deleted_at, revision, base_revision, base_hash, remote_file_id, remote_fingerprint,
         dirty, synced_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 1, 0, NULL, NULL, NULL, 1, NULL)`,
      input.id,
      input.contentHash.toLowerCase(),
      input.mimeType,
      input.localPath,
      input.dataBase64,
      input.size,
      now,
      now,
    );
    await enqueueEntity(db, 'attachment', input.id, now);
    const row = await db.getFirstAsync<import('@/db/mappers').AttachmentRow>(
      'SELECT * FROM attachments WHERE id = ?',
      input.id,
    );
    if (row) result = rowToAttachment(row);
  });
  if (!result) throw new Error('The image could not be saved.');
  return result;
}
