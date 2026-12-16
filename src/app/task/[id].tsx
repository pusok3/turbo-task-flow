import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  Archive,
  Check,
  ChevronDown,
  ChevronUp,
  ImageIcon,
  MoreHorizontal,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DEFAULT_TASK_IMAGE_ART_KEY } from '@/assets/art';
import { Artwork, ArtworkOrFallback } from '@/components/Artwork';
import { ArtworkPickerContent } from '@/components/ArtworkPickerContent';
import { useDialog } from '@/components/DialogProvider';
import { ImagePreviewModal } from '@/components/ImagePreviewModal';
import { StepEditorSheet } from '@/components/StepEditorSheet';
import { useToast } from '@/components/ToastProvider';
import {
  AppTextInput,
  BottomSheet,
  Button,
  EmptyState,
  FieldLabel,
  HelperText,
  IconButton,
  InlineNotice,
  LoadingBlock,
  ProgressSegments,
  Screen,
  ScreenHeader,
  TagLabel,
  TapeAccent,
} from '@/components/ui';
import { getAttachmentUriMap, getTaskWithSteps } from '@/db/queries';
import { MAX_SUBTASK_LAYERS, buildChecklistTree } from '@/domain/checklistTree';
import type { InstanceStep, TaskWithSteps } from '@/domain/models';
import { progressCount } from '@/domain/models';
import { formatDate } from '@/lib/format';
import { useLiveData } from '@/hooks/useLiveData';
import {
  actionAddAdhocStep,
  actionArchiveTask,
  actionDeleteAdhocStep,
  actionDeleteTask,
  actionMarkTaskComplete,
  actionRenameTask,
  actionRepeatTask,
  actionSetTaskPaused,
  actionToggleStep,
  actionUpdateInstanceStep,
  actionUpdateTaskCover,
} from '@/state/dataActions';
import { useTheme } from '@/theme/ThemeProvider';

type TaskScreenData = {
  task: TaskWithSteps | null;
  imageUris: Record<string, string>;
};

const EMPTY: TaskScreenData = { task: null, imageUris: {} };

type StepEditorState =
  | { mode: 'new'; parentStepId: string | null }
  | { mode: 'edit'; stepId: string }
  | null;

type Working = 'complete' | 'repeat' | 'pause' | 'archive' | 'delete' | 'rename' | null;

function CheckControl({
  checked,
  disabled,
  label,
  onPress,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked, disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={2}
      android_ripple={{ color: colors.accentSoft, borderless: true, radius: 24 }}
      style={({ pressed }) => [
        styles.checkTap,
        { opacity: disabled ? 0.72 : pressed ? 0.65 : 1 },
      ]}>
      <View
        style={{
          width: 28,
          height: 28,
          borderRadius: 8,
          borderWidth: 2,
          borderColor: checked ? colors.accent : colors.borderStrong,
          backgroundColor: checked ? colors.accent : 'transparent',
          alignItems: 'center',
          justifyContent: 'center',
        }}>
        {checked ? <Check size={19} color={colors.onAccent} strokeWidth={3.2} /> : null}
      </View>
    </Pressable>
  );
}

