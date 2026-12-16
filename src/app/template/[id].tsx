import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  ChevronLeft,
  Copy,
  MoreHorizontal,
  Pencil,
  Play,
  Tag,
  Trash2,
} from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Artwork } from '@/components/Artwork';
import { useDialog } from '@/components/DialogProvider';
import { ImagePreviewModal } from '@/components/ImagePreviewModal';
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
  Screen,
  SectionLabel,
  TagLabel,
  TapeAccent,
} from '@/components/ui';
import { getAttachmentUriMap, getCategory, getTemplateWithSteps } from '@/db/queries';
import { buildTemplateStepTree } from '@/domain/checklistTree';
import type { TemplateWithSteps } from '@/domain/models';
import { STARTER_TEMPLATES } from '@/domain/starters';
import { useLiveData } from '@/hooks/useLiveData';
import {
  actionDeleteTemplate,
  actionDuplicateTemplate,
  actionStartTask,
} from '@/state/dataActions';
import { useTheme } from '@/theme/ThemeProvider';

type TemplateDetailData = {
  template: TemplateWithSteps | null;
  categoryLabel: string;
  imageUris: Record<string, string>;
};

const EMPTY: TemplateDetailData = { template: null, categoryLabel: 'Other', imageUris: {} };

export default function TemplateDetailScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const id = Array.isArray(params.id) ? params.id[0] : (params.id ?? '');
  const { colors, spacing, typography, radii } = useTheme();
  const { showToast } = useToast();
  const { showDialog } = useDialog();
  const [menuVisible, setMenuVisible] = useState(false);
  const [startVisible, setStartVisible] = useState(false);
  const [projectTitle, setProjectTitle] = useState('');
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [previewStep, setPreviewStep] = useState<{
    title: string;
    assetKey: string | null;
    customImageId: string | null;
    notes: string;
    index: number;
  } | null>(null);

  const load = useCallback(async (): Promise<TemplateDetailData> => {
    if (!id) return EMPTY;
    const [template, imageUris] = await Promise.all([
      getTemplateWithSteps(id),
      getAttachmentUriMap(),
    ]);
    const category = template ? await getCategory(template.categoryId) : null;
    return { template, categoryLabel: category?.label ?? 'Other', imageUris };
  }, [id]);
  const { data, loading, error } = useLiveData(load, EMPTY, id);
  const template = data.template;
  const isStarter = useMemo(
    () => STARTER_TEMPLATES.some((starter) => starter.id === id),
    [id],
  );
  const stepTree = useMemo(
    () => (template ? buildTemplateStepTree(template.steps) : null),
    [template],
  );

  useEffect(() => {
    if (startVisible && template) {
      setProjectTitle(template.title);
      setStartError(null);
    }
  }, [startVisible, template]);

  const coverUri = template?.customImageId
    ? (data.imageUris[template.customImageId] ?? null)
    : null;

  const handleDuplicate = async () => {
    if (!template) return;
    setMenuVisible(false);
    try {
      const copyId = await actionDuplicateTemplate(template.id);
      showToast('Template duplicated', 'success');
      router.push(`/template/${copyId}`);
    } catch (duplicateError) {
      showToast(
        duplicateError instanceof Error ? duplicateError.message : 'The template could not be duplicated.',
        'danger',
      );
    }
  };

  const handleDelete = () => {
    if (!template) return;
    setMenuVisible(false);
    showDialog({
      title: 'Delete this template?',
      message:
        'Existing tasks and history that came from this template stay intact. The template and its steps will be removed from your library.',
      confirmLabel: 'Delete',
      destructive: true,
    })
      .then((confirmed) => {
        if (!confirmed) return;
        return actionDeleteTemplate(template.id)
          .then(() => {
            showToast('Template deleted', 'success');
            router.back();
          })
          .catch((deleteError) => {
            showToast(
              deleteError instanceof Error ? deleteError.message : 'The template could not be deleted.',
              'danger',
            );
          });
      })
      .catch(() => undefined);
  };

  const handleStart = async () => {
    if (!template || starting) return;
    const title = projectTitle.replace(/\s+/g, ' ').trim();
    if (!title) {
      setStartError('Give this project a title first.');
      return;
    }
    setStarting(true);
    setStartError(null);
    try {
      const taskId = await actionStartTask(template.id, title);
      setStartVisible(false);
      showToast('Task started — every step is unchecked', 'success');
      router.push(`/task/${taskId}`);
    } catch (startTaskError) {
      setStartError(
        startTaskError instanceof Error ? startTaskError.message : 'The task could not be started.',
      );
    } finally {
      setStarting(false);
    }
  };

  return (
    <Screen>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: spacing.sm,
          paddingTop: spacing.xs,
        }}>
        <IconButton icon={ChevronLeft} label="Go back" onPress={() => router.back()} />
        <View style={{ flex: 1 }} />
        {template ? (
          <IconButton
            icon={MoreHorizontal}
            label="Template actions"
            onPress={() => setMenuVisible(true)}
            testID="template-actions"
          />
        ) : null}
      </View>

      {loading ? (
        <LoadingBlock label="Loading template…" />
      ) : error ? (
        <View style={{ padding: spacing.lg, gap: spacing.md }}>
          <InlineNotice tone="danger">{error}</InlineNotice>
        </View>
      ) : !template ? (
        <EmptyState
          artKey="clapperboard"
          title="Template not found"
          body="It may have been deleted on this device or on another synced device."
          actionLabel="Browse templates"
          onAction={() => router.replace('/(tabs)/templates')}
        />
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: 100 }}>
          <View style={{ paddingHorizontal: spacing.lg, paddingTop: spacing.sm }}>
            <View style={{ transform: [{ rotate: '-1deg' }] }}>
              <Artwork
                assetKey={template.coverAsset}
                customUri={coverUri}
                width="100%"
                height={208}
                rounded={20}
                background="muted"
              />
              <TapeAccent
                width={92}
                height={22}
                rotate="-7deg"
                style={{ position: 'absolute', top: -7, right: 26 }}
              />
              <View style={{ position: 'absolute', left: 12, bottom: -9 }}>
                <TagLabel label={isStarter ? 'Example template' : 'Template'} rotate="-4deg" />
              </View>
            </View>

            <Text
              accessibilityRole="header"
              style={[typography.display, { color: colors.text, marginTop: spacing.xl }]}>
              {template.title}
            </Text>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: spacing.sm,
                marginTop: spacing.sm,
              }}>
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                  backgroundColor: colors.surface,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: colors.border,
                  borderRadius: 999,
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                }}>
                <Tag size={14} color={colors.textMuted} />
                <Text style={[typography.smallStrong, { color: colors.text, fontSize: 13 }]}>
                  {data.categoryLabel}
                </Text>
              </View>
              <Text style={[typography.small, { color: colors.textMuted }]}>
                {template.steps.length} {template.steps.length === 1 ? 'step' : 'steps'}
              </Text>
            </View>

            {template.description ? (
              <Text style={[typography.body, { color: colors.textMuted, marginTop: spacing.md }]}>
                {template.description}
              </Text>
            ) : null}

            {isStarter ? (
              <InlineNotice tone="info" style={{ marginTop: spacing.md }}>
                This is an editable example, not a fixed rule. Change the steps, notes or imagery to
                fit how you work.
              </InlineNotice>
            ) : null}

            <Button
              label="Use This Template"
              icon={Play}
              onPress={() => setStartVisible(true)}
              style={{ marginTop: spacing.lg }}
              testID="use-template"
            />

            <View style={{ marginTop: spacing.xl }}>
              <SectionLabel>STEPS ({template.steps.length})</SectionLabel>
              {(stepTree?.rows ?? []).map(({ step, depth, childCount }, index) => {
                const stepUri = step.customImageId
                  ? (data.imageUris[step.customImageId] ?? null)
                  : null;
                return (
                  <Pressable
                    key={step.id}
                    accessibilityRole="button"
                    accessibilityLabel={`Step ${index + 1}: ${step.title}${step.notes ? '. Has instructions' : ''}`}
                    onPress={() =>
                      setPreviewStep({
                        title: step.title,
                        assetKey: step.assetKey,
                        customImageId: step.customImageId,
                        notes: step.notes,
                        index,
                      })
                    }
                    style={({ pressed }) => [
                      styles.stepRow,
                      {
                        backgroundColor: colors.surface,
                        borderColor: colors.border,
                        borderRadius: radii.md,
                        marginLeft: depth * 18,
                        opacity: pressed ? 0.82 : 1,
                      },
                    ]}>
                    <View
                      style={{
                        width: 24,
                        height: 24,
                        borderRadius: 6,
                        backgroundColor: colors.accent,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}>
                      <Text
                        style={[
                          typography.tiny,
                          { color: colors.onAccent, fontWeight: '900', fontSize: 12 },
                        ]}>
                        {index + 1}
                      </Text>
                    </View>
                    <Artwork
                      assetKey={step.assetKey}
                      customUri={stepUri}
                      size={46}
                      rounded={10}
                      background="muted"
                      decorative
                    />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text
                        style={[typography.smallStrong, { color: colors.text }]}
                        numberOfLines={2}>
                        {step.title}
                      </Text>
                      <Text
                        style={[typography.tiny, { color: colors.textSubtle, marginTop: 2 }]}
                        numberOfLines={1}>
                        {childCount > 0
                          ? `${childCount} ${childCount === 1 ? 'subtask' : 'subtasks'} · Tap to preview`
                          : step.notes
                            ? 'Tap to preview image and instructions'
                            : 'Tap to preview'}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>
            <HelperText style={{ marginTop: spacing.sm }}>
              Editing this template later will not change tasks that are already in motion.
            </HelperText>
          </View>
        </ScrollView>
      )}

      <BottomSheet
        visible={menuVisible}
        onClose={() => setMenuVisible(false)}
        title="Template actions">
        <View style={{ gap: spacing.sm, paddingBottom: spacing.sm }}>
          <Button
            label="Edit Template"
            icon={Pencil}
            variant="secondary"
            onPress={() => {
              setMenuVisible(false);
              if (template) router.push(`/template/editor?id=${template.id}`);
            }}
          />
          <Button
            label="Duplicate Template"
            icon={Copy}
            variant="secondary"
            onPress={() => {
              handleDuplicate().catch(() => undefined);
            }}
          />
          <Button label="Delete Template" icon={Trash2} variant="danger" onPress={handleDelete} />
        </View>
      </BottomSheet>

      <BottomSheet
        visible={startVisible}
        onClose={() => {
          if (!starting) setStartVisible(false);
        }}
        title="Start a project"
        footer={
          <Button
            label="Start Task"
            icon={Play}
            onPress={() => {
              handleStart().catch(() => undefined);
            }}
            loading={starting}
            disabled={!projectTitle.trim()}
            testID="confirm-start-task"
          />
        }>
        {template ? (
          <View style={{ gap: spacing.md }}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: spacing.md,
                backgroundColor: colors.surfaceMuted,
                borderRadius: radii.md,
                padding: spacing.md,
              }}>
              <Artwork
                assetKey={template.coverAsset}
                customUri={coverUri}
                size={58}
                rounded={10}
                background="surface"
              />
              <View style={{ flex: 1 }}>
                <Text style={[typography.smallStrong, { color: colors.text }]}>
                  {template.title}
                </Text>
                <Text style={[typography.tiny, { color: colors.textMuted, marginTop: 2 }]}>
                  {template.steps.length} steps will be copied into a fresh checklist.
                </Text>
              </View>
            </View>
            <View>
              <FieldLabel>Project title</FieldLabel>
              <AppTextInput
                value={projectTitle}
                onChangeText={setProjectTitle}
                placeholder="e.g. Y2K Video — Carhartt Jacket"
                accessibilityLabel="Project title"
                maxLength={120}
                autoFocus
                returnKeyType="done"
                onSubmitEditing={() => {
                  handleStart().catch(() => undefined);
                }}
              />
              <HelperText style={{ marginTop: 6 }}>
                Name this run so you can tell concurrent tasks apart. The template itself stays
                unchanged.
              </HelperText>
            </View>
            {startError ? <InlineNotice tone="danger">{startError}</InlineNotice> : null}
          </View>
        ) : null}
      </BottomSheet>

      <ImagePreviewModal
        visible={Boolean(previewStep)}
        onClose={() => setPreviewStep(null)}
        assetKey={previewStep?.assetKey}
        customUri={
          previewStep?.customImageId
            ? (data.imageUris[previewStep.customImageId] ?? null)
            : null
        }
        title={previewStep?.title ?? ''}
        caption={
          previewStep
            ? previewStep.notes ||
              `Step ${previewStep.index + 1}. Tap the checklist row later to expand instructions.`
            : undefined
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  stepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 10,
    marginBottom: 8,
  },
});
