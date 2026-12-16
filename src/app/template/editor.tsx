import {
  useLocalSearchParams,
  usePreventRemove,
  useRouter,
} from 'expo-router';
import {
  ArrowRight,
  FileText,
  GripVertical,
  ImagePlus,
  MoreVertical,
  Plus,
} from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  KeyboardAvoidingView,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Artwork } from '@/components/Artwork';
import { ArtworkPickerContent } from '@/components/ArtworkPickerContent';
import { useDialog } from '@/components/DialogProvider';
import { StepEditorSheet } from '@/components/StepEditorSheet';
import { useToast } from '@/components/ToastProvider';
import {
  AppTextInput,
  BottomSheet,
  Button,
  Chip,
  FieldLabel,
  HelperText,
  InlineNotice,
  LoadingBlock,
  Screen,
  ScreenHeader,
  TagLabel,
  TapeAccent,
} from '@/components/ui';
import { getAttachmentUriMap, listCategories, getTemplateWithSteps } from '@/db/queries';
import { MAX_SUBTASK_LAYERS, buildNestedTree } from '@/domain/checklistTree';
import type { Attachment, Category, StepDraft, TemplateDraft } from '@/domain/models';
import { STARTER_TEMPLATES } from '@/domain/starters';
import { newId } from '@/lib/id';
import {
  actionCreateCategory,
  actionCreateTemplate,
  actionUpdateTemplate,
} from '@/state/dataActions';
import { useTheme } from '@/theme/ThemeProvider';

type EditorStep = {
  id: string;
  parentStepId: string | null;
  sortOrder: number;
  title: string;
  notes: string;
  assetKey: string | null;
  customImageId: string | null;
};

type EditorDraft = {
  title: string;
  categoryId: string;
  coverAsset: string | null;
  customImageId: string | null;
  description: string;
  steps: EditorStep[];
};

type CategoryOption = { id: string; label: string };

const EMPTY_DRAFT: EditorDraft = {
  title: '',
  categoryId: '',
  coverAsset: null,
  customImageId: null,
  description: '',
  steps: [],
};

function serializeDraft(draft: EditorDraft): string {
  const orderedSteps = buildNestedTree(draft.steps, (step) => step.parentStepId).rows.map(
    (row) => row.step,
  );
  return JSON.stringify({
    title: draft.title,
    categoryId: draft.categoryId,
    coverAsset: draft.coverAsset,
    customImageId: draft.customImageId,
    description: draft.description,
    steps: orderedSteps.map((step) => ({
      id: step.id,
      parentStepId: step.parentStepId,
      title: step.title,
      notes: step.notes,
      assetKey: step.assetKey,
      customImageId: step.customImageId,
    })),
  });
}

function toEditorDraft(template: {
  title: string;
  categoryId: string;
  coverAsset: string | null;
  customImageId: string | null;
  description: string;
  steps: {
    id: string;
    parentStepId: string | null;
    sortOrder: number;
    title: string;
    notes: string;
    assetKey: string | null;
    customImageId: string | null;
  }[];
}): EditorDraft {
  return {
    title: template.title,
    categoryId: template.categoryId,
    coverAsset: template.coverAsset,
    customImageId: template.customImageId,
    description: template.description,
    steps: template.steps.map((step) => ({
      id: step.id,
      parentStepId: step.parentStepId,
      sortOrder: step.sortOrder,
      title: step.title,
      notes: step.notes,
      assetKey: step.assetKey,
      customImageId: step.customImageId,
    })),
  };
}

const ROW_HEIGHT = 72;
const ROW_GAP = 8;
const SUBTASK_INDENT = 18;

type EditorTreeIndex = {
  childrenByParent: Map<string | null, EditorStep[]>;
  parentById: Map<string, string | null>;
  rowCounts: Map<string, number>;
  depthById: Map<string, number>;
};

function compareEditorSteps(left: EditorStep, right: EditorStep): number {
  return left.sortOrder - right.sortOrder || left.id.localeCompare(right.id);
}

