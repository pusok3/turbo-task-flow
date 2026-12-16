/** @jest-environment node */
import { closeDatabaseForTests, getDatabase, setDatabaseDriverForTests } from '@/db/client';
import {
  getAttachment,
  getCategory,
  getPendingCounts,
  getTaskWithSteps,
  getTemplateWithSteps,
  listActiveTasks,
  listAttachments,
  listCategories,
  listHistoryTasks,
  listOutboxEntries,
  listTemplatesWithSteps,
} from '@/db/queries';
import { NodeSqliteDriver } from '@/db/__tests__/nodeDriver';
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
  ensureSeedData,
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
import { STARTER_CATEGORIES, STARTER_TEMPLATES } from '@/domain/starters';

async function seededTemplate(title: string) {
  const templates = await listTemplatesWithSteps();
  const template = templates.find((entry) => entry.title === title);
  if (!template) throw new Error(`Missing seeded template: ${title}`);
  return template;
}

async function checkAllSteps(taskId: string) {
  const task = await getTaskWithSteps(taskId);
  if (!task) throw new Error('Task missing');
  for (const step of task.steps) {
    await toggleInstanceStep(step.id, true);
  }
}

async function resetOutbox() {
  const db = await getDatabase();
  await db.runAsync('DELETE FROM outbox');
}

beforeEach(async () => {
  setDatabaseDriverForTests(new NodeSqliteDriver());
  await getDatabase();
  await ensureSeedData();
});

afterEach(async () => {
  await closeDatabaseForTests();
});

describe('starter templates', () => {
  it('seeds the two required examples, their steps and categories exactly once', async () => {
    const templates = await listTemplatesWithSteps();
    const edit = templates.find((entry) => entry.title === 'Edit YouTube Video');
    const sew = templates.find((entry) => entry.title === 'Sew Jacket Lining');
    expect(edit?.steps.map((step) => step.title)).toEqual([
      'Record and finalize voiceover',
      'Import and organize footage',
      'Rough cut the video',
      'Align voiceover and refine pacing',
      'Plan visual storytelling and B-roll',
      'Add motion graphics and memes',
      'Add sound effects',
      'Add background music',
      'Color grade',
      'Add and review captions',
      'Review full edit',
      'Export final video',
    ]);
    expect(edit?.steps).toHaveLength(12);
    expect(sew?.steps).toHaveLength(8);
    expect(sew?.steps[0].title).toBe("Review the jacket's construction plan");
    expect(sew?.steps[7].title).toBe('Press and inspect');
    expect(sew?.coverAsset).toBe('work-jacket');
    expect(edit?.coverAsset).toBe('video-editing');
    expect((await listCategories()).map((category) => category.label)).toEqual([
      'Editing',
      'Sewing',
      'Filming',
      'Other',
    ]);
    expect((await getPendingCounts()).outbox).toBe(4 + 2 + 12 + 8);

    // Calling ensureSeedData again is a no-op.
    await ensureSeedData();
    expect(await listTemplatesWithSteps()).toHaveLength(2);
    expect((await getPendingCounts()).outbox).toBe(26);
  });

  it('does not reinsert a deleted starter template later', async () => {
    const template = await seededTemplate('Edit YouTube Video');
    await deleteTemplate(template.id);
    await ensureSeedData();
    const templates = await listTemplatesWithSteps();
    expect(templates.map((entry) => entry.title)).toEqual(['Sew Jacket Lining']);
    expect(await getTemplateWithSteps(template.id)).toBeNull();
    const withDeleted = await getTemplateWithSteps(template.id, true);
    expect(withDeleted?.deletedAt).toBeTruthy();
    // Tombstones for the template and its steps remain in the outbox.
    const outbox = await listOutboxEntries();
    expect(outbox.some((entry) => entry.entityType === 'template' && entry.entityId === template.id)).toBe(true);
    expect(
      outbox.filter((entry) => entry.entityType === 'template_step' && entry.entityId.startsWith('a7e1c001')),
    ).toHaveLength(12);
  });
});

