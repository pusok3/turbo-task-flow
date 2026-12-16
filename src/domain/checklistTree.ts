import type { InstanceStep } from '@/domain/models';

/**
 * Maximum number of nested subtask layers below a root checklist item.
 * A root step is depth 0; its direct subtasks are depth 1. Depth 5 is the
 * deepest allowed subtask layer. The data model is recursive, so the UI and
 * sync code do not hard-code only two levels.
 */
export const MAX_SUBTASK_LAYERS = 5;

export type ChecklistRow = {
  step: InstanceStep;
  depth: number;
  childCount: number;
  hasChildren: boolean;
};

export type ChecklistTree = {
  /** Pre-order rows for rendering (parent followed by its subtasks). */
  rows: ChecklistRow[];
  /**
   * Post-order IDs for completion guidance: subtasks first, then their parent.
   * For a flat checklist this is the same as the display order.
   */
  completionOrder: string[];
};

function byChecklistOrder(left: InstanceStep, right: InstanceStep): number {
  return left.sortOrder - right.sortOrder || left.id.localeCompare(right.id);
}

/**
 * Builds a resilient tree view from instance steps. Missing parents and cycles
 * in a damaged/remote record are treated as roots so no step can disappear
 * from the UI.
 */
export function buildChecklistTree(steps: readonly InstanceStep[]): ChecklistTree {
  const ordered = [...steps].sort(byChecklistOrder);
  const byId = new Map(ordered.map((step) => [step.id, step]));
  const children = new Map<string | null, InstanceStep[]>();
  const roots: InstanceStep[] = [];

  for (const step of ordered) {
    const parentId =
      step.parentInstanceStepId &&
      step.parentInstanceStepId !== step.id &&
      byId.has(step.parentInstanceStepId)
        ? step.parentInstanceStepId
        : null;
    if (parentId === null) {
      roots.push(step);
    } else {
      const list = children.get(parentId) ?? [];
      list.push(step);
      children.set(parentId, list);
    }
  }

  const rows: ChecklistRow[] = [];
  const completionOrder: string[] = [];
  const visited = new Set<string>();

  const visit = (step: InstanceStep, depth: number): void => {
    if (visited.has(step.id)) return;
    visited.add(step.id);
    const directChildren = children.get(step.id) ?? [];
    rows.push({
      step,
      depth,
      childCount: directChildren.length,
      hasChildren: directChildren.length > 0,
    });
    for (const child of directChildren) visit(child, depth + 1);
    completionOrder.push(step.id);
  };

  for (const root of roots.sort(byChecklistOrder)) visit(root, 0);
  // A remote/older dataset could contain a parent cycle. Show those steps too.
  for (const step of ordered) visit(step, 0);

  return { rows, completionOrder };
}