function buildEditorTreeIndex(steps: EditorStep[]): EditorTreeIndex {
  const tree = buildNestedTree(steps, (step) => step.parentStepId);
  const depthById = new Map(tree.rows.map((row) => [row.step.id, row.depth]));
  const childrenByParent = new Map<string | null, EditorStep[]>();
  const parentById = new Map<string, string | null>();
  for (const step of steps) {
    const requestedParent = step.parentStepId;
    const parentDepth = requestedParent ? depthById.get(requestedParent) : undefined;
    const ownDepth = depthById.get(step.id) ?? 0;
    const parentId =
      requestedParent && parentDepth !== undefined && parentDepth < ownDepth
        ? requestedParent
        : null;
    parentById.set(step.id, parentId);
    const list = childrenByParent.get(parentId) ?? [];
    list.push(step);
    childrenByParent.set(parentId, list);
  }
  for (const list of childrenByParent.values()) list.sort(compareEditorSteps);

  const rowCounts = new Map<string, number>();
  const countRows = (step: EditorStep, guard: Set<string>): number => {
    const cached = rowCounts.get(step.id);
    if (cached !== undefined) return cached;
    if (guard.has(step.id)) return 1;
    guard.add(step.id);
    let count = 1;
    for (const child of childrenByParent.get(step.id) ?? []) {
      count += countRows(child, guard);
    }
    guard.delete(step.id);
    rowCounts.set(step.id, count);
    return count;
  };
  for (const step of steps) countRows(step, new Set());
  return { childrenByParent, parentById, rowCounts, depthById };
}

function collectSubtreeIds(index: EditorTreeIndex, rootId: string): Set<string> {
  const ids = new Set<string>([rootId]);
  const queue = [rootId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const child of index.childrenByParent.get(current) ?? []) {
      if (!ids.has(child.id)) {
        ids.add(child.id);
        queue.push(child.id);
      }
    }
  }
  return ids;
}

type EditorTreeContext = {
  childrenByParent: Map<string | null, EditorStep[]>;
  rowCounts: Map<string, number>;
  imageUris: Record<string, string>;
  rowHeight: number;
  rowPitch: number;
  onEdit: (stepId: string) => void;
  onMenu: (stepId: string) => void;
  onReorderSiblings: (
    parentId: string | null,
    draggedId: string,
    targetIndex: number,
  ) => void;
};

function EditorStepRow({
  step,
  depth,
  childCount,
  rowHeight,
  customUri,
  dragging,
  dragHandlers,
  onEdit,
  onMenu,
  onMoveUp,
  onMoveDown,
  canMoveUp,
  canMoveDown,
}: {
  step: EditorStep;
  depth: number;
  childCount: number;
  rowHeight: number;
  customUri: string | null;
  dragging: boolean;
  dragHandlers: Record<string, unknown>;
  onEdit: () => void;
  onMenu: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  canMoveUp: boolean;
  canMoveDown: boolean;
}) {
  const { colors, typography } = useTheme();

  return (
    <View
      style={{
        height: rowHeight,
        marginBottom: ROW_GAP,
      }}>
      <View
        style={[
          styles.stepRow,
          {
            backgroundColor: colors.surface,
            borderColor: dragging ? colors.accent : colors.border,
            borderRadius: 14,
            opacity: dragging ? 0.9 : 1,
          },
        ]}>
        <View
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={`Reorder ${depth > 0 ? 'subtask' : 'step'} ${step.title}. Drag, or move with accessibility actions.`}
          accessibilityActions={[
            { name: 'decrement', label: 'Move up among siblings' },
            { name: 'increment', label: 'Move down among siblings' },
          ]}
          onAccessibilityAction={(event) => {
            const action = event.nativeEvent.actionName;
            if (action === 'decrement' && canMoveUp) onMoveUp();
            if (action === 'increment' && canMoveDown) onMoveDown();
          }}
          {...dragHandlers}
          style={styles.handle}>
          <GripVertical size={21} color={colors.textSubtle} strokeWidth={1.9} />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Edit step ${step.title}`}
          onPress={onEdit}
          style={({ pressed }) => [
            styles.stepMain,
            { opacity: pressed ? 0.7 : 1 },
          ]}>
          <Artwork
            assetKey={step.assetKey}
            customUri={customUri}
            size={44}
            rounded={10}
            background="muted"
          />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text
              style={[typography.smallStrong, { color: colors.text }]}
              numberOfLines={2}>
              {step.title}
            </Text>
            {step.notes || childCount > 0 ? (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                  marginTop: 2,
                  flexWrap: 'wrap',
                }}>
                {step.notes ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                    <FileText size={12} color={colors.textSubtle} />
                    <Text style={[typography.tiny, { color: colors.textSubtle }]}>
                      Instructions
                    </Text>
                  </View>
                ) : null}
                {childCount > 0 ? (
                  <Text style={[typography.tiny, { color: colors.textSubtle }]}>
                    {childCount} {childCount === 1 ? 'subtask' : 'subtasks'}
                  </Text>
                ) : null}
              </View>
            ) : null}
          </View>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Actions for step ${step.title}`}
          onPress={onMenu}
          hitSlop={4}
          style={({ pressed }) => [styles.stepMenu, { opacity: pressed ? 0.55 : 1 }]}>
          <MoreVertical size={19} color={colors.textMuted} />
        </Pressable>
      </View>
    </View>
  );
}

type DragSession = {
  stepId: string;
  startIndex: number;
  targetIndex: number;
  centers: number[];
  heights: number[];
};

