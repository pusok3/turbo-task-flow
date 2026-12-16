/** @jest-environment node */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { closeDatabaseForTests, getDatabase, setDatabaseDriverForTests } from '@/db/client';
import { getPendingCounts, getTaskWithSteps, listTemplatesWithSteps } from '@/db/queries';
import { NodeSqliteDriver } from '@/db/__tests__/nodeDriver';
import {
  ensureSeedData,
  startTaskFromTemplate,
  toggleInstanceStep,
} from '@/db/workflows';

function tempDatabasePath(): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'turbo-task-flow-test-'));
  return path.join(directory, 'workflow.db');
}

afterEach(async () => {
  await closeDatabaseForTests();
});

describe('process-death persistence', () => {
  it('keeps templates, partially checked progress and the outbox after reopening the database', async () => {
    const file = tempDatabasePath();
    try {
      setDatabaseDriverForTests(new NodeSqliteDriver(file));
      await getDatabase();
      await ensureSeedData();
      const templates = await listTemplatesWithSteps();
      const template = templates.find((entry) => entry.title === 'Edit YouTube Video')!;
      const taskId = await startTaskFromTemplate(template.id, 'Survives restart');
      const task = (await getTaskWithSteps(taskId))!;
      await toggleInstanceStep(task.steps[0].id, true);
      await toggleInstanceStep(task.steps[2].id, true);
      await toggleInstanceStep(task.steps[2].id, false);
      await toggleInstanceStep(task.steps[2].id, true);
      const pendingBefore = await getPendingCounts();
      await closeDatabaseForTests();

      setDatabaseDriverForTests(new NodeSqliteDriver(file));
      await getDatabase();
      // The seed flag survives, so starters are not duplicated.
      await ensureSeedData();
      expect(await listTemplatesWithSteps()).toHaveLength(2);
      const restored = (await getTaskWithSteps(taskId))!;
      expect(restored.title).toBe('Survives restart');
      expect(restored.status).toBe('active');
      expect(restored.steps[0].checked).toBe(true);
      expect(restored.steps[1].checked).toBe(false);
      expect(restored.steps[2].checked).toBe(true);
      expect(restored.steps[2].checkedAt).toBeTruthy();
      const pendingAfter = await getPendingCounts();
      expect(pendingAfter.outbox).toBeGreaterThanOrEqual(pendingBefore.outbox);
      expect(pendingAfter.dirty).toBeGreaterThanOrEqual(pendingBefore.dirty);
    } finally {
      await closeDatabaseForTests();
      fs.rmSync(path.dirname(file), { recursive: true, force: true });
    }
  });
});
