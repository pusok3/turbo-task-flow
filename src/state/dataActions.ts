import {
  addAdhocStep,
  archiveTask,
  clearHistory,
  createCategory,
  createTemplate,
  deleteAdhocStep,
  deleteAllTaskProgress,
  deleteCategory,
  deleteTask,
  deleteTemplate,
  duplicateTemplate,
  markTaskComplete,
  renameCategory,
  renameTask,
  repeatTask,
  saveAttachment,
  setTaskPaused,
  startTaskFromTemplate,
  toggleInstanceStep,
  updateInstanceStep,
  updateTaskCover,
  updateTemplate,
} from '@/db/workflows';
import type { Attachment, StepDraft, TemplateDraft } from '@/domain/models';
import { notifyDataChanged } from '@/lib/syncEvents';

/**
 * UI-facing mutations. Each one waits for the SQLite transaction, then signals
 * the UI to reload and the sync provider to debounce an automatic push. Never
 * holds UI state as the source of truth.
 */

export async function actionCreateTemplate(draft: TemplateDraft): Promise<string> {
  const id = await createTemplate(draft);
  notifyDataChanged({ push: true });
  return id;
}

export async function actionUpdateTemplate(id: string, draft: TemplateDraft): Promise<void> {
  await updateTemplate(id, draft);
  notifyDataChanged({ push: true });
}

export async function actionDuplicateTemplate(id: string): Promise<string> {
  const copyId = await duplicateTemplate(id);
  notifyDataChanged({ push: true });
  return copyId;
}

export async function actionDeleteTemplate(id: string): Promise<void> {
  await deleteTemplate(id);
  notifyDataChanged({ push: true });
}

export async function actionStartTask(templateId: string, title: string): Promise<string> {
  const taskId = await startTaskFromTemplate(templateId, title);
  notifyDataChanged({ push: true });
  return taskId;
}

export async function actionToggleStep(stepId: string, checked: boolean): Promise<void> {
  await toggleInstanceStep(stepId, checked);
  notifyDataChanged({ push: true });
}

export async function actionUpdateInstanceStep(stepId: string, input: StepDraft): Promise<void> {
  await updateInstanceStep(stepId, {
    title: input.title,
    notes: input.notes,
    assetKey: input.assetKey,
    customImageId: input.customImageId,
  });
  notifyDataChanged({ push: true });
}

export async function actionAddAdhocStep(
  taskId: string,
  input: { title: string; notes: string; assetKey: string | null; customImageId: string | null },
  parentStepId: string | null = null,
): Promise<string> {
  const id = await addAdhocStep(taskId, input, parentStepId);
  notifyDataChanged({ push: true });
  return id;
}

export async function actionDeleteAdhocStep(stepId: string): Promise<void> {
  await deleteAdhocStep(stepId);
  notifyDataChanged({ push: true });
}

export async function actionUpdateTaskCover(
  taskId: string,
  input: { coverAsset: string | null; customImageId: string | null },
): Promise<void> {
  await updateTaskCover(taskId, input);
  notifyDataChanged({ push: true });
}

export async function actionClearHistory(): Promise<{ tasks: number; steps: number }> {
  const result = await clearHistory();
  notifyDataChanged({ push: true });
  return result;
}

export async function actionDeleteAllTaskProgress(): Promise<{ tasks: number; steps: number }> {
  const result = await deleteAllTaskProgress();
  notifyDataChanged({ push: true });
  return result;
}

export async function actionRenameTask(
  taskId: string,
  title: string,
  note: string,
): Promise<void> {
  await renameTask(taskId, title, note);
  notifyDataChanged({ push: true });
}

export async function actionSetTaskPaused(taskId: string, paused: boolean): Promise<void> {
  await setTaskPaused(taskId, paused);
  notifyDataChanged({ push: true });
}

export async function actionArchiveTask(taskId: string): Promise<void> {
  await archiveTask(taskId);
  notifyDataChanged({ push: true });
}

export async function actionMarkTaskComplete(taskId: string): Promise<void> {
  await markTaskComplete(taskId);
  notifyDataChanged({ push: true });
}

export async function actionRepeatTask(
  taskId: string,
  completeOriginal: boolean,
): Promise<string> {
  const newId = await repeatTask(taskId, { completeOriginal });
  notifyDataChanged({ push: true });
  return newId;
}

export async function actionDeleteTask(taskId: string): Promise<void> {
  await deleteTask(taskId);
  notifyDataChanged({ push: true });
}

export async function actionCreateCategory(label: string) {
  const category = await createCategory(label);
  notifyDataChanged({ push: true });
  return category;
}

export async function actionRenameCategory(id: string, label: string): Promise<void> {
  await renameCategory(id, label);
  notifyDataChanged({ push: true });
}

export async function actionDeleteCategory(id: string): Promise<void> {
  await deleteCategory(id);
  notifyDataChanged({ push: true });
}

export async function actionSavePickedAttachment(input: {
  id: string;
  contentHash: string;
  mimeType: string;
  localPath: string;
  dataBase64: string;
  size: number;
}): Promise<Attachment> {
  const attachment = await saveAttachment(input);
  notifyDataChanged({ push: true });
  return attachment;
}