function dragTargetFor(session: DragSession, dy: number): number {
  const draggedCenter = session.centers[session.startIndex] + dy;
  let target = 0;
  for (let index = 0; index < session.centers.length; index += 1) {
    if (index !== session.startIndex && session.centers[index] < draggedCenter) {
      target += 1;
    }
  }
  return Math.max(0, Math.min(session.heights.length - 1, target));
}

function EditorStepBlock({
  step,
  depth,
  groupParentId,
  index,
  siblingCount,
  shiftY,
  isDragging,
  customUri,
  childrenByParent,
  rowCounts,
  imageUris,
  rowHeight,
  rowPitch,
  onEdit,
  onMenu,
  onReorderSiblings,
  onDragStart,
  onDragMove,
  onDragEnd,
  onDragCancel,
}: EditorTreeContext & {
  step: EditorStep;
  depth: number;
  groupParentId: string | null;
  index: number;
  siblingCount: number;
  shiftY: number;
  isDragging: boolean;
  customUri: string | null;
  onDragStart: (stepId: string) => void;
  onDragMove: (stepId: string, dy: number) => void;
  onDragEnd: (stepId: string, dy: number) => void;
  onDragCancel: (stepId: string) => void;
}) {
  const [dragValue] = useState(() => new Animated.Value(0));
  const children = childrenByParent.get(step.id) ?? [];
  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          dragValue.setValue(0);
          onDragStart(step.id);
        },
        onPanResponderMove: (_event, gesture) => {
          dragValue.setValue(gesture.dy);
          onDragMove(step.id, gesture.dy);
        },
        onPanResponderRelease: (_event, gesture) => {
          onDragEnd(step.id, gesture.dy);
          dragValue.setValue(0);
        },
        onPanResponderTerminate: () => {
          dragValue.setValue(0);
          onDragCancel(step.id);
        },
        onPanResponderTerminationRequest: () => false,
      }),
    [dragValue, onDragCancel, onDragEnd, onDragMove, onDragStart, step.id],
  );

  return (
    <View
      style={{
        transform: [{ translateY: shiftY }],
        zIndex: isDragging ? 20 : 0,
        elevation: isDragging ? 8 : 0,
      }}>
      <Animated.View style={{ transform: [{ translateY: dragValue }] }}>
        <EditorStepRow
          step={step}
          depth={depth}
          childCount={children.length}
          rowHeight={rowHeight}
          customUri={customUri}
          dragging={isDragging}
          dragHandlers={panResponder.panHandlers as Record<string, unknown>}
          onEdit={() => onEdit(step.id)}
          onMenu={() => onMenu(step.id)}
          onMoveUp={() => onReorderSiblings(groupParentId, step.id, index - 1)}
          onMoveDown={() => onReorderSiblings(groupParentId, step.id, index + 1)}
          canMoveUp={index > 0}
          canMoveDown={index < siblingCount - 1}
        />
        {children.length > 0 ? (
          <View style={{ marginLeft: SUBTASK_INDENT }}>
            <EditorStepGroup
              parentId={step.id}
              depth={depth + 1}
              childrenByParent={childrenByParent}
              rowCounts={rowCounts}
              imageUris={imageUris}
              rowHeight={rowHeight}
              rowPitch={rowPitch}
              onEdit={onEdit}
              onMenu={onMenu}
              onReorderSiblings={onReorderSiblings}
            />
          </View>
        ) : null}
      </Animated.View>
    </View>
  );
}

