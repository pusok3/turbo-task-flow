/** @jest-environment node */
import { buildChecklistTree } from '@/domain/checklistTree';
import type { InstanceStep } from '@/domain/models';

const stamp = '2026-01-02T03:04:05.000Z';

function step(id: string, sortOrder: number, parentInstanceStepId: string | null = null): InstanceStep {
  return {
    id,
    instanceId: 'tsk-00000001',
    sourceStepId: null,
    parentInstanceStepId,
    sortOrder,
    title: id,
    notes: '',
    assetKey: null,
    customImageId: null,
    checked: false,
    checkedAt: null,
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

describe('checklist tree', () => {
  it('renders parents before children while completing children before parents', () => {
    const tree = buildChecklistTree([
      step('root-b', 2),
      step('child-b', 2, 'root-a'),
      step('grandchild', 1, 'child-a'),
      step('root-a', 1),
      step('child-a', 1, 'root-a'),
    ]);
    expect(tree.rows.map((row) => [row.step.id, row.depth])).toEqual([
      ['root-a', 0],
      ['child-a', 1],
      ['grandchild', 2],
      ['child-b', 1],
      ['root-b', 0],
    ]);
    expect(tree.rows.find((row) => row.step.id === 'root-a')?.childCount).toBe(2);
    expect(tree.completionOrder).toEqual([
      'grandchild',
      'child-a',
      'child-b',
      'root-a',
      'root-b',
    ]);
  });

  it('keeps missing-parent and cyclic records visible as roots', () => {
    const tree = buildChecklistTree([
      step('orphan', 1, 'missing-parent'),
      step('cycle-a', 2, 'cycle-b'),
      step('cycle-b', 3, 'cycle-a'),
    ]);
    expect(tree.rows.map((row) => row.step.id)).toEqual(['orphan', 'cycle-a', 'cycle-b']);
    expect(tree.rows.every((row) => row.depth >= 0)).toBe(true);
    expect(tree.completionOrder).toHaveLength(3);
  });
});
