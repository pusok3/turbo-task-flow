import { useRouter } from 'expo-router';
import { Pencil, Plus, Trash2 } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useToast } from '@/components/ToastProvider';
import { useDialog } from '@/components/DialogProvider';
import {
  AppTextInput,
  BottomSheet,
  Button,
  Card,
  EmptyState,
  FieldLabel,
  HelperText,
  IconButton,
  InlineNotice,
  LoadingBlock,
  Screen,
  ScreenHeader,
} from '@/components/ui';
import { listCategories, listTemplatesWithSteps } from '@/db/queries';
import type { Category } from '@/domain/models';
import { useLiveData } from '@/hooks/useLiveData';
import {
  actionCreateCategory,
  actionDeleteCategory,
  actionRenameCategory,
} from '@/state/dataActions';
import { useTheme } from '@/theme/ThemeProvider';

type CategoryWithUsage = Category & { usage: number; templateNames: string[] };

type CategoriesData = { categories: CategoryWithUsage[] };

const EMPTY: CategoriesData = { categories: [] };

type EditorState = { mode: 'new' } | { mode: 'edit'; category: CategoryWithUsage } | null;

export default function CategoriesScreen() {
  const router = useRouter();
  const { colors, spacing, typography, radii } = useTheme();
  const insets = useSafeAreaInsets();
  const { showToast } = useToast();
  const { showDialog } = useDialog();
  const [editor, setEditor] = useState<EditorState>(null);
  const [label, setLabel] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const load = useCallback(async (): Promise<CategoriesData> => {
    const [categories, templates] = await Promise.all([
      listCategories(),
      listTemplatesWithSteps(),
    ]);
    return {
      categories: categories.map((category) => {
        const using = templates.filter((template) => template.categoryId === category.id);
        return {
          ...category,
          usage: using.length,
          templateNames: using.map((template) => template.title),
        };
      }),
    };
  }, []);
  const { data, loading, error, reload } = useLiveData(load, EMPTY);

  const openNew = () => {
    setLabel('');
    setFormError(null);
    setEditor({ mode: 'new' });
  };

  const openEdit = (category: CategoryWithUsage) => {
    setLabel(category.label);
    setFormError(null);
    setEditor({ mode: 'edit', category });
  };

  const handleSave = async () => {
    if (!editor || saving) return;
    const normalized = label.replace(/\s+/g, ' ').trim();
    if (!normalized) {
      setFormError('Give the category a name.');
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      if (editor.mode === 'new') {
        await actionCreateCategory(normalized);
        showToast(`Category “${normalized}” added`, 'success');
      } else {
        await actionRenameCategory(editor.category.id, normalized);
        showToast('Category renamed', 'success');
      }
      setEditor(null);
    } catch (saveError) {
      setFormError(
        saveError instanceof Error ? saveError.message : 'The category could not be saved.',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = (category: CategoryWithUsage) => {
    if (category.usage > 0) {
      showDialog({
        title: 'Category is in use',
        message: `${category.usage} template${category.usage === 1 ? '' : 's'} use “${category.label}”. Move or delete those templates first, then delete the category.`,
        confirmLabel: 'OK',
        hideCancel: true,
      }).catch(() => undefined);
      return;
    }
    showDialog({
      title: 'Delete this category?',
      message: `“${category.label}” will be removed from the category list.`,
      confirmLabel: 'Delete',
      destructive: true,
    })
      .then((confirmed) => {
        if (!confirmed) return;
        return actionDeleteCategory(category.id)
          .then(() => showToast('Category deleted', 'success'))
          .catch((deleteError) => {
            showToast(
              deleteError instanceof Error
                ? deleteError.message
                : 'The category could not be deleted.',
              'danger',
            );
          });
      })
      .catch(() => undefined);
  };

  return (
    <Screen>
      <ScreenHeader
        title="Categories"
        subtitle="Rename, add or remove the filters used by templates."
        onBack={() => router.back()}
        right={<IconButton icon={Plus} label="Add category" onPress={openNew} background="surface" />}
      />
      {loading ? (
        <LoadingBlock label="Loading categories…" />
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{
            paddingHorizontal: spacing.lg,
            paddingBottom: insets.bottom + 32,
          }}>
          {error ? (
            <View style={{ gap: spacing.sm, marginBottom: spacing.md }}>
              <InlineNotice tone="danger">{error}</InlineNotice>
              <Button
                label="Try again"
                variant="secondary"
                compact
                onPress={() => {
                  reload().catch(() => undefined);
                }}
              />
            </View>
          ) : null}

          {data.categories.length === 0 ? (
            <EmptyState
              artKey="folder"
              title="No categories yet"
              body="Categories keep your template library easy to filter. Add one here, then use it on any template."
              actionLabel="Add Category"
              onAction={openNew}
            />
          ) : (
            <View style={{ gap: spacing.sm }}>
              {data.categories.map((category) => (
                <Card
                  key={category.id}
                  style={{ padding: spacing.md, borderRadius: radii.md }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
                    <View style={{ flex: 1 }}>
                      <Text style={[typography.bodyStrong, { color: colors.text }]}>
                        {category.label}
                      </Text>
                      <HelperText style={{ marginTop: 2 }}>
                        {category.usage === 0
                          ? 'Unused — safe to delete'
                          : `${category.usage} template${category.usage === 1 ? '' : 's'}: ${category.templateNames.slice(0, 2).join(', ')}${category.usage > 2 ? '…' : ''}`}
                      </HelperText>
                    </View>
                    <IconButton
                      icon={Pencil}
                      label={`Rename ${category.label}`}
                      onPress={() => openEdit(category)}
                      color={colors.textMuted}
                    />
                    <IconButton
                      icon={Trash2}
                      label={`Delete ${category.label}`}
                      onPress={() => handleDelete(category)}
                      color={category.usage > 0 ? colors.textSubtle : colors.danger}
                    />
                  </View>
                </Card>
              ))}
              <Button
                label="Add Category"
                icon={Plus}
                variant="secondary"
                onPress={openNew}
                style={{ marginTop: spacing.sm }}
              />
              <HelperText style={{ marginTop: spacing.xs }}>
                Categories can be deleted only when no template is using them. Deleting one never
                changes existing task history.
              </HelperText>
            </View>
          )}
        </ScrollView>
      )}

      <BottomSheet
        visible={editor !== null}
        onClose={() => {
          if (!saving) setEditor(null);
        }}
        title={editor?.mode === 'edit' ? 'Rename category' : 'Add category'}
        footer={
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Button
              label="Cancel"
              variant="secondary"
              onPress={() => setEditor(null)}
              disabled={saving}
              style={{ flex: 1 }}
            />
            <Button
              label={editor?.mode === 'edit' ? 'Save' : 'Add Category'}
              onPress={() => {
                handleSave().catch(() => undefined);
              }}
              loading={saving}
              disabled={!label.trim()}
              style={{ flex: 1.2 }}
            />
          </View>
        }>
        <View style={{ gap: spacing.sm }}>
          <FieldLabel>Category name</FieldLabel>
          <AppTextInput
            value={label}
            onChangeText={setLabel}
            placeholder="e.g. Woodworking"
            accessibilityLabel="Category name"
            maxLength={60}
            autoFocus
            returnKeyType="done"
            onSubmitEditing={() => {
              handleSave().catch(() => undefined);
            }}
          />
          {formError ? <InlineNotice tone="danger">{formError}</InlineNotice> : null}
          <HelperText>
            Renaming a category changes its label everywhere. Existing task snapshots keep their
            saved text.
          </HelperText>
        </View>
      </BottomSheet>
    </Screen>
  );
}