function EditorStepGroup({
  parentId,
  depth,
  childrenByParent,
  rowCounts,
  imageUris,
  rowHeight,
  rowPitch,
  onEdit,
  onMenu,
  onReorderSiblings,
}: EditorTreeContext & { parentId: string | null; depth: number }) {
  const siblings = useMemo(
    () => childrenByParent.get(parentId) ?? [],
    [childrenByParent, parentId],
  );
  const [dragging, setDragging] = useState<{ stepId: string; targetIndex: number } | null>(
    null,
  );
  const dragSession = useRef<DragSession | null>(null);

  const onDragStart = useCallback(
    (stepId: string) => {
      const heights = siblings.map(
        (step) => (rowCounts.get(step.id) ?? 1) * rowPitch,
      );
      const centers: number[] = [];
      let top = 0;
      for (const height of heights) {
        centers.push(top + height / 2);
        top += height;
      }
      const startIndex = siblings.findIndex((step) => step.id === stepId);
      if (startIndex < 0) return;
      dragSession.current = {
        stepId,
        startIndex,
        targetIndex: startIndex,
        centers,
        heights,
      };
      setDragging({ stepId, targetIndex: startIndex });
    },
    [rowCounts, rowPitch, siblings],
  );

  const onDragMove = useCallback((stepId: string, dy: number) => {
    const session = dragSession.current;
    if (!session || session.stepId !== stepId) return;
    const target = dragTargetFor(session, dy);
    if (target === session.targetIndex) return;
    session.targetIndex = target;
    setDragging({ stepId, targetIndex: target });
  }, []);

  const onDragEnd = useCallback(
    (stepId: string, dy: number) => {
      const session = dragSession.current;
      if (!session || session.stepId !== stepId) {
        setDragging(null);
        return;
      }
      const target = dragTargetFor(session, dy);
      dragSession.current = null;
      setDragging(null);
      onReorderSiblings(parentId, stepId, target);
    },
    [onReorderSiblings, parentId],
  );

  const onDragCancel = useCallback((stepId: string) => {
    if (dragSession.current?.stepId === stepId) dragSession.current = null;
    setDragging(null);
  }, []);

  if (siblings.length === 0) return null;
  const draggedIndex = dragging
    ? siblings.findIndex((step) => step.id === dragging.stepId)
    : -1;
  const draggedHeight =
    dragging && draggedIndex >= 0
      ? (rowCounts.get(dragging.stepId) ?? 1) * rowPitch
      : 0;

  return (
    <>
      {siblings.map((step, index) => {
        let shiftY = 0;
        if (dragging && draggedIndex >= 0 && step.id !== dragging.stepId) {
          if (
            dragging.targetIndex > draggedIndex &&
            index > draggedIndex &&
            index <= dragging.targetIndex
          ) {
            shiftY = -draggedHeight;
          } else if (
            dragging.targetIndex < draggedIndex &&
            index >= dragging.targetIndex &&
            index < draggedIndex
          ) {
            shiftY = draggedHeight;
          }
        }
        return (
          <EditorStepBlock
            key={step.id}
            step={step}
            depth={depth}
            groupParentId={parentId}
            index={index}
            siblingCount={siblings.length}
            shiftY={shiftY}
            isDragging={dragging?.stepId === step.id}
            customUri={step.customImageId ? (imageUris[step.customImageId] ?? null) : null}
            childrenByParent={childrenByParent}
            rowCounts={rowCounts}
            imageUris={imageUris}
            rowHeight={rowHeight}
            rowPitch={rowPitch}
            onEdit={onEdit}
            onMenu={onMenu}
            onReorderSiblings={onReorderSiblings}
            onDragStart={onDragStart}
            onDragMove={onDragMove}
            onDragEnd={onDragEnd}
            onDragCancel={onDragCancel}
          />
        );
      })}
    </>
  );
}

