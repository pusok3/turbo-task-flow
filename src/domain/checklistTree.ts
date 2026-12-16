import type { InstanceStep, TemplateStep } from '@/domain/models';

/**
 * Maximum number of nested subtask layers below a root checklist item.
 * A root step is depth 0; its direct subtasks are depth 1. Depth 5 is the
 * deepest allowed subtask layer. The data model is recursive, so the UI and
 * sync code do not hard-code only two levels.
 */
export const MAX_SUBTASK_LAYERS = 5;

export type NestedTreeRow<T> = {
  step: T;
  depth: number;
  childCount: number;
  hasChildren: boolean;
};

export type NestedTree<T> = {
  /** Pre-order rows for rendering (parent followed by its subtasks). */
  rows: NestedTreeRow<T>[];
  /**
   * Post-order IDs for completion guidance: subtasks first, then their parent.
   * For a flat checklist this is the same as the display order.
   */
  completionOrder: string[];
};

export type ChecklistRow = NestedTreeRow<InstanceStep>;
export type ChecklistTree = NestedTree<InstanceStep>;
export type TemplateStepRow = NestedTreeRow<TemplateStep>;
export type TemplateStepTree = NestedTree<TemplateStep>;

type TreeItem = {
  id: string;
  sortOrder: number;
};

function byChecklistOrder<T extends TreeItem>(left: T, right: T): number {
  return left.sortOrder - right.sortOrder || left.id.localeCompare(right.id);
}

/**
 * Builds a resilient tree view from items with parent IDs. Missing parents and
 * cycles in a damaged/remote record are treated as roots so no step can
 * disappear from the UI.
 */
export function buildNestedTree<T extends TreeItem>(
  items: readonly T[],
  getParentId: (item: T) => string | null,
): NestedTree<T> {
  const ordered = [...items].sort(byChecklistOrder);
  const byId = new Map(ordered.map((item) => [item.id, item]));
  const children = new Map<string | null, T[]>();
  const roots: T[] = [];

  for (const item of ordered) {
    const requestedParent = getParentId(item);
    const parentId =
      requestedParent && requestedParent !== item.id && byId.has(requestedParent)
        ? requestedParent
        : null;
    if (parentId === null) {
      roots.push(item);
    } else {
      const list = children.get(parentId) ?? [];
      list.push(item);
      children.set(parentId, list);
    }
  }

  const rows: NestedTreeRow<T>[] = [];
  const completionOrder: string[] = [];
  const visited = new Set<string>();

  const visit = (item: T, depth: number): void => {
    if (visited.has(item.id)) return;
    visited.add(item.id);
    const directChildren = children.get(item.id) ?? [];
    rows.push({
      step: item,
      depth,
      childCount: directChildren.length,
      hasChildren: directChildren.length > 0,
    });
    for (const child of directChildren) visit(child, depth + 1);
    completionOrder.push(item.id);
  };

  for (const root of roots.sort(byChecklistOrder)) visit(root, 0);
  // A remote/older dataset could contain a parent cycle. Show those steps too.
  for (const item of ordered) visit(item, 0);

  return { rows, completionOrder };
}

export function buildChecklistTree(steps: readonly InstanceStep[]): ChecklistTree {
  return buildNestedTree(steps, (step) => step.parentInstanceStepId);
}

export function buildTemplateStepTree(steps: readonly TemplateStep[]): TemplateStepTree {
  return buildNestedTree(steps, (step) => step.parentStepId);
}