export default function TaskScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const id = Array.isArray(params.id) ? params.id[0] : (params.id ?? '');
  const { colors, spacing, typography, radii } = useTheme();
  const { showToast } = useToast();
  const { showDialog } = useDialog();
  const insets = useSafeAreaInsets();

  const [menuOpen, setMenuOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editNote, setEditNote] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [stepEditor, setStepEditor] = useState<StepEditorState>(null);
  const [taskImageOpen, setTaskImageOpen] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [pendingChecks, setPendingChecks] = useState<Record<string, boolean>>({});
  const [previewStep, setPreviewStep] = useState<InstanceStep | null>(null);
  const [working, setWorking] = useState<Working>(null);

  const load = useCallback(async (): Promise<TaskScreenData> => {
    if (!id) return EMPTY;
    const [task, imageUris] = await Promise.all([getTaskWithSteps(id), getAttachmentUriMap()]);
    return { task, imageUris };
  }, [id]);
  const { data, loading, error, reload } = useLiveData(load, EMPTY, id);
  const task = data.task;

  const effectiveSteps = useMemo<InstanceStep[]>(() => {
    if (!task) return [];
    return task.steps.map((step) => {
      const patch = pendingChecks[step.id];
      return patch === undefined ? step : { ...step, checked: patch };
    });
  }, [pendingChecks, task]);

  useEffect(() => {
    setPendingChecks((current) => {
      if (!task) return Object.keys(current).length ? {} : current;
      const liveIds = new Set(task.steps.map((step) => step.id));
      let changed = false;
      const next = { ...current };
      for (const key of Object.keys(next)) {
        if (!liveIds.has(key)) {
          delete next[key];
          changed = true;
          continue;
        }
        const row = task.steps.find((step) => step.id === key);
        if (row && row.checked === next[key]) {
          delete next[key];
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [task]);

  const progress = progressCount(effectiveSteps);
  const tree = useMemo(() => buildChecklistTree(effectiveSteps), [effectiveSteps]);
  const editable = task?.status === 'active' || task?.status === 'paused';
  const allDone = progress.total > 0 && progress.checked === progress.total;
  const effectiveById = useMemo(
    () => new Map(effectiveSteps.map((step) => [step.id, step])),
    [effectiveSteps],
  );
  const visibleTreeRows = useMemo(() => {
    const hidden = new Set<string>();
    const visible: typeof tree.rows = [];
    for (const row of tree.rows) {
      const parentId = row.step.parentInstanceStepId;
      if (parentId && hidden.has(parentId)) {
        hidden.add(row.step.id);
        continue;
      }
      visible.push(row);
      const isExpanded = expanded[row.step.id] ?? row.hasChildren;
      if (row.hasChildren && !isExpanded) hidden.add(row.step.id);
    }
    return visible;
  }, [expanded, tree]);
  const visibleIdSet = useMemo(
    () => new Set(visibleTreeRows.map((row) => row.step.id)),
    [visibleTreeRows],
  );
  const visibleCompletionOrder = useMemo(
    () => tree.completionOrder.filter((id) => visibleIdSet.has(id)),
    [tree.completionOrder, visibleIdSet],
  );
  const nextStepId = editable
    ? (visibleCompletionOrder.find((id) => !effectiveById.get(id)?.checked) ?? null)
    : null;
  const hasPendingChecks = Object.keys(pendingChecks).length > 0;
  const readOnly = Boolean(task && !editable);

  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  };

  const handleToggle = async (step: InstanceStep) => {
    if (!task || readOnly) return;
    const index = visibleCompletionOrder.indexOf(step.id);
    const currentChecked = effectiveById.get(step.id)?.checked ?? step.checked;
    const target = !currentChecked;
    const earlierOpen =
      target &&
      index > 0 &&
      visibleCompletionOrder.slice(0, index).some((id) => !effectiveById.get(id)?.checked);
    setPendingChecks((current) => ({ ...current, [step.id]: target }));
    try {
      await actionToggleStep(step.id, target);
      if (earlierOpen) {
        showToast('Heads up — an earlier step is still open.');
      }
    } catch (toggleError) {
      setPendingChecks((current) => {
        const next = { ...current };
        delete next[step.id];
        return next;
      });
      showToast(
        toggleError instanceof Error ? toggleError.message : 'The step could not be updated.',
        'danger',
      );
    }
  };

  const runMarkComplete = async () => {
    if (!task || working) return;
    setWorking('complete');
    try {
      await actionMarkTaskComplete(task.id);
      showToast('Task completed and saved to History', 'success');
      router.replace('/(tabs)/history');
    } catch (completeError) {
      showToast(
        completeError instanceof Error ? completeError.message : 'The task could not be completed.',
        'danger',
      );
    } finally {
      setWorking(null);
    }
  };

  const runRepeat = async (completeOriginal: boolean) => {
    if (!task || working) return;
    setWorking('repeat');
    try {
      const newTaskId = await actionRepeatTask(task.id, completeOriginal);
      showToast('Fresh checklist started', 'success');
      router.replace(`/task/${newTaskId}`);
    } catch (repeatError) {
      showToast(
        repeatError instanceof Error ? repeatError.message : 'A fresh checklist could not be started.',
        'danger',
      );
    } finally {
      setWorking(null);
    }
  };

  const handleRepeatPress = () => {
    if (!task || working) return;
    setMenuOpen(false);
    if (task.status === 'active' || task.status === 'paused') {
      showDialog({
        title: 'Finish this task and start again?',
        message:
          'The current task will be marked complete and saved in History first. A fresh, unchecked copy will then open.',
        confirmLabel: 'Complete & Start Fresh',
      })
        .then((confirmed) => {
          if (confirmed) runRepeat(true).catch(() => undefined);
        })
        .catch(() => undefined);
    } else {
      runRepeat(false).catch(() => undefined);
    }
  };

  const handlePauseToggle = async () => {
    if (!task || working) return;
    setMenuOpen(false);
    setWorking('pause');
    try {
      await actionSetTaskPaused(task.id, task.status === 'active');
      showToast(task.status === 'active' ? 'Task paused' : 'Task resumed', 'success');
    } catch (pauseError) {
      showToast(
        pauseError instanceof Error ? pauseError.message : 'The task could not be updated.',
        'danger',
      );
    } finally {
      setWorking(null);
    }
  };

  const handleArchive = () => {
    if (!task || working) return;
    setMenuOpen(false);
    showDialog({
      title: 'Archive this task?',
      message:
        'It will move to History with its current progress. You can still read it or repeat it from there.',
      confirmLabel: 'Archive',
    })
      .then((confirmed) => {
        if (!confirmed) return;
        setWorking('archive');
        return actionArchiveTask(task.id)
          .then(() => {
            showToast('Task archived', 'success');
            router.replace('/(tabs)/history');
          })
          .catch((archiveError) => {
            showToast(
              archiveError instanceof Error ? archiveError.message : 'The task could not be archived.',
              'danger',
            );
          })
          .finally(() => setWorking(null));
      })
      .catch(() => undefined);
  };

  const handleDelete = () => {
    if (!task || working) return;
    setMenuOpen(false);
    showDialog({
      title: 'Delete this task?',
      message:
        'The task and its checklist progress will be removed from this device and from synced data. Templates and other tasks are not affected.',
      confirmLabel: 'Delete',
      destructive: true,
    })
      .then((confirmed) => {
        if (!confirmed) return;
        setWorking('delete');
        return actionDeleteTask(task.id)
          .then(() => {
            showToast('Task deleted', 'success');
            if (router.canGoBack()) router.back();
            else router.replace('/');
          })
          .catch((deleteError) => {
            showToast(
              deleteError instanceof Error ? deleteError.message : 'The task could not be deleted.',
              'danger',
            );
          })
          .finally(() => setWorking(null));
      })
      .catch(() => undefined);
  };

  const openRename = () => {
    if (!task) return;
    setMenuOpen(false);
    setEditTitle(task.title);
    setEditNote(task.instanceNote);
    setEditError(null);
    setEditOpen(true);
  };

  const handleSaveEdit = async () => {
    if (!task || editSaving) return;
    const title = editTitle.replace(/\s+/g, ' ').trim();
    if (!title) {
      setEditError('Give this task a title.');
      return;
    }
    setEditSaving(true);
    setEditError(null);
    try {
      await actionRenameTask(task.id, title, editNote);
      setEditOpen(false);
      showToast('Task updated', 'success');
    } catch (renameError) {
      setEditError(
        renameError instanceof Error ? renameError.message : 'The task could not be updated.',
      );
    } finally {
      setEditSaving(false);
    }
  };

  const handleRemoveAdhoc = (step: InstanceStep) => {
    if (!task) return;
    showDialog({
      title: 'Remove this step?',
      message:
        'This ad-hoc step and all of its subtasks are removed from this task only. The template and your other tasks are not changed.',
      confirmLabel: 'Remove',
      destructive: true,
    })
      .then((confirmed) => {
        if (!confirmed) return;
        return actionDeleteAdhocStep(step.id)
          .then(() => showToast('Step removed from this task', 'success'))
          .catch((removeError) => {
            showToast(
              removeError instanceof Error ? removeError.message : 'The step could not be removed.',
              'danger',
            );
          });
      })
      .catch(() => undefined);
  };

  if (loading) {
    return (
      <Screen>
        <ScreenHeader title="Task" onBack={goBack} />
        <LoadingBlock label="Loading task…" />
      </Screen>
    );
  }

  if (error) {
    return (
      <Screen>
        <ScreenHeader title="Task" onBack={goBack} />
        <View style={{ padding: spacing.lg, gap: spacing.md }}>
          <InlineNotice tone="danger">{error}</InlineNotice>
          <Button
            label="Try again"
            variant="secondary"
            onPress={() => {
              reload().catch(() => undefined);
            }}
          />
        </View>
      </Screen>
    );
  }

  if (!task) {
    return (
      <Screen>
        <ScreenHeader title="Task" onBack={goBack} />
        <EmptyState
          artKey="clapperboard"
          title="Task not found"
          body="It may have been deleted on this device or on another synced device."
          actionLabel="Back to Tasks"
          onAction={() => router.replace('/')}
        />
      </Screen>
    );
  }

  const editingStepValue =
    stepEditor?.mode === 'edit'
      ? (() => {
          const step = effectiveSteps.find((entry) => entry.id === stepEditor.stepId);
          return step
            ? {
                title: step.title,
                notes: step.notes,
                assetKey: step.assetKey,
                customImageId: step.customImageId,
              }
            : null;
        })()
      : null;

  const archivedIncomplete = task.status === 'archived' && !allDone;
  const editableHero = editable && allDone;
  const historyHero = !editable && allDone;
  const stepWord = progress.total === 1 ? 'step' : 'steps';

  return (
    <Screen>
      <ScreenHeader
        title={task.title}
        onBack={goBack}
        titleLines={1}
        compact
        right={
          <IconButton
            icon={MoreHorizontal}
            label="Task actions"
            onPress={() => setMenuOpen(true)}
            testID="task-actions"
          />
        }
      />

      <View
        style={{
          paddingHorizontal: spacing.lg,
          paddingTop: 0,
          paddingBottom: spacing.sm,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.border,
          backgroundColor: colors.background,
        }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
          <ProgressSegments
            checked={progress.checked}
            total={progress.total}
            height={10}
            style={{ flex: 1 }}
          />
          {task.status !== 'active' ? (
            <Text
              style={[
                typography.tiny,
                {
                  color:
                    task.status === 'paused'
                      ? colors.warning
                      : task.status === 'completed'
                        ? colors.success
                        : colors.textMuted,
                  fontWeight: '800',
                },
              ]}>
              {task.status.toUpperCase()}
            </Text>
          ) : null}
          <Text style={[typography.label, { color: colors.text }]}>
            {progress.checked} / {progress.total}
          </Text>
        </View>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingHorizontal: spacing.lg,
          paddingTop: spacing.lg,
          paddingBottom: insets.bottom + 44,
        }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Change task image"
          accessibilityHint="Choose a new illustration or photo for this task"
          onPress={() => setTaskImageOpen(true)}
          style={({ pressed }) => [
            styles.taskImageRow,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderRadius: radii.md,
              opacity: pressed ? 0.78 : 1,
            },
          ]}>
          <Artwork
            assetKey={task.coverAsset ?? DEFAULT_TASK_IMAGE_ART_KEY}
            customUri={
              task.customImageId ? (data.imageUris[task.customImageId] ?? null) : null
            }
            size={64}
            rounded={14}
            background="muted"
            genericIcon={ImageIcon}
          />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[typography.caption, { color: colors.textSubtle }]}>
              TASK IMAGE
            </Text>
            <Text
              style={[typography.smallStrong, { color: colors.text, marginTop: 2 }]}
              numberOfLines={2}>
              {task.customImageId || task.coverAsset
                ? 'Tap to change the image for this task'
                : 'Default image — tap to change'}
            </Text>
          </View>
          <Pencil size={18} color={colors.textMuted} />
        </Pressable>

        {editableHero || historyHero ? (
          <View style={{ alignItems: 'center', marginBottom: spacing.xl }}>
            <View style={{ position: 'relative' }}>
              <TapeAccent
                style={{ position: 'absolute', top: 2, right: -28 }}
                width={78}
                height={20}
                rotate="18deg"
              />
              <Artwork
                assetKey="completion-crt"
                size={170}
                rounded={20}
                background="muted"
              />
            </View>
            <View style={{ marginTop: -8 }}>
              <TagLabel
                label={task.status === 'archived' ? 'Archived' : 'All Done!'}
                rotate="-4deg"
              />
            </View>
            <Text
              style={[
                typography.heading,
                { color: colors.text, textAlign: 'center', marginTop: spacing.md },
              ]}>
              {task.status === 'completed'
                ? `Completed ${formatDate(task.completedAt)}`
                : task.status === 'archived'
                  ? `All ${progress.total} ${stepWord} were checked before archiving.`
                  : `You completed all ${progress.total} ${stepWord}.`}
            </Text>
            <View style={{ alignSelf: 'stretch', gap: spacing.sm, marginTop: spacing.lg }}>
              {editableHero ? (
                <Button
                  label="Mark as Complete"
                  icon={Check}
                  onPress={() => {
                    runMarkComplete().catch(() => undefined);
                  }}
                  loading={working === 'complete'}
                  disabled={hasPendingChecks || (working !== null && working !== 'complete')}
                  testID="mark-complete"
                />
              ) : null}
              <Button
                label="Do This Task Again"
                icon={RotateCcw}
                variant={editableHero ? 'secondary' : 'primary'}
                onPress={handleRepeatPress}
                loading={working === 'repeat'}
                disabled={working !== null && working !== 'repeat'}
                testID="do-again"
              />
            </View>
            {task.status === 'completed' ? (
              <HelperText style={{ textAlign: 'center', marginTop: spacing.sm }}>
                This task stays in History. Repeating it creates a fresh, unchecked copy.
              </HelperText>
            ) : null}
          </View>
        ) : null}

        {archivedIncomplete ? (
          <View
            style={{
              borderRadius: radii.lg,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: colors.border,
              backgroundColor: colors.surface,
              padding: spacing.lg,
              gap: spacing.md,
              marginBottom: spacing.xl,
            }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
              <Artwork
                assetKey={task.coverAsset ?? DEFAULT_TASK_IMAGE_ART_KEY}
                customUri={
                  task.customImageId ? (data.imageUris[task.customImageId] ?? null) : null
                }
                size={76}
                rounded={12}
                background="muted"
              />
              <View style={{ flex: 1 }}>
                <TagLabel label="Archived" tone="muted" rotate="-2deg" />
                <Text style={[typography.heading, { color: colors.text, marginTop: spacing.sm }]}>
                  {progress.checked} of {progress.total} steps checked
                </Text>
              </View>
            </View>
            <Text style={[typography.small, { color: colors.textMuted }]}>
              This task was archived before every step was checked. Start a fresh checklist from
              the current template, or repeat the saved snapshot if the template is gone.
            </Text>
            <Button
              label="Do This Task Again"
              icon={RotateCcw}
              onPress={handleRepeatPress}
              loading={working === 'repeat'}
              disabled={working !== null && working !== 'repeat'}
              testID="do-again-archived"
            />
          </View>
        ) : null}

        {task.instanceNote ? (
          <View
            style={{
              flexDirection: 'row',
              gap: spacing.md,
              borderRadius: radii.md,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: colors.border,
              backgroundColor: colors.surface,
              padding: spacing.md,
              marginBottom: spacing.xl,
            }}>
            <View
              style={{
                width: 4,
                borderRadius: 2,
                backgroundColor: colors.accent,
              }}
            />
            <View style={{ flex: 1 }}>
              <Text style={[typography.caption, { color: colors.textSubtle }]}>TASK NOTE</Text>
              <Text style={[typography.small, { color: colors.text, marginTop: 4 }]}>
                {task.instanceNote}
              </Text>
            </View>
          </View>
        ) : null}

        <View style={{ marginBottom: spacing.sm }}>
          <Text style={[typography.caption, { color: colors.textSubtle }]}>
            CHECKLIST ({progress.checked}/{progress.total})
          </Text>
        </View>

        {progress.total === 0 ? (
          <InlineNotice tone="info" style={{ marginBottom: spacing.md }}>
            This task has no steps. Delete it, or add a step for this task from the ••• menu.
          </InlineNotice>
        ) : null}

        {visibleTreeRows.map(({ step, depth, childCount, hasChildren }) => {
          const customUri = step.customImageId
            ? (data.imageUris[step.customImageId] ?? null)
            : null;
          const hasDetails =
            Boolean(step.notes.trim() || step.customImageId || hasChildren) || editable;
          const isExpanded = expanded[step.id] ?? hasChildren;
          const isNext = editable && nextStepId === step.id;
          const isChecked = step.checked;
          const titleContent = (
            <View style={{ flex: 1, minWidth: 0, justifyContent: 'center' }}>
              <Text
                style={[
                  typography.bodyStrong,
                  {
                    color: isChecked ? colors.textMuted : colors.text,
                    textDecorationLine: isChecked ? 'line-through' : 'none',
                    fontSize: 15.5,
                    lineHeight: 21,
                  },
                ]}>
                {step.title}
              </Text>
              {childCount > 0 ? (
                <Text style={[typography.tiny, { color: colors.textSubtle, marginTop: 2 }]}>
                  {childCount} {childCount === 1 ? 'subtask' : 'subtasks'}
                </Text>
              ) : null}
            </View>
          );
          return (
            <View
              key={step.id}
              style={[
                styles.stepCard,
                {
                  backgroundColor: isNext ? colors.accentSoft : colors.surface,
                  borderColor: isNext ? colors.accent : colors.border,
                  borderWidth: isNext ? 1.8 : StyleSheet.hairlineWidth,
                  borderRadius: radii.md,
                  marginLeft: Math.min(depth, MAX_SUBTASK_LAYERS) * 18,
                  opacity: isChecked && !isNext ? 0.78 : 1,
                },
              ]}>
              {isNext ? (
                <View pointerEvents="none" style={{ position: 'absolute', top: -9, left: 10 }}>
                  <TagLabel label="Next" rotate="-3deg" />
                </View>
              ) : null}
              <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
                <CheckControl
                  checked={isChecked}
                  disabled={readOnly}
                  label={`${isChecked ? 'Uncheck' : 'Check'} ${step.title}`}
                  onPress={() => {
                    handleToggle(step).catch(() => undefined);
                  }}
                />
                <Pressable
                  accessibilityRole="imagebutton"
                  accessibilityLabel={`Preview image for ${step.title}`}
                  onPress={() => setPreviewStep(step)}
                  style={({ pressed }) => [styles.stepArt, { opacity: pressed ? 0.7 : 1 }]}>
                  <Artwork
                    assetKey={step.assetKey}
                    customUri={customUri}
                    size={44}
                    rounded={10}
                    background="muted"
                    decorative
                  />
                </Pressable>
                <Pressable
                  accessibilityRole={hasDetails ? 'button' : undefined}
                  accessibilityLabel={
                    hasDetails
                      ? `${isExpanded ? 'Collapse' : 'Expand'} details for ${step.title}`
                      : step.title
                  }
                  accessibilityState={
                    hasDetails ? { expanded: isExpanded } : undefined
                  }
                  disabled={!hasDetails}
                  onPress={() =>
                    setExpanded((current) => ({
                      ...current,
                      [step.id]: !(current[step.id] ?? hasChildren),
                    }))
                  }
                  style={({ pressed }) => [
                    styles.stepMain,
                    { opacity: pressed && hasDetails ? 0.7 : 1 },
                  ]}>
                  {titleContent}
                  {hasDetails ? (
                    <View style={{ paddingLeft: 4 }}>
                      {isExpanded ? (
                        <ChevronUp size={18} color={colors.textSubtle} />
                      ) : (
                        <ChevronDown size={18} color={colors.textSubtle} />
                      )}
                    </View>
                  ) : null}
                </Pressable>
              </View>

              {hasDetails && isExpanded ? (
                <View
                  style={{
                    marginLeft: 46,
                    marginRight: 8,
                    marginBottom: spacing.md,
                    gap: spacing.sm,
                  }}>
                  {step.notes.trim() ? (
                    <View
                      style={{
                        backgroundColor: colors.surfaceMuted,
                        borderRadius: radii.sm,
                        padding: spacing.md,
                      }}>
                      <Text style={[typography.caption, { color: colors.textSubtle }]}>
                        INSTRUCTIONS
                      </Text>
                      <Text style={[typography.small, { color: colors.text, marginTop: 4 }]}>
                        {step.notes}
                      </Text>
                    </View>
                  ) : null}
                  {step.customImageId ? (
                    <Pressable
                      accessibilityRole="imagebutton"
                      accessibilityLabel={`Open image preview for ${step.title}`}
                      onPress={() => setPreviewStep(step)}
                      style={({ pressed }) => [{ opacity: pressed ? 0.75 : 1 }]}>
                      <ArtworkOrFallback
                        customUri={customUri}
                        height={168}
                        rounded={12}
                      />
                    </Pressable>
                  ) : null}
                  {editable ? (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
                      <Button
                        label="Edit Step"
                        icon={Pencil}
                        variant="secondary"
                        compact
                        onPress={() => {
                          setMenuOpen(false);
                          setStepEditor({ mode: 'edit', stepId: step.id });
                        }}
                      />
      {step.sourceStepId === null ? (
                        <Button
                          label="Remove Step"
                          icon={Trash2}
                          variant="danger"
                          compact
                          onPress={() => handleRemoveAdhoc(step)}
                        />
                      ) : null}
                      {depth < MAX_SUBTASK_LAYERS ? (
                        <Button
                          label="Add Subtask"
                          icon={Plus}
                          variant="secondary"
                          compact
                          onPress={() => {
                            setMenuOpen(false);
                            setStepEditor({ mode: 'new', parentStepId: step.id });
                          }}
                          testID={`add-subtask-${step.id}`}
                        />
                      ) : (
                        <Text style={[typography.tiny, { color: colors.textSubtle, alignSelf: 'center' }]}>
                          Subtask limit reached ({MAX_SUBTASK_LAYERS} layers)
                        </Text>
                      )}
                    </View>
                  ) : null}
                </View>
              ) : null}
            </View>
          );
        })}

        <HelperText style={{ marginTop: spacing.xs, marginBottom: spacing.lg }}>
          Steps can be checked in any order. If an earlier step is still open, you’ll get a gentle
          reminder — never a block.
        </HelperText>
      </ScrollView>

      <BottomSheet visible={menuOpen} onClose={() => setMenuOpen(false)} title="Task actions">
        <View style={{ gap: spacing.sm, paddingBottom: spacing.sm }}>
          {editable ? (
            <>
              <Button
                label="Rename / Edit Note"
                icon={Pencil}
                variant="secondary"
                onPress={openRename}
                disabled={working !== null}
              />
              <Button
                label={task.status === 'active' ? 'Pause Task' : 'Resume Task'}
                icon={task.status === 'active' ? PauseCircle : PlayCircle}
                variant="secondary"
                onPress={() => {
                  handlePauseToggle().catch(() => undefined);
                }}
                loading={working === 'pause'}
                disabled={working !== null && working !== 'pause'}
              />
              <Button
                label="Add Step to This Task"
                icon={Plus}
                variant="secondary"
                onPress={() => {
                  setMenuOpen(false);
                  setStepEditor({ mode: 'new', parentStepId: null });
                }}
                disabled={working !== null}
              />
              <Button
                label="Archive Task"
                icon={Archive}
                variant="secondary"
                onPress={handleArchive}
                disabled={working !== null}
              />
            </>
          ) : (
            <Button
              label="Do This Task Again"
              icon={RotateCcw}
              onPress={handleRepeatPress}
              loading={working === 'repeat'}
              disabled={working !== null && working !== 'repeat'}
            />
          )}
          <Button
            label="Change Task Image"
            icon={ImageIcon}
            variant="secondary"
            onPress={() => {
              setMenuOpen(false);
              setTaskImageOpen(true);
            }}
            disabled={working !== null}
          />
          <Button
            label="Delete Task"
            icon={Trash2}
            variant="danger"
            onPress={handleDelete}
            disabled={working !== null}
          />
        </View>
      </BottomSheet>

      <BottomSheet
        visible={editOpen}
        onClose={() => {
          if (!editSaving) setEditOpen(false);
        }}
        title="Rename task"
        footer={
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Button
              label="Cancel"
              variant="secondary"
              onPress={() => setEditOpen(false)}
              disabled={editSaving}
              style={{ flex: 1 }}
            />
            <Button
              label="Save"
              onPress={() => {
                handleSaveEdit().catch(() => undefined);
              }}
              loading={editSaving}
              disabled={!editTitle.trim()}
              style={{ flex: 1.2 }}
            />
          </View>
        }>
        <View style={{ gap: spacing.sm }}>
          <FieldLabel>Project title</FieldLabel>
          <AppTextInput
            value={editTitle}
            onChangeText={setEditTitle}
            placeholder="Project title"
            accessibilityLabel="Project title"
            maxLength={120}
          />
          <FieldLabel>Task note (optional)</FieldLabel>
          <AppTextInput
            value={editNote}
            onChangeText={setEditNote}
            placeholder="A note for this run only, e.g. which fabric you used."
            accessibilityLabel="Task note"
            multiline
            maxLength={4000}
            style={{ minHeight: 110 }}
          />
          <HelperText>
            This note belongs to this task alone. It never changes the template or its steps.
          </HelperText>
          {editError ? <InlineNotice tone="danger">{editError}</InlineNotice> : null}
        </View>
      </BottomSheet>

      <StepEditorSheet
        visible={stepEditor !== null}
        title={
          stepEditor?.mode === 'new'
            ? stepEditor.parentStepId
              ? 'Add subtask'
              : 'Add step to this task'
            : 'Edit step in this task'
        }
        initialValue={
          editingStepValue ?? { title: '', notes: '', assetKey: null, customImageId: null }
        }
        imageUris={data.imageUris}
        contextNote={
          stepEditor?.mode === 'new' && stepEditor.parentStepId
            ? 'This subtask is added to this task only. You can nest subtasks up to five layers beneath a root step.'
            : 'This change applies only to this task. The template and your other tasks stay untouched.'
        }
        submitLabel={
          stepEditor?.mode === 'new'
            ? stepEditor.parentStepId
              ? 'Add Subtask'
              : 'Add Step'
            : 'Save Step'
        }
        onClose={() => setStepEditor(null)}
        onSubmit={async (value) => {
          if (!task || !stepEditor) return;
          if (stepEditor.mode === 'new') {
            await actionAddAdhocStep(
              task.id,
              {
                title: value.title,
                notes: value.notes,
                assetKey: value.assetKey,
                customImageId: value.customImageId,
              },
              stepEditor.parentStepId ?? null,
            );
          } else {
            await actionUpdateInstanceStep(stepEditor.stepId, {
              title: value.title,
              notes: value.notes,
              assetKey: value.assetKey,
              customImageId: value.customImageId,
            });
          }
        }}
      />

      <BottomSheet
        visible={taskImageOpen}
        onClose={() => setTaskImageOpen(false)}
        title="Task image"
        footer={<Button label="Done" variant="secondary" onPress={() => setTaskImageOpen(false)} />}>
        <ArtworkPickerContent
          selectedAssetKey={task.coverAsset}
          selectedCustomId={task.customImageId}
          imageUris={data.imageUris}
          genericLabel="Default image"
          genericArtKey={DEFAULT_TASK_IMAGE_ART_KEY}
          onSelectBuiltIn={(key) => {
            setTaskImageOpen(false);
            actionUpdateTaskCover(task.id, { coverAsset: key, customImageId: null })
              .then(() => showToast('Task image updated', 'success'))
              .catch((imageError) => {
                showToast(
                  imageError instanceof Error
                    ? imageError.message
                    : 'The task image could not be updated.',
                  'danger',
                );
              });
          }}
          onSelectGeneric={() => {
            setTaskImageOpen(false);
            actionUpdateTaskCover(task.id, { coverAsset: null, customImageId: null })
              .then(() => showToast('Task image reset to the default', 'success'))
              .catch((imageError) => {
                showToast(
                  imageError instanceof Error
                    ? imageError.message
                    : 'The task image could not be updated.',
                  'danger',
                );
              });
          }}
          onPhotoPicked={(attachment) => {
            setTaskImageOpen(false);
            actionUpdateTaskCover(task.id, {
              coverAsset: null,
              customImageId: attachment.id,
            })
              .then(() => showToast('Task image updated', 'success'))
              .catch((imageError) => {
                showToast(
                  imageError instanceof Error
                    ? imageError.message
                    : 'The task image could not be updated.',
                  'danger',
                );
              });
          }}
        />
      </BottomSheet>

      <ImagePreviewModal
        visible={previewStep !== null}
        onClose={() => setPreviewStep(null)}
        assetKey={previewStep?.assetKey}
        customUri={
          previewStep?.customImageId
            ? (data.imageUris[previewStep.customImageId] ?? null)
            : null
        }
        title={previewStep?.title ?? 'Step image'}
        caption={
          previewStep
            ? previewStep.notes ||
              'Optional illustration for this step. The compact artwork stays beside the title.'
            : undefined
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  taskImageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 10,
    marginBottom: 18,
  },
  checkTap: {
    width: 48,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepArt: {
    width: 48,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepMain: {
    flex: 1,
    minWidth: 0,
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    paddingRight: 4,
  },
  stepCard: {
    marginBottom: 14,
    paddingTop: 0,
  },
});
