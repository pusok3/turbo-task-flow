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
import { useCallback, useEffect, useMemo, useState } from 'react';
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
  key: string;
  id?: string;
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
  return JSON.stringify({
    title: draft.title,
    categoryId: draft.categoryId,
    coverAsset: draft.coverAsset,
    customImageId: draft.customImageId,
    description: draft.description,
    steps: draft.steps.map((step) => ({
      key: step.key,
      id: step.id ?? null,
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
      key: step.id,
      id: step.id,
      title: step.title,
      notes: step.notes,
      assetKey: step.assetKey,
      customImageId: step.customImageId,
    })),
  };
}

const ROW_HEIGHT = 72;
const ROW_GAP = 8;

function EditorStepRow({
  step,
  index,
  total,
  customUri,
  onEdit,
  onMenu,
  onReorder,
}: {
  step: EditorStep;
  index: number;
  total: number;
  customUri: string | null;
  onEdit: () => void;
  onMenu: () => void;
  onReorder: (from: number, to: number) => void;
}) {
  const { colors, typography } = useTheme();
  const { fontScale } = useWindowDimensions();
  const rowHeight = Math.round(ROW_HEIGHT * Math.min(1.5, Math.max(1, fontScale)));
  const rowPitch = rowHeight + ROW_GAP;
  const [translateY] = useState(() => new Animated.Value(0));
  const [dragging, setDragging] = useState(false);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          setDragging(true);
          translateY.setValue(0);
        },
        onPanResponderMove: (_event, gesture) => {
          translateY.setValue(gesture.dy);
        },
        onPanResponderRelease: (_event, gesture) => {
          setDragging(false);
          translateY.setValue(0);
          const delta = Math.round(gesture.dy / rowPitch);
          if (delta === 0) return;
          const target = Math.max(0, Math.min(total - 1, index + delta));
          if (target !== index) onReorder(index, target);
        },
        onPanResponderTerminate: () => {
          setDragging(false);
          translateY.setValue(0);
        },
        onPanResponderTerminationRequest: () => false,
      }),
    [index, onReorder, rowPitch, total, translateY],
  );

  return (
    <Animated.View
      style={{
        height: rowHeight,
        marginBottom: ROW_GAP,
        transform: [{ translateY }],
        zIndex: dragging ? 10 : 1,
        elevation: dragging ? 8 : 0,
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
          accessibilityLabel={`Reorder ${step.title}. Drag, or move with accessibility actions.`}
          accessibilityActions={[
            { name: 'decrement', label: 'Move step up' },
            { name: 'increment', label: 'Move step down' },
          ]}
          onAccessibilityAction={(event) => {
            const action = event.nativeEvent.actionName;
            if (action === 'decrement' && index > 0) onReorder(index, index - 1);
            if (action === 'increment' && index < total - 1) onReorder(index, index + 1);
          }}
          {...panResponder.panHandlers}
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
            {step.notes ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 }}>
                <FileText size={12} color={colors.textSubtle} />
                <Text style={[typography.tiny, { color: colors.textSubtle }]}>Instructions</Text>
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
    </Animated.View>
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
  const [editingStepKey, setEditingStepKey] = useState<string | null>(null);
  const [menuStepKey, setMenuStepKey] = useState<string | null>(null);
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

  const reorderStep = useCallback((from: number, to: number) => {
    setDraft((current) => {
      if (from === to) return current;
      const next = [...current.steps];
      const [moved] = next.splice(from, 1);
      next.splice(Math.max(0, Math.min(next.length, to)), 0, moved);
      return { ...current, steps: next };
    });
  }, []);

  const openNewStep = () => {
    setMenuStepKey(null);
    setEditingStepKey('new');
  };

  const refreshImageUris = () => {
    getAttachmentUriMap()
      .then(setImageUris)
      .catch(() => undefined);
  };

  const editingStep =
    editingStepKey && editingStepKey !== 'new'
      ? (draft.steps.find((step) => step.key === editingStepKey) ?? null)
      : null;
  const menuStepIndex = draft.steps.findIndex((step) => step.key === menuStepKey);
  const menuStep = menuStepIndex >= 0 ? draft.steps[menuStepIndex] : null;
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
    const payload: TemplateDraft = {
      title,
      categoryId: draft.categoryId,
      coverAsset: draft.customImageId ? null : draft.coverAsset,
      customImageId: draft.customImageId,
      description: draft.description.trim(),
      steps: draft.steps.map<StepDraft>((step) => ({
        id: step.id,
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
                draft.steps.map((step, index) => (
                  <EditorStepRow
                    key={step.key}
                    step={step}
                    index={index}
                    total={draft.steps.length}
                    customUri={
                      step.customImageId ? (imageUris[step.customImageId] ?? null) : null
                    }
                    onEdit={() => {
                      setMenuStepKey(null);
                      setEditingStepKey(step.key);
                    }}
                    onMenu={() => setMenuStepKey(step.key)}
                    onReorder={reorderStep}
                  />
                ))
              )}

              <Button
                label="Add Step"
                icon={Plus}
                variant="secondary"
                onPress={openNewStep}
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
        visible={editingStepKey !== null}
        title={editingStepKey === 'new' ? 'Add step' : 'Edit step'}
        contextNote="Steps are copied into new tasks. Later template edits do not change tasks already in motion."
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
        submitLabel={editingStepKey === 'new' ? 'Add Step' : 'Save Step'}
        onClose={() => {
          setEditingStepKey(null);
          refreshImageUris();
        }}
        onSubmit={async (value) => {
          if (editingStepKey === 'new') {
            setDraft((current) => ({
              ...current,
              steps: [
                ...current.steps,
                {
                  key: newId(),
                  title: value.title,
                  notes: value.notes,
                  assetKey: value.assetKey,
                  customImageId: value.customImageId,
                },
              ],
            }));
          } else if (editingStepKey) {
            setDraft((current) => ({
              ...current,
              steps: current.steps.map((step) =>
                step.key === editingStepKey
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
        onClose={() => setMenuStepKey(null)}
        title={menuStep ? menuStep.title : 'Step'}>
        {menuStep ? (
          <View style={{ gap: spacing.sm, paddingBottom: spacing.sm }}>
            <Button
              label="Edit Step"
              variant="secondary"
              onPress={() => {
                setEditingStepKey(menuStep.key);
                setMenuStepKey(null);
              }}
            />
            <Button
              label="Move Step Up"
              variant="secondary"
              disabled={menuStepIndex <= 0}
              onPress={() => {
                reorderStep(menuStepIndex, menuStepIndex - 1);
                setMenuStepKey(null);
              }}
            />
            <Button
              label="Move Step Down"
              variant="secondary"
              disabled={menuStepIndex < 0 || menuStepIndex >= draft.steps.length - 1}
              onPress={() => {
                reorderStep(menuStepIndex, menuStepIndex + 1);
                setMenuStepKey(null);
              }}
            />
            <Button
              label="Remove Step"
              variant="danger"
              onPress={() => {
                setDraft((current) => ({
                  ...current,
                  steps: current.steps.filter((step) => step.key !== menuStep.key),
                }));
                setMenuStepKey(null);
                showToast('Step removed — save to apply');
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