describe('template create/edit/reorder/duplicate/delete', () => {
  it('creates a template with notes and optional images', async () => {
    await resetOutbox();
    const attachment = await saveAttachment({
      id: 'att-cover-0001',
      contentHash: 'a'.repeat(64),
      mimeType: 'image/jpeg',
      localPath: 'file:///documents/attachments/a.jpg',
      dataBase64: '/9j/AAAA',
      size: 6,
    });
    const category = (await listCategories())[0];
    const templateId = await createTemplate({
      title: '  Build a Shop Shelf  ',
      categoryId: category.id,
      coverAsset: 'denim-tools',
      customImageId: attachment.id,
      description: '  A shelf workflow.  ',
      steps: [
        { title: 'Measure', notes: '  Record width and depth  ', assetKey: 'pattern-making', customImageId: null },
        { title: 'Cut lumber', notes: '', assetKey: null, customImageId: null },
      ],
    });
    const template = await getTemplateWithSteps(templateId);
    expect(template?.title).toBe('Build a Shop Shelf');
    expect(template?.categoryId).toBe(category.id);
    // A custom cover wins over a built-in cover and only the stable ID is stored.
    expect(template?.coverAsset).toBeNull();
    expect(template?.customImageId).toBe(attachment.id);
    expect(template?.description).toBe('A shelf workflow.');
    expect(template?.steps.map((step) => step.title)).toEqual(['Measure', 'Cut lumber']);
    expect(template?.steps[0].notes).toBe('Record width and depth');
    expect(template?.stepOrder).toEqual(template?.steps.map((step) => step.id));
    expect(await getPendingCounts()).toMatchObject({ outbox: 4 });
  });

  it('validates title, category, steps and image references', async () => {
    const category = (await listCategories())[0];
    await expect(
      createTemplate({
        title: '   ',
        categoryId: category.id,
        coverAsset: null,
        customImageId: null,
        description: '',
        steps: [{ title: 'A', notes: '', assetKey: null, customImageId: null }],
      }),
    ).rejects.toThrow(/title/i);
    await expect(
      createTemplate({
        title: 'No steps',
        categoryId: category.id,
        coverAsset: null,
        customImageId: null,
        description: '',
        steps: [],
      }),
    ).rejects.toThrow(/at least one step/i);
    await expect(
      createTemplate({
        title: 'Bad image',
        categoryId: category.id,
        coverAsset: null,
        customImageId: 'att-missing-0001',
        description: '',
        steps: [{ title: 'A', notes: '', assetKey: null, customImageId: null }],
      }),
    ).rejects.toThrow(/image/i);
    await expect(
      createTemplate({
        title: 'Bad category',
        categoryId: 'cat-missing-0001',
        coverAsset: null,
        customImageId: null,
        description: '',
        steps: [{ title: 'A', notes: '', assetKey: null, customImageId: null }],
      }),
    ).rejects.toThrow(/category/i);
  });

  it('updates metadata, reorders steps, adds and tombstones removed steps', async () => {
    const category = (await listCategories())[1];
    const categories = await listCategories();
    const targetCategory = categories.find((entry) => entry.id !== category.id)!;
    const id = await createTemplate({
      title: 'Draft',
      categoryId: category.id,
      coverAsset: 'camera',
      customImageId: null,
      description: '',
      steps: [
        { title: 'One', notes: 'first', assetKey: 'microphone', customImageId: null },
        { title: 'Two', notes: '', assetKey: 'folder', customImageId: null },
        { title: 'Three', notes: '', assetKey: null, customImageId: null },
      ],
    });
    const before = (await getTemplateWithSteps(id))!;
    const [one, two, three] = before.steps;
    await updateTemplate(id, {
      title: 'New title',
      categoryId: targetCategory.id,
      coverAsset: null,
      customImageId: null,
      description: 'Updated description',
      steps: [
        { id: three.id, title: 'Three', notes: 'moved to first', assetKey: 'iron', customImageId: null },
        { id: one.id, title: 'One edited', notes: 'first', assetKey: 'microphone', customImageId: null },
        { title: 'Four new', notes: 'fresh', assetKey: 'scissors', customImageId: null },
      ],
    });
    const after = (await getTemplateWithSteps(id))!;
    expect(after.title).toBe('New title');
    expect(after.categoryId).toBe(targetCategory.id);
    expect(after.coverAsset).toBeNull();
    expect(after.description).toBe('Updated description');
    expect(after.steps.map((step) => step.title)).toEqual(['Three', 'One edited', 'Four new']);
    expect(after.steps[0].notes).toBe('moved to first');
    expect(after.steps[0].id).toBe(three.id);
    expect(after.stepOrder).toEqual([three.id, one.id, after.steps[2].id]);
    expect(after.revision).toBeGreaterThan(before.revision);
    expect(after.steps[0].revision).toBe(three.revision + 1);
    // The removed step remains as a local tombstone for sync.
    const db = await getDatabase();
    const removed = await db.getFirstAsync<{ deleted_at: string | null }>(
      'SELECT deleted_at FROM template_steps WHERE id = ?',
      two.id,
    );
    expect(removed?.deleted_at).toBeTruthy();
    const outbox = await listOutboxEntries();
    expect(outbox.some((entry) => entry.entityId === two.id)).toBe(true);
    expect(outbox.some((entry) => entry.entityId === after.steps[2].id)).toBe(true);
  });

  it('duplicates a template with independent steps and deletes it safely', async () => {
    const source = await seededTemplate('Sew Jacket Lining');
    const copyId = await duplicateTemplate(source.id);
    const copy = await getTemplateWithSteps(copyId);
    expect(copy?.title).toBe('Sew Jacket Lining (copy)');
    expect(copy?.steps).toHaveLength(8);
    expect(copy?.steps.map((step) => step.title)).toEqual(source.steps.map((step) => step.title));
    expect(copy?.steps.map((step) => step.id)).not.toEqual(source.steps.map((step) => step.id));
    const sourceAfter = (await getTemplateWithSteps(source.id))!;
    expect(sourceAfter.steps.map((step) => step.title)).toEqual(source.steps.map((step) => step.title));
    await deleteTemplate(copyId);
    expect(await getTemplateWithSteps(copyId)).toBeNull();
    expect((await getTemplateWithSteps(source.id))?.steps).toHaveLength(8);
  });

  it('creates nested template subtasks and preserves the tree through task start, repeat and duplication', async () => {
    const category = (await listCategories())[0];
    const rootId = 'stp-root-0001';
    const childId = 'stp-child-0001';
    const grandchildId = 'stp-grand-0001';
    const templateId = await createTemplate({
      title: 'Nested workflow',
      categoryId: category.id,
      coverAsset: 'folder',
      customImageId: null,
      description: 'Nested steps',
      steps: [
        {
          id: rootId,
          parentStepId: null,
          title: 'Root step',
          notes: '',
          assetKey: null,
          customImageId: null,
        },
        {
          id: childId,
          parentStepId: rootId,
          title: 'Child step',
          notes: '',
          assetKey: null,
          customImageId: null,
        },
        {
          id: grandchildId,
          parentStepId: childId,
          title: 'Grandchild step',
          notes: '',
          assetKey: null,
          customImageId: null,
        },
      ],
    });
    const template = (await getTemplateWithSteps(templateId))!;
    expect(template.steps.map((step) => step.parentStepId)).toEqual([null, rootId, childId]);

    const taskId = await startTaskFromTemplate(templateId, 'Nested run');
    const task = (await getTaskWithSteps(taskId))!;
    expect(task.snapshot.steps.map((step) => step.parentSourceStepId)).toEqual([
      null,
      rootId,
      childId,
    ]);
    const steps = new Map(task.steps.map((step) => [step.title, step]));
    expect(steps.get('Child step')?.parentInstanceStepId).toBe(steps.get('Root step')?.id);
    expect(steps.get('Grandchild step')?.parentInstanceStepId).toBe(steps.get('Child step')?.id);

    const repeatedId = await repeatTask(taskId);
    const repeated = (await getTaskWithSteps(repeatedId))!;
    const repeatedSteps = new Map(repeated.steps.map((step) => [step.title, step]));
    expect(repeatedSteps.get('Child step')?.parentInstanceStepId).toBe(
      repeatedSteps.get('Root step')?.id,
    );
    expect(repeatedSteps.get('Grandchild step')?.parentInstanceStepId).toBe(
      repeatedSteps.get('Child step')?.id,
    );

    const copyId = await duplicateTemplate(templateId);
    const copy = (await getTemplateWithSteps(copyId))!;
    expect(copy.steps).toHaveLength(3);
    const copyRoot = copy.steps.find((step) => step.title === 'Root step')!;
    const copyChild = copy.steps.find((step) => step.title === 'Child step')!;
    const copyGrandchild = copy.steps.find((step) => step.title === 'Grandchild step')!;
    expect(copyRoot.id).not.toBe(rootId);
    expect(copyChild.parentStepId).toBe(copyRoot.id);
    expect(copyGrandchild.parentStepId).toBe(copyChild.id);

    await deleteTemplate(templateId);
    const fromSnapshotId = await repeatTask(taskId);
    const fromSnapshot = (await getTaskWithSteps(fromSnapshotId))!;
    const snapshotSteps = new Map(fromSnapshot.steps.map((step) => [step.title, step]));
    expect(snapshotSteps.get('Child step')?.parentInstanceStepId).toBe(
      snapshotSteps.get('Root step')?.id,
    );
    expect(snapshotSteps.get('Grandchild step')?.parentInstanceStepId).toBe(
      snapshotSteps.get('Child step')?.id,
    );
  });

  it('updates nested template steps and tombstones a removed subtree', async () => {
    const category = (await listCategories())[0];
    const rootId = 'stp-up-root-01';
    const childId = 'stp-up-child-1';
    const grandchildId = 'stp-up-grand-1';
    const templateId = await createTemplate({
      title: 'Updatable nested workflow',
      categoryId: category.id,
      coverAsset: null,
      customImageId: null,
      description: '',
      steps: [
        {
          id: rootId,
          parentStepId: null,
          title: 'Root',
          notes: '',
          assetKey: null,
          customImageId: null,
        },
        {
          id: childId,
          parentStepId: rootId,
          title: 'Child',
          notes: '',
          assetKey: null,
          customImageId: null,
        },
      ],
    });
    await updateTemplate(templateId, {
      title: 'Updatable nested workflow',
      categoryId: category.id,
      coverAsset: null,
      customImageId: null,
      description: '',
      steps: [
        {
          id: rootId,
          parentStepId: null,
          title: 'Root',
          notes: '',
          assetKey: null,
          customImageId: null,
        },
        {
          id: childId,
          parentStepId: rootId,
          title: 'Child',
          notes: '',
          assetKey: null,
          customImageId: null,
        },
        {
          id: grandchildId,
          parentStepId: childId,
          title: 'Grandchild',
          notes: '',
          assetKey: null,
          customImageId: null,
        },
      ],
    });
    expect((await getTemplateWithSteps(templateId))?.steps.map((step) => step.parentStepId)).toEqual([
      null,
      rootId,
      childId,
    ]);
    await updateTemplate(templateId, {
      title: 'Updatable nested workflow',
      categoryId: category.id,
      coverAsset: null,
      customImageId: null,
      description: '',
      steps: [
        {
          id: rootId,
          parentStepId: null,
          title: 'Root',
          notes: '',
          assetKey: null,
          customImageId: null,
        },
      ],
    });
    expect((await getTemplateWithSteps(templateId))?.steps.map((step) => step.title)).toEqual([
      'Root',
    ]);
    const db = await getDatabase();
    for (const id of [childId, grandchildId]) {
      const row = await db.getFirstAsync<{ deleted_at: string | null }>(
        'SELECT deleted_at FROM template_steps WHERE id = ?',
        id,
      );
      expect(row?.deleted_at).toBeTruthy();
      expect(
        (await listOutboxEntries()).some(
          (entry) => entry.entityType === 'template_step' && entry.entityId === id,
        ),
      ).toBe(true);
    }
  });

  it('rejects missing, cyclic and too-deep template subtask trees', async () => {
    const category = (await listCategories())[0];
    const base = {
      title: 'Invalid nested workflow',
      categoryId: category.id,
      coverAsset: null,
      customImageId: null,
      description: '',
    };
    await expect(
      createTemplate({
        ...base,
        steps: [
          {
            id: 'stp-bad-child-1',
            parentStepId: 'stp-missing-1',
            title: 'Orphan',
            notes: '',
            assetKey: null,
            customImageId: null,
          },
        ],
      }),
    ).rejects.toThrow(/parent is no longer available/i);
    await expect(
      createTemplate({
        ...base,
        steps: [
          {
            id: 'stp-cycle-0001',
            parentStepId: 'stp-cycle-0002',
            title: 'Cycle A',
            notes: '',
            assetKey: null,
            customImageId: null,
          },
          {
            id: 'stp-cycle-0002',
            parentStepId: 'stp-cycle-0001',
            title: 'Cycle B',
            notes: '',
            assetKey: null,
            customImageId: null,
          },
        ],
      }),
    ).rejects.toThrow(/own ancestor/i);
    const deepSteps = Array.from({ length: 7 }, (_, index) => ({
      id: `stp-deep-000${index}`,
      parentStepId: index === 0 ? null : `stp-deep-000${index - 1}`,
      title: `Deep ${index}`,
      notes: '',
      assetKey: null,
      customImageId: null,
    }));
    await expect(createTemplate({ ...base, steps: deepSteps })).rejects.toThrow(
      /5 levels deep/i,
    );
  });

  it('refuses to delete a category that is in use but allows deletion when unused', async () => {
    const categories = await listCategories();
    const used = categories[0];
    await expect(deleteCategory(used.id)).rejects.toThrow(/used by templates/i);
    expect(await getCategory(used.id)).not.toBeNull();
    const unused = await createCategory('Woodworking');
    await renameCategory(unused.id, 'Woodshop');
    expect((await getCategory(unused.id))?.label).toBe('Woodshop');
    await deleteCategory(unused.id);
    expect(await getCategory(unused.id)).toBeNull();
    const raw = await getCategory(unused.id, true);
    expect(raw?.deletedAt).toBeTruthy();
  });

  it('coalesces rapid outbox writes while keeping the final state queued', async () => {
    await resetOutbox();
    const category = STARTER_CATEGORIES[0];
    await renameCategory(category.id, 'Editing & Color');
    await renameCategory(category.id, 'Post Production');
    const outbox = await listOutboxEntries();
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({ entityType: 'category', entityId: category.id });
    expect((await getCategory(category.id))?.label).toBe('Post Production');
    expect(outbox[0].attempts).toBe(0);
  });
});