export default function TemplateEditorScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const id = Array.isArray(params.id) ? params.id[0] : (params.id ?? '');
  const isEditing = Boolean(id);
  const { colors, spacing, typography, radii } = useTheme();
  const { showToast } = useToast();
  const { showDialog } = useDialog();
  const insets = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const rowHeight = Math.round(ROW_HEIGHT * Math.min(1.5, Math.max(1, fontScale)));
  const rowPitch = rowHeight + ROW_GAP;

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState<EditorDraft>(EMPTY_DRAFT);
  const [initialSerialized, setInitialSerialized] = useState('');
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [imageUris, setImageUris] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [allowLeave, setAllowLeave] = useState(false);
  const [coverPickerVisible, setCoverPickerVisible] = useState(false);
  const [editTarget, setEditTarget] = useState<
    { mode: 'new'; parentStepId: string | null } | { mode: 'edit'; stepId: string } | null
  >(null);
  const [menuStepId, setMenuStepId] = useState<string | null>(null);
  const [categorySheetVisible, setCategorySheetVisible] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [categorySaving, setCategorySaving] = useState(false);
  const [categoryError, setCategoryError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const [categoryList, uris] = await Promise.all([
          listCategories(),
          getAttachmentUriMap(),
        ]);
        if (!active) return;
        setCategories(categoryList.map((category) => ({ id: category.id, label: category.label })));
        setImageUris(uris);
        if (id) {
          const template = await getTemplateWithSteps(id);
          if (!active) return;
          if (!template) throw new Error('Template not found.');
          const nextDraft = toEditorDraft(template);
          setDraft(nextDraft);
          setInitialSerialized(serializeDraft(nextDraft));
        } else {
          const nextDraft: EditorDraft = {
            title: '',
            categoryId: categoryList[0]?.id ?? '',
            coverAsset: null,
            customImageId: null,
            description: '',
            steps: [],
          };
          setDraft(nextDraft);
          setInitialSerialized(serializeDraft(nextDraft));
        }
      } catch (error) {
        if (active) {
          setLoadError(error instanceof Error ? error.message : 'The template could not be loaded.');
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [id]);

  const editorTree = useMemo(() => buildEditorTreeIndex(draft.steps), [draft.steps]);
  const serialized = serializeDraft(draft);
  const isDirty = !loading && serialized !== initialSerialized;

  const disablePrevention = usePreventRemove(isDirty && !allowLeave, ({ repeat }) => {
    showDialog({
      title: 'Discard changes?',
      message: 'This template has unsaved edits. Leave without saving?',
      confirmLabel: 'Discard',
      cancelLabel: 'Keep editing',
      destructive: true,
    })
      .then((discard) => {
        if (!discard) return;
        setAllowLeave(true);
        repeat();
      })
      .catch(() => undefined);
  });

  const reorderSiblings = useCallback(
    (parentId: string | null, draggedId: string, targetIndex: number) => {
      setDraft((current) => {
        const index = buildEditorTreeIndex(current.steps);
        const siblings = index.childrenByParent.get(parentId) ?? [];
        const currentIndex = siblings.findIndex((step) => step.id === draggedId);
        if (currentIndex < 0) return current;
        const target = Math.max(0, Math.min(siblings.length - 1, targetIndex));
        if (target === currentIndex) return current;
        const moved = siblings[currentIndex];
        const reordered = siblings.filter((step) => step.id !== draggedId);
        reordered.splice(target, 0, moved);
        const nextOrder = new Map(reordered.map((step, position) => [step.id, position]));
        return {
          ...current,
          steps: current.steps.map((step) =>
            nextOrder.has(step.id)
              ? { ...step, sortOrder: nextOrder.get(step.id)! }
              : step,
          ),
        };
      });
    },
    [],
  );

  const openNewStep = (parentStepId: string | null) => {
    setMenuStepId(null);
    setEditTarget({ mode: 'new', parentStepId });
  };

  const removeStepFromDraft = (stepId: string) => {
    setDraft((current) => {
      const index = buildEditorTreeIndex(current.steps);
      const removed = collectSubtreeIds(index, stepId);
      return { ...current, steps: current.steps.filter((step) => !removed.has(step.id)) };
    });
  };

  const refreshImageUris = () => {
    getAttachmentUriMap()
      .then(setImageUris)
      .catch(() => undefined);
  };

  const editingStep =
    editTarget?.mode === 'edit'
      ? (draft.steps.find((step) => step.id === editTarget.stepId) ?? null)
      : null;
  const menuStep = menuStepId
    ? (draft.steps.find((step) => step.id === menuStepId) ?? null)
    : null;
  const menuStepParentId = menuStep
    ? (editorTree.parentById.get(menuStep.id) ?? null)
    : null;
  const menuSiblings = menuStep
    ? (editorTree.childrenByParent.get(menuStepParentId) ?? [])
    : [];
  const menuStepIndex = menuStep ? menuSiblings.findIndex((step) => step.id === menuStep.id) : -1;
  const menuStepDepth = menuStep ? (editorTree.depthById.get(menuStep.id) ?? 0) : 0;
  const isStarter = Boolean(id && STARTER_TEMPLATES.some((starter) => starter.id === id));
  const coverUri = draft.customImageId ? (imageUris[draft.customImageId] ?? null) : null;
  const canSave =
    !saving &&
    draft.title.trim().length > 0 &&
    draft.steps.length > 0 &&
    draft.categoryId.length > 0;

  const handleLeaveToTemplates = () => {
    setAllowLeave(true);
    router.replace('/(tabs)/templates');
  };

  const handleSave = async () => {
    if (saving) return;
    const title = draft.title.replace(/\s+/g, ' ').trim();
    if (!title) {
      setSaveError('Add a template title first.');
      return;
    }
    if (!draft.categoryId) {
      setSaveError('Choose or create a category.');
      return;
    }
    if (draft.steps.length === 0) {
      setSaveError('Add at least one step.');
      return;
    }
    const orderedSteps = buildNestedTree(draft.steps, (step) => step.parentStepId).rows.map(
      (row) => row.step,
    );
    const payload: TemplateDraft = {
      title,
      categoryId: draft.categoryId,
      coverAsset: draft.customImageId ? null : draft.coverAsset,
      customImageId: draft.customImageId,
      description: draft.description.trim(),
      steps: orderedSteps.map<StepDraft>((step) => ({
        id: step.id,
        parentStepId: step.parentStepId,
        title: step.title.trim(),
        notes: step.notes.trim(),
        assetKey: step.customImageId ? null : step.assetKey,
        customImageId: step.customImageId,
      })),
    };
    setSaving(true);
    setSaveError(null);
    try {
      if (isEditing) {
        await actionUpdateTemplate(id, payload);
        setAllowLeave(true);
        disablePrevention();
        showToast('Template saved', 'success');
        router.back();
      } else {
        const newTemplateId = await actionCreateTemplate(payload);
        setAllowLeave(true);
        disablePrevention();
        showToast('Template created', 'success');
        router.replace(`/template/${newTemplateId}`);
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'The template could not be saved.';
      setSaveError(message);
      showToast(message, 'danger');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateCategory = async () => {
    const label = newCategoryName.replace(/\s+/g, ' ').trim();
    if (!label) {
      setCategoryError('Give the category a name.');
      return;
    }
    setCategorySaving(true);
    setCategoryError(null);
    try {
      const category: Category = await actionCreateCategory(label);
      setCategories((current) => [...current, { id: category.id, label: category.label }]);
      setDraft((current) => ({ ...current, categoryId: category.id }));
      setNewCategoryName('');
      setCategorySheetVisible(false);
      showToast(`Category “${category.label}” added`, 'success');
    } catch (error) {
      setCategoryError(error instanceof Error ? error.message : 'The category could not be added.');
    } finally {
      setCategorySaving(false);
    }
  };

  const headerTitle = isEditing ? 'Edit Template' : 'Create New Template';

  return (
    <Screen>
      <ScreenHeader
        title={headerTitle}
        onBack={() => router.back()}
        titleLines={2}
      />
      {loading ? (
        <LoadingBlock label="Preparing editor…" />
      ) : loadError ? (
        <View style={{ padding: spacing.lg, gap: spacing.md }}>
          <InlineNotice tone="danger">{loadError}</InlineNotice>
          <Button
            label={isEditing ? 'Back to templates' : 'Back'}
            variant="secondary"
            onPress={handleLeaveToTemplates}
          />
        </View>
      ) : (
        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: 28 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Choose template cover image"
              onPress={() => setCoverPickerVisible(true)}
              style={({ pressed }) => [
                { transform: [{ rotate: '-1deg' }], opacity: pressed ? 0.86 : 1 },
              ]}>
              <Artwork
                assetKey={draft.coverAsset}
                customUri={coverUri}
                width="100%"
                height={172}
                rounded={18}
                background="muted"
                genericIcon={ImagePlus}
              />
              <TapeAccent
                width={86}
                height={20}
                rotate="-6deg"
                style={{ position: 'absolute', top: -7, right: 24 }}
              />
              <View style={{ position: 'absolute', left: 12, bottom: -8 }}>
                <TagLabel
                  label={draft.coverAsset || draft.customImageId ? 'Change cover image' : 'Add cover image'}
                  rotate="-3deg"
                />
              </View>
            </Pressable>

            {isStarter ? (
              <InlineNotice tone="info" style={{ marginTop: spacing.xl }}>
                Example workflow. Rename it, reorder steps, add notes or make it completely yours.
              </InlineNotice>
            ) : null}

            <View style={{ marginTop: spacing.xl }}>
              <FieldLabel>Template title</FieldLabel>
              <AppTextInput
                value={draft.title}
                onChangeText={(value) => setDraft((current) => ({ ...current, title: value }))}
                placeholder="e.g. Sew Jacket Lining"
                accessibilityLabel="Template title"
                maxLength={120}
                testID="template-title"
              />
            </View>

            <View style={{ marginTop: spacing.lg }}>
              <FieldLabel>Category</FieldLabel>
              {categories.length > 0 ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
                  {categories.map((category) => (
                    <Chip
                      key={category.id}
                      label={category.label}
                      selected={draft.categoryId === category.id}
                      onPress={() => setDraft((current) => ({ ...current, categoryId: category.id }))}
                    />
                  ))}
                </View>
              ) : (
                <InlineNotice tone="warning">
                  You have no categories. Add one so templates and filters stay organized.
                </InlineNotice>
              )}
              <Button
                label="New category"
                icon={Plus}
                variant="secondary"
                compact
                onPress={() => {
                  setNewCategoryName('');
                  setCategoryError(null);
                  setCategorySheetVisible(true);
                }}
                style={{ alignSelf: 'flex-start', marginTop: spacing.sm }}
              />
            </View>

            <View style={{ marginTop: spacing.lg }}>
              <FieldLabel>Short description (optional)</FieldLabel>
              <AppTextInput
                value={draft.description}
                onChangeText={(value) =>
                  setDraft((current) => ({ ...current, description: value }))
                }
                placeholder="What is this workflow for?"
                accessibilityLabel="Template description"
                maxLength={1200}
                multiline
                style={{ minHeight: 86 }}
              />
            </View>

            <View style={{ marginTop: spacing.xl }}>
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: spacing.sm,
                  marginBottom: spacing.sm,
                }}>
                <Text style={[typography.caption, { color: colors.textSubtle, flex: 1 }]}>
                  STEPS ({draft.steps.length})
                </Text>
                <Text style={[typography.tiny, { color: colors.textSubtle }]}>
                  Drag handle to reorder
                </Text>
              </View>

              {draft.steps.length === 0 ? (
                <View
                  style={{
                    borderWidth: 1,
                    borderStyle: 'dashed',
                    borderColor: colors.borderStrong,
                    borderRadius: radii.md,
                    padding: spacing.lg,
                    alignItems: 'center',
                    gap: spacing.xs,
                    backgroundColor: colors.surface,
                  }}>
                  <Text style={[typography.smallStrong, { color: colors.text }]}>
                    No steps yet
                  </Text>
                  <HelperText>Add at least one step. Steps are copied into each task you start.</HelperText>
                </View>
              ) : (
                <EditorStepGroup
                  parentId={null}
                  depth={0}
                  childrenByParent={editorTree.childrenByParent}
                  rowCounts={editorTree.rowCounts}
                  imageUris={imageUris}
                  rowHeight={rowHeight}
                  rowPitch={rowPitch}
                  onEdit={(stepId) => {
                    setMenuStepId(null);
                    setEditTarget({ mode: 'edit', stepId });
                  }}
                  onMenu={(stepId) => setMenuStepId(stepId)}
                  onReorderSiblings={reorderSiblings}
                />
              )}

              <Button
                label="Add Step"
                icon={Plus}
                variant="secondary"
                onPress={() => openNewStep(null)}
                style={{ marginTop: spacing.xs }}
                testID="add-step"
              />
            </View>

            {saveError ? (
              <InlineNotice tone="danger" style={{ marginTop: spacing.lg }}>
                {saveError}
              </InlineNotice>
            ) : null}
            <HelperText style={{ marginTop: spacing.lg }}>
              {isEditing
                ? 'Saving changes the template for future tasks only. Tasks already in motion keep their own copy.'
                : 'Save the template now. You can launch a fresh checklist from it any time.'}
            </HelperText>
          </ScrollView>
          <View
            style={{
              paddingHorizontal: spacing.lg,
              paddingTop: spacing.md,
              paddingBottom: Math.max(insets.bottom, spacing.md),
              borderTopWidth: StyleSheet.hairlineWidth,
              borderTopColor: colors.border,
              backgroundColor: colors.background,
              gap: spacing.sm,
            }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <Text style={[typography.tiny, { color: colors.textSubtle, flex: 1 }]}>
                {isDirty ? 'Unsaved changes' : isEditing ? 'No unsaved changes' : 'New template'}
              </Text>
              <Text style={[typography.tiny, { color: colors.textSubtle }]}>
                {draft.steps.length} {draft.steps.length === 1 ? 'step' : 'steps'}
              </Text>
            </View>
            <Button
              label={isEditing ? 'Save Template' : 'Create Template'}
              icon={ArrowRight}
              iconPosition="right"
              onPress={() => {
                handleSave().catch(() => undefined);
              }}
              loading={saving}
              disabled={!canSave && !saving}
              testID="save-template"
            />
          </View>
        </KeyboardAvoidingView>
      )}

      <BottomSheet
        visible={coverPickerVisible}
        onClose={() => setCoverPickerVisible(false)}
        title="Template cover"
        footer={<Button label="Done" variant="secondary" onPress={() => setCoverPickerVisible(false)} />}>
        <ArtworkPickerContent
          selectedAssetKey={draft.coverAsset}
          selectedCustomId={draft.customImageId}
          imageUris={imageUris}
          onSelectBuiltIn={(key) => {
            setDraft((current) => ({ ...current, coverAsset: key, customImageId: null }));
            setCoverPickerVisible(false);
          }}
          onSelectGeneric={() => {
            setDraft((current) => ({ ...current, coverAsset: null, customImageId: null }));
            setCoverPickerVisible(false);
          }}
          onPhotoPicked={(attachment: Attachment) => {
            setImageUris((current) => ({ ...current, [attachment.id]: attachment.localPath }));
            setDraft((current) => ({
              ...current,
              coverAsset: null,
              customImageId: attachment.id,
            }));
            setCoverPickerVisible(false);
          }}
        />
      </BottomSheet>

      <StepEditorSheet
        visible={editTarget !== null}
        title={
          editTarget?.mode === 'new'
            ? editTarget.parentStepId
              ? 'Add subtask'
              : 'Add step'
            : 'Edit step'
        }
        contextNote={
          editTarget?.mode === 'new' && editTarget.parentStepId
            ? 'Subtasks are copied into new tasks too. You can nest subtasks up to five layers beneath a root step.'
            : 'Steps are copied into new tasks. Later template edits do not change tasks already in motion.'
        }
        initialValue={
          editingStep
            ? {
                title: editingStep.title,
                notes: editingStep.notes,
                assetKey: editingStep.assetKey,
                customImageId: editingStep.customImageId,
              }
            : { title: '', notes: '', assetKey: null, customImageId: null }
        }
        imageUris={imageUris}
        submitLabel={
          editTarget?.mode === 'new'
            ? editTarget.parentStepId
              ? 'Add Subtask'
              : 'Add Step'
            : 'Save Step'
        }
        onClose={() => {
          setEditTarget(null);
          refreshImageUris();
        }}
        onSubmit={async (value) => {
          if (!editTarget) return;
          if (editTarget.mode === 'new') {
            const parentStepId = editTarget.parentStepId;
            setDraft((current) => {
              const index = buildEditorTreeIndex(current.steps);
              const siblings = index.childrenByParent.get(parentStepId) ?? [];
              const sortOrder =
                siblings.reduce((max, step) => Math.max(max, step.sortOrder), -1) + 1;
              return {
                ...current,
                steps: [
                  ...current.steps,
                  {
                    id: newId(),
                    parentStepId,
                    sortOrder,
                    title: value.title,
                    notes: value.notes,
                    assetKey: value.assetKey,
                    customImageId: value.customImageId,
                  },
                ],
              };
            });
          } else {
            const targetId = editTarget.stepId;
            setDraft((current) => ({
              ...current,
              steps: current.steps.map((step) =>
                step.id === targetId
                  ? {
                      ...step,
                      title: value.title,
                      notes: value.notes,
                      assetKey: value.assetKey,
                      customImageId: value.customImageId,
                    }
                  : step,
              ),
            }));
          }
        }}
      />

      <BottomSheet
        visible={menuStep !== null}
        onClose={() => setMenuStepId(null)}
        title={menuStep ? menuStep.title : 'Step'}>
        {menuStep ? (
          <View style={{ gap: spacing.sm, paddingBottom: spacing.sm }}>
            {menuStepDepth >= MAX_SUBTASK_LAYERS ? (
              <HelperText>Maximum subtask depth reached ({MAX_SUBTASK_LAYERS} layers).</HelperText>
            ) : null}
            <Button
              label="Edit Step"
              variant="secondary"
              onPress={() => {
                setEditTarget({ mode: 'edit', stepId: menuStep.id });
                setMenuStepId(null);
              }}
            />
            <Button
              label="Add Subtask"
              icon={Plus}
              variant="secondary"
              disabled={menuStepDepth >= MAX_SUBTASK_LAYERS}
              onPress={() => {
                setEditTarget({ mode: 'new', parentStepId: menuStep.id });
                setMenuStepId(null);
              }}
            />
            <Button
              label="Move Step Up"
              variant="secondary"
              disabled={menuStepIndex <= 0}
              onPress={() => {
                reorderSiblings(menuStepParentId, menuStep.id, menuStepIndex - 1);
                setMenuStepId(null);
              }}
            />
            <Button
              label="Move Step Down"
              variant="secondary"
              disabled={menuStepIndex < 0 || menuStepIndex >= menuSiblings.length - 1}
              onPress={() => {
                reorderSiblings(menuStepParentId, menuStep.id, menuStepIndex + 1);
                setMenuStepId(null);
              }}
            />
            <Button
              label="Remove Step"
              variant="danger"
              onPress={() => {
                const removed = collectSubtreeIds(editorTree, menuStep.id);
                removeStepFromDraft(menuStep.id);
                setMenuStepId(null);
                showToast(
                  removed.size > 1
                    ? 'Step and its subtasks removed — save to apply'
                    : 'Step removed — save to apply',
                );
              }}
            />
          </View>
        ) : null}
      </BottomSheet>

      <BottomSheet
        visible={categorySheetVisible}
        onClose={() => {
          if (!categorySaving) setCategorySheetVisible(false);
        }}
        title="New category"
        footer={
          <Button
            label="Add Category"
            onPress={() => {
              handleCreateCategory().catch(() => undefined);
            }}
            loading={categorySaving}
            disabled={!newCategoryName.trim()}
          />
        }>
        <View style={{ gap: spacing.sm }}>
          <FieldLabel>Category name</FieldLabel>
          <AppTextInput
            value={newCategoryName}
            onChangeText={setNewCategoryName}
            placeholder="e.g. Woodworking"
            accessibilityLabel="New category name"
            maxLength={60}
            autoFocus
            returnKeyType="done"
            onSubmitEditing={() => {
              handleCreateCategory().catch(() => undefined);
            }}
          />
          <HelperText>Categories can be renamed or deleted later from the Templates tab.</HelperText>
          {categoryError ? <InlineNotice tone="danger">{categoryError}</InlineNotice> : null}
        </View>
      </BottomSheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  stepRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'visible',
  },
  handle: {
    width: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    minWidth: 0,
  },
  stepMenu: {
    width: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
