import { useRouter } from 'expo-router';
import { Plus, Settings, Tags } from 'lucide-react-native';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { CategoryChips } from '@/components/CategoryChips';
import { SyncStatusBadge } from '@/components/SyncStatusBadge';
import { TemplateCard } from '@/components/TemplateCard';
import {
  Button,
  EmptyState,
  IconButton,
  InlineNotice,
  LoadingBlock,
  Screen,
  SearchField,
  Wordmark,
} from '@/components/ui';
import { getAttachmentUriMap, listCategories, listTemplatesWithSteps } from '@/db/queries';
import type { TemplateWithSteps } from '@/domain/models';
import { useLiveData } from '@/hooks/useLiveData';
import { useTheme } from '@/theme/ThemeProvider';

type TemplatesData = {
  templates: TemplateWithSteps[];
  categories: { id: string; label: string }[];
  imageUris: Record<string, string>;
};

const EMPTY: TemplatesData = { templates: [], categories: [], imageUris: {} };

export default function TemplatesScreen() {
  const router = useRouter();
  const { colors, spacing, typography, radii } = useTheme();
  const { width } = useWindowDimensions();
  const [query, setQuery] = useState('');
  const [categoryId, setCategoryId] = useState<string | null>(null);

  const load = useCallback(async (): Promise<TemplatesData> => {
    const [templates, categories, imageUris] = await Promise.all([
      listTemplatesWithSteps(),
      listCategories(),
      getAttachmentUriMap(),
    ]);
    return {
      templates,
      categories: categories.map((category) => ({ id: category.id, label: category.label })),
      imageUris,
    };
  }, []);
  const { data, loading, error, reload } = useLiveData(load, EMPTY);

  const categoryLabels = useMemo(() => {
    const map: Record<string, string> = {};
    for (const category of data.categories) map[category.id] = category.label;
    return map;
  }, [data.categories]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return data.templates.filter((template) => {
      if (categoryId && template.categoryId !== categoryId) return false;
      if (!needle) return true;
      return (
        template.title.toLowerCase().includes(needle) ||
        template.description.toLowerCase().includes(needle) ||
        (categoryLabels[template.categoryId] ?? '').toLowerCase().includes(needle)
      );
    });
  }, [categoryId, categoryLabels, data.templates, query]);

  const hasFilters = Boolean(query.trim() || categoryId);
  const cardWidth = Math.max(140, (width - spacing.lg * 2 - spacing.md) / 2);
  const clearFilters = () => {
    setQuery('');
    setCategoryId(null);
  };
  const openEditor = (id?: string) =>
    router.push(id ? `/template/editor?id=${id}` : '/template/editor');

  return (
    <Screen>
      <View
        style={{
          paddingHorizontal: spacing.lg,
          paddingTop: spacing.sm,
          flexDirection: 'row',
          alignItems: 'flex-start',
        }}>
        <View style={{ flex: 1 }}>
          <Wordmark />
          <View style={{ marginTop: spacing.sm }}>
            <SyncStatusBadge />
          </View>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 }}>
          <IconButton
            icon={Tags}
            label="Manage categories"
            onPress={() => router.push('/categories')}
            background="surface"
          />
          <IconButton
            icon={Settings}
            label="Open settings"
            onPress={() => router.push('/settings')}
            background="surface"
          />
        </View>
      </View>

      {loading ? (
        <LoadingBlock label="Loading templates…" />
      ) : (
        <View style={{ flex: 1 }}>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ paddingBottom: 120 }}>
            <View style={{ paddingHorizontal: spacing.lg, marginTop: spacing.md }}>
              <Text style={[typography.display, { color: colors.text }]}>TEMPLATE LIBRARY</Text>
              <Text style={[typography.small, { color: colors.textMuted, marginTop: 2 }]}>
                Reusable workflows. Start a fresh checklist whenever you need one.
              </Text>
            </View>
            <View style={{ paddingHorizontal: spacing.lg, marginTop: spacing.md }}>
              <SearchField
                value={query}
                onChangeText={setQuery}
                placeholder="Search templates…"
                accessibilityLabel="Search templates"
                testID="templates-search"
              />
            </View>
            <View style={{ marginTop: spacing.md }}>
              <CategoryChips
                categories={data.categories}
                selectedId={categoryId}
                onSelect={setCategoryId}
              />
            </View>

            {error ? (
              <View style={{ paddingHorizontal: spacing.lg, marginTop: spacing.md, gap: spacing.sm }}>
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

            {data.templates.length === 0 ? (
              <EmptyState
                artKey="sewing-machine"
                title="Build your first template"
                body="A template is your repeatable workflow: the right steps in the right order, saved once and ready to launch."
                actionLabel="Create Template"
                onAction={() => openEditor()}
              />
            ) : visible.length === 0 ? (
              <View
                style={{
                  marginHorizontal: spacing.lg,
                  marginTop: spacing.xl,
                  borderRadius: radii.lg,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: colors.border,
                  backgroundColor: colors.surface,
                  padding: spacing.lg,
                  alignItems: 'center',
                  gap: spacing.sm,
                }}>
                <Text style={[typography.bodyStrong, { color: colors.text }]}>
                  No templates match.
                </Text>
                <Button
                  label="Clear filters"
                  variant="secondary"
                  compact
                  onPress={clearFilters}
                />
              </View>
            ) : (
              <View
                style={{
                  paddingHorizontal: spacing.lg,
                  marginTop: spacing.lg,
                  flexDirection: 'row',
                  flexWrap: 'wrap',
                  gap: spacing.md,
                }}>
                {visible.map((template) => (
                  <TemplateCard
                    key={template.id}
                    template={template}
                    categoryLabel={categoryLabels[template.categoryId] ?? 'Other'}
                    coverUri={
                      template.customImageId
                        ? (data.imageUris[template.customImageId] ?? null)
                        : null
                    }
                    width={cardWidth}
                    onPress={() => router.push(`/template/${template.id}`)}
                  />
                ))}
              </View>
            )}

            {hasFilters && visible.length > 0 ? (
              <View style={{ paddingHorizontal: spacing.lg, marginTop: spacing.md }}>
                <Button
                  label="Clear filters"
                  variant="ghost"
                  compact
                  onPress={clearFilters}
                />
              </View>
            ) : null}
          </ScrollView>

          {data.templates.length > 0 ? (
            <Pressable
              testID="new-template-fab"
              accessibilityRole="button"
              accessibilityLabel="Create a new template"
              onPress={() => openEditor()}
              android_ripple={{ color: 'rgba(0,0,0,0.16)', borderless: true, radius: 32 }}
              style={({ pressed }) => [
                styles.fab,
                {
                  backgroundColor: colors.accent,
                  borderRadius: 32,
                  opacity: pressed ? 0.85 : 1,
                  shadowColor: '#000',
                  shadowOpacity: 0.3,
                  shadowRadius: 8,
                  shadowOffset: { width: 0, height: 3 },
                  elevation: 7,
                },
              ]}>
              <Plus size={28} color={colors.onAccent} strokeWidth={2.4} />
            </Pressable>
          ) : null}
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  fab: {
    position: 'absolute',
    right: 18,
    bottom: 20,
    width: 58,
    height: 58,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