describe('task instances and snapshots', () => {
  it('starts two independent tasks from one template and keeps them independent', async () => {
    const template = await seededTemplate('Edit YouTube Video');
    const taskA = await startTaskFromTemplate(template.id, 'Video A — Carhartt Jacket');
    const taskB = await startTaskFromTemplate(template.id, 'Video B — Shop Tour');
    const a0 = (await getTaskWithSteps(taskA))!;
    const b0 = (await getTaskWithSteps(taskB))!;
    expect(a0.title).toBe('Video A — Carhartt Jacket');
    expect(b0.title).toBe('Video B — Shop Tour');
    expect(a0.steps).toHaveLength(12);
    expect(b0.steps).toHaveLength(12);
    expect(a0.steps.map((step) => step.id)).not.toEqual(b0.steps.map((step) => step.id));
    expect(a0.steps.every((step) => !step.checked)).toBe(true);
    expect(a0.snapshot.steps).toHaveLength(12);
    expect(a0.snapshot.steps[0].title).toBe('Record and finalize voiceover');

    await toggleInstanceStep(a0.steps[2].id, true);
    const a1 = (await getTaskWithSteps(taskA))!;
    const b1 = (await getTaskWithSteps(taskB))!;
    const templateAfter = (await getTemplateWithSteps(template.id))!;
    expect(a1.steps[2].checked).toBe(true);
    expect(a1.steps[2].checkedAt).toBeTruthy();
    expect(b1.steps[2].checked).toBe(false);
    expect(templateAfter.steps[2].title).toBe('Rough cut the video');
    expect(a1.steps[0].checked).toBe(false);
    // Progress is independent of the task row: toggling steps does not rewrite instance metadata.
    expect(a1.revision).toBe(a0.revision);
  });

  it('preserves old instances after the source template is edited and deleted', async () => {
    const template = await seededTemplate('Sew Jacket Lining');
    const taskId = await startTaskFromTemplate(template.id, 'Lining for Jacket 04');
    const before = (await getTaskWithSteps(taskId))!;
    await updateTemplate(template.id, {
      title: 'Sew Jacket Lining — revised',
      categoryId: template.categoryId,
      coverAsset: 'work-jacket',
      customImageId: null,
      description: 'Changed',
      steps: [{ id: template.steps[0].id, title: 'Only one step now', notes: 'Template changed', assetKey: 'iron', customImageId: null }],
    });
    const afterEdit = (await getTaskWithSteps(taskId))!;
    expect(afterEdit.title).toBe('Lining for Jacket 04');
    expect(afterEdit.steps.map((step) => step.title)).toEqual(before.steps.map((step) => step.title));
    expect(afterEdit.steps[0].title).toBe("Review the jacket's construction plan");
    expect(afterEdit.snapshot.steps).toHaveLength(8);
    expect(afterEdit.snapshot.title).toBe('Sew Jacket Lining');

    await deleteTemplate(template.id);
    const afterDelete = (await getTaskWithSteps(taskId))!;
    expect(afterDelete.steps).toHaveLength(8);
    expect(afterDelete.snapshot.steps).toHaveLength(8);
    expect(afterDelete.sourceTemplateTitle).toBe('Sew Jacket Lining');

    // Repeating now falls back to the immutable historical snapshot.
    const repeatedId = await repeatTask(taskId);
    const repeated = (await getTaskWithSteps(repeatedId))!;
    expect(repeated.steps.map((step) => step.title)).toEqual(before.steps.map((step) => step.title));
    expect(repeated.steps.every((step) => !step.checked)).toBe(true);
    expect(repeated.id).not.toBe(taskId);
  });

  it('keeps task-level and instance-step edits away from templates and sibling tasks', async () => {
    const template = await seededTemplate('Edit YouTube Video');
    const aId = await startTaskFromTemplate(template.id, 'Video A');
    const bId = await startTaskFromTemplate(template.id, 'Video B');
    const a = (await getTaskWithSteps(aId))!;
    const stepId = a.steps[1].id;
    await updateInstanceStep(stepId, {
      title: 'Import footage (my folders)',
      notes: 'Only for this run',
      assetKey: 'folder',
      customImageId: null,
    });
    await addAdhocStep(aId, {
      title: 'Back up project files',
      notes: 'Instance-only extra step',
      assetKey: 'denim-tools',
      customImageId: null,
    });
    await renameTask(aId, 'Video A — final cut', 'Using the 2026 footage');
    const a2 = (await getTaskWithSteps(aId))!;
    const b2 = (await getTaskWithSteps(bId))!;
    const templateAfter = (await getTemplateWithSteps(template.id))!;
    expect(a2.title).toBe('Video A — final cut');
    expect(a2.instanceNote).toBe('Using the 2026 footage');
    expect(a2.steps[1].title).toBe('Import footage (my folders)');
    expect(a2.steps[1].notes).toBe('Only for this run');
    expect(a2.steps).toHaveLength(13);
    expect(a2.steps[12].sourceStepId).toBeNull();
    expect(b2.title).toBe('Video B');
    expect(b2.steps).toHaveLength(12);
    expect(b2.steps[1].title).toBe('Import and organize footage');
    expect(templateAfter.steps[1].title).toBe('Import and organize footage');
    expect(templateAfter.steps).toHaveLength(12);

    // Template-sourced steps cannot be removed from an instance; ad-hoc steps can.
    await expect(deleteAdhocStep(stepId)).rejects.toThrow(/template steps cannot be removed/i);
    await deleteAdhocStep(a2.steps[12].id);
    expect((await getTaskWithSteps(aId))!.steps).toHaveLength(12);
  });

  it('allows out-of-sequence checks but only completes when every step is checked', async () => {
    const template = await seededTemplate('Sew Jacket Lining');
    const taskId = await startTaskFromTemplate(template.id, 'Lining run');
    const task = (await getTaskWithSteps(taskId))!;
    await toggleInstanceStep(task.steps[4].id, true);
    const partial = (await getTaskWithSteps(taskId))!;
    expect(partial.steps[4].checked).toBe(true);
    expect(partial.steps[0].checked).toBe(false);
    await expect(markTaskComplete(taskId)).rejects.toThrow(/every step/i);

    await checkAllSteps(taskId);
    await markTaskComplete(taskId);
    const completed = (await getTaskWithSteps(taskId))!;
    expect(completed.status).toBe('completed');
    expect(completed.completedAt).toBeTruthy();
    expect(await listActiveTasks()).toHaveLength(0);
    expect((await listHistoryTasks()).map((taskRow) => taskRow.id)).toContain(taskId);
  });

  it('repeats a completed task as a fresh unchecked instance without resetting history', async () => {
    const template = await seededTemplate('Edit YouTube Video');
    const taskId = await startTaskFromTemplate(template.id, 'Episode 12');
    await checkAllSteps(taskId);
    await markTaskComplete(taskId);
    const old = (await getTaskWithSteps(taskId))!;
    expect(old.status).toBe('completed');

    const newId = await repeatTask(taskId, { completeOriginal: false });
    const fresh = (await getTaskWithSteps(newId))!;
    const oldAfter = (await getTaskWithSteps(taskId))!;
    expect(newId).not.toBe(taskId);
    expect(fresh.status).toBe('active');
    expect(fresh.title).toBe('Episode 12');
    expect(fresh.steps).toHaveLength(12);
    expect(fresh.steps.every((step) => !step.checked)).toBe(true);
    expect(fresh.steps.map((step) => step.id)).not.toEqual(old.steps.map((step) => step.id));
    expect(oldAfter.status).toBe('completed');
    expect(oldAfter.steps.every((step) => step.checked)).toBe(true);
    expect(await listHistoryTasks()).toHaveLength(1);
    expect(await listActiveTasks()).toHaveLength(1);
  });

  it('finalizes an all-checked active task before repeating it', async () => {
    const template = await seededTemplate('Sew Jacket Lining');
    const taskId = await startTaskFromTemplate(template.id, 'Jacket lining');
    await checkAllSteps(taskId);
    const newId = await repeatTask(taskId, { completeOriginal: true });
    expect((await getTaskWithSteps(taskId))?.status).toBe('completed');
    expect((await getTaskWithSteps(taskId))?.completedAt).toBeTruthy();
    const fresh = (await getTaskWithSteps(newId))!;
    expect(fresh.status).toBe('active');
    expect(fresh.steps.every((step) => !step.checked)).toBe(true);
  });

  it('can pause, resume, archive and soft-delete a task', async () => {
    const template = await seededTemplate('Edit YouTube Video');
    const taskId = await startTaskFromTemplate(template.id, 'Archive test');
    await setTaskPaused(taskId, true);
    expect((await getTaskWithSteps(taskId))?.status).toBe('paused');
    await setTaskPaused(taskId, false);
    expect((await getTaskWithSteps(taskId))?.status).toBe('active');
    await archiveTask(taskId);
    expect((await getTaskWithSteps(taskId))?.status).toBe('archived');
    expect((await listActiveTasks()).map((task) => task.id)).not.toContain(taskId);
    expect((await listHistoryTasks()).map((task) => task.id)).toContain(taskId);
    const archived = (await getTaskWithSteps(taskId))!;
    await deleteTask(taskId);
    expect(await getTaskWithSteps(taskId)).toBeNull();
    const deleted = await getTaskWithSteps(taskId, true);
    expect(deleted?.deletedAt).toBeTruthy();
    const outbox = await listOutboxEntries();
    expect(outbox.some((entry) => entry.entityType === 'instance' && entry.entityId === taskId)).toBe(true);
    for (const step of archived.steps) {
      expect(outbox.some((entry) => entry.entityType === 'instance_step' && entry.entityId === step.id)).toBe(true);
    }
  });

  it('rejects step checks on completed or archived tasks', async () => {
    const template = await seededTemplate('Edit YouTube Video');
    const taskId = await startTaskFromTemplate(template.id, 'Frozen task');
    await checkAllSteps(taskId);
    await markTaskComplete(taskId);
    const task = (await getTaskWithSteps(taskId))!;
    await expect(toggleInstanceStep(task.steps[0].id, false)).rejects.toThrow(/no longer active/i);
    await expect(
      updateInstanceStep(task.steps[0].id, {
        title: 'Changed',
        notes: '',
        assetKey: null,
        customImageId: null,
      }),
    ).rejects.toThrow(/only active tasks/i);
  });

  it('supports dynamic nested subtasks with a five-level cap and cascade removal', async () => {
    const template = await seededTemplate('Edit YouTube Video');
    const taskId = await startTaskFromTemplate(template.id, 'Nested checklist');
    const root = (await getTaskWithSteps(taskId))!.steps[0];
    const chain = [root.id];
    for (let level = 1; level <= 5; level += 1) {
      const childId = await addAdhocStep(
        taskId,
        {
          title: `Subtask level ${level}`,
          notes: '',
          assetKey: null,
          customImageId: null,
        },
        chain[chain.length - 1],
      );
      chain.push(childId);
    }
    const nested = (await getTaskWithSteps(taskId))!;
    expect(nested.steps.find((step) => step.id === chain[1])?.parentInstanceStepId).toBe(root.id);
    expect(nested.steps.find((step) => step.id === chain[5])?.parentInstanceStepId).toBe(chain[4]);

    await expect(
      addAdhocStep(
        taskId,
        { title: 'Too deep', notes: '', assetKey: null, customImageId: null },
        chain[5],
      ),
    ).rejects.toThrow(/5 levels deep/i);

    await deleteAdhocStep(chain[1]);
    const after = (await getTaskWithSteps(taskId, true))!;
    expect(after.steps.some((step) => step.id === root.id && step.deletedAt === null)).toBe(true);
    for (const id of chain.slice(1)) {
      expect(after.steps.find((step) => step.id === id)?.deletedAt).toBeTruthy();
      expect(
        (await listOutboxEntries()).some(
          (entry) => entry.entityType === 'instance_step' && entry.entityId === id,
        ),
      ).toBe(true);
    }
    expect((await getTaskWithSteps(taskId))!.steps.some((step) => step.id === chain[1])).toBe(false);
  });

  it('edits a task image without changing its template or sibling task', async () => {
    const template = await seededTemplate('Edit YouTube Video');
    const taskA = await startTaskFromTemplate(template.id, 'Image task A');
    const taskB = await startTaskFromTemplate(template.id, 'Image task B');
    await updateTaskCover(taskA, { coverAsset: 'folder', customImageId: null });
    expect((await getTaskWithSteps(taskA))?.coverAsset).toBe('folder');
    expect((await getTaskWithSteps(taskB))?.coverAsset).toBe(template.coverAsset);
    expect((await getTemplateWithSteps(template.id))?.coverAsset).toBe(template.coverAsset);
    await updateTaskCover(taskA, { coverAsset: null, customImageId: null });
    expect((await getTaskWithSteps(taskA))?.coverAsset).toBeNull();
    expect((await getTaskWithSteps(taskA))?.customImageId).toBeNull();
  });

  it('clears only completed and archived history while keeping active tasks', async () => {
    const template = await seededTemplate('Edit YouTube Video');
    const activeId = await startTaskFromTemplate(template.id, 'Still active');
    const pausedId = await startTaskFromTemplate(template.id, 'Paused task');
    await setTaskPaused(pausedId, true);
    const completedId = await startTaskFromTemplate(template.id, 'Completed task');
    await checkAllSteps(completedId);
    await markTaskComplete(completedId);
    const archivedId = await startTaskFromTemplate(template.id, 'Archived task');
    await archiveTask(archivedId);
    const completedSteps = (await getTaskWithSteps(completedId))!.steps.length;
    const archivedSteps = (await getTaskWithSteps(archivedId))!.steps.length;

    const result = await clearHistory();
    expect(result).toEqual({ tasks: 2, steps: completedSteps + archivedSteps });
    expect(await getTaskWithSteps(completedId)).toBeNull();
    expect(await getTaskWithSteps(archivedId)).toBeNull();
    expect((await getTaskWithSteps(activeId))?.status).toBe('active');
    expect((await getTaskWithSteps(pausedId))?.status).toBe('paused');
    expect(await listTemplatesWithSteps()).toHaveLength(2);
    expect(await listCategories()).toHaveLength(4);
    expect(await listOutboxEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ entityType: 'instance', entityId: completedId }),
        expect.objectContaining({ entityType: 'instance', entityId: archivedId }),
      ]),
    );
    expect(await clearHistory()).toEqual({ tasks: 0, steps: 0 });
  });

  it('deletes all task progress while keeping templates and categories', async () => {
    const template = await seededTemplate('Edit YouTube Video');
    const activeId = await startTaskFromTemplate(template.id, 'Active one');
    const pausedId = await startTaskFromTemplate(template.id, 'Paused one');
    await setTaskPaused(pausedId, true);
    const completedId = await startTaskFromTemplate(template.id, 'Completed one');
    await checkAllSteps(completedId);
    await markTaskComplete(completedId);
    const archivedId = await startTaskFromTemplate(template.id, 'Archived one');
    await archiveTask(archivedId);
    const totalSteps = (await listOutboxEntries()).filter(
      (entry) => entry.entityType === 'instance_step',
    ).length;

    const result = await deleteAllTaskProgress();
    expect(result.tasks).toBe(4);
    expect(result.steps).toBe(totalSteps);
    expect(await listActiveTasks()).toHaveLength(0);
    expect(await listHistoryTasks()).toHaveLength(0);
    expect(await getTaskWithSteps(activeId)).toBeNull();
    expect(await listTemplatesWithSteps()).toHaveLength(2);
    expect(await listCategories()).toHaveLength(4);
    expect(await listOutboxEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ entityType: 'instance', entityId: activeId }),
        expect.objectContaining({ entityType: 'instance', entityId: archivedId }),
      ]),
    );
    expect(await deleteAllTaskProgress()).toEqual({ tasks: 0, steps: 0 });
  });
});

describe('attachments and snapshots', () => {
  it('deduplicates an attachment by content hash and can revive a deleted record', async () => {
    const first = await saveAttachment({
      id: 'att-one-0001',
      contentHash: 'b'.repeat(64),
      mimeType: 'image/jpeg',
      localPath: 'file:///attachments/b.jpg',
      dataBase64: '/9j/BBBB',
      size: 6,
    });
    const second = await saveAttachment({
      id: 'att-two-0002',
      contentHash: 'b'.repeat(64),
      mimeType: 'image/jpeg',
      localPath: 'file:///attachments/b-new.jpg',
      dataBase64: '/9j/BBBB',
      size: 6,
    });
    expect(second.id).toBe(first.id);
    expect(second.localPath).toBe('file:///attachments/b-new.jpg');
    expect(await listAttachments()).toHaveLength(1);
    const db = await getDatabase();
    await db.runAsync('UPDATE attachments SET deleted_at = ?, revision = revision + 1 WHERE id = ?', new Date().toISOString(), first.id);
    const revived = await saveAttachment({
      id: 'att-three-0003',
      contentHash: 'b'.repeat(64),
      mimeType: 'image/jpeg',
      localPath: 'file:///attachments/b.jpg',
      dataBase64: '/9j/BBBB',
      size: 6,
    });
    expect(revived.id).toBe(first.id);
    expect(revived.deletedAt).toBeNull();
    expect((await getAttachment(first.id))?.deletedAt).toBeNull();
  });

  it('instance snapshot contains image references rather than local file paths', async () => {
    const attachment = await saveAttachment({
      id: 'att-snap-0001',
      contentHash: 'c'.repeat(64),
      mimeType: 'image/png',
      localPath: 'file:///documents/attachments/c.png',
      dataBase64: 'iVBORw0KGgo=',
      size: 8,
    });
    const category = (await listCategories())[0];
    const templateId = await createTemplate({
      title: 'Photo step template',
      categoryId: category.id,
      coverAsset: null,
      customImageId: attachment.id,
      description: '',
      steps: [{ title: 'Photo step', notes: '', assetKey: null, customImageId: attachment.id }],
    });
    const taskId = await startTaskFromTemplate(templateId, 'Photo task');
    const task = (await getTaskWithSteps(taskId))!;
    expect(task.customImageId).toBe(attachment.id);
    expect(task.steps[0].customImageId).toBe(attachment.id);
    expect(task.snapshot.customImageId).toBe(attachment.id);
    expect(JSON.stringify(task.snapshot)).not.toContain('file:///documents');
  });
});

describe('startup helper', () => {
  it('seeded starter records keep deterministic IDs for pristine-starter merge', async () => {
    const edit = await seededTemplate('Edit YouTube Video');
    expect(edit.id).toBe(STARTER_TEMPLATES[0].id);
    expect(edit.steps[0].id).toBe(STARTER_TEMPLATES[0].steps[0].id);
    expect(edit.steps[0].revision).toBe(1);
    expect(edit.steps[0].dirty).toBe(true);
    expect((await getCategory(STARTER_CATEGORIES[0].id))?.label).toBe('Editing');
  });
});
