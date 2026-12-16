import { useRouter } from 'expo-router';
import { Settings } from 'lucide-react-native';
import { useCallback, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { CategoryChips } from '@/components/CategoryChips';
import { SyncStatusBadge } from '@/components/SyncStatusBadge';
import { TaskCard } from '@/components/TaskCard';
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
import { getAttachmentUriMap, listCategories, listHistoryTasks } from '@/db/queries';
import type { TaskWithSteps } from '@/domain/models';
import { useLiveData } from '@/hooks/useLiveData';
import { useTheme } from '@/theme/ThemeProvider';

type HistoryData = {
  tasks: TaskWithSteps[];
  categories: { id: string; label: string }[];
  imageUris: Record<string, string>;
};

const EMPTY: HistoryData = { tasks: [], categories: [], imageUris: {} };

export default function HistoryScreen() {
  const router = useRouter();
  const { colors, spacing, typography, radii } = useTheme();
  const [query, setQuery] = useState('');
  const [categoryId, setCategoryId] = useState<string | null>(null);

  const load = useCallback(async (): Promise<HistoryData> => {
    const [tasks, categories, imageUris] = await Promise.all([
      listHistoryTasks(),
      listCategories(),
      getAttachmentUriMap(),
    ]);
    const sorted = [...tasks].sort((left, right) => {
      const leftDate = left.completedAt ?? left.updatedAt;
      const rightDate = right.completedAt ?? right.updatedAt;
      return rightDate.localeCompare(leftDate);
    });
    return {
      tasks: sorted,
      categories: categories.map((category) => ({ id: category.id, label: category.label })),
      imageUris,
    };
  }, []);
  const { data, loading, error, reload } = useLiveData(load, EMPTY);

  const categoriesWithExtras = useMemo(() => {
    const known = new Set(data.categories.map((category) => category.id));
    const extra: { id: string; label: string }[] = [];
    for (const task of data.tasks) {
      if (!known.has(task.categoryId) && !extra.some((entry) => entry.id === task.categoryId)) {
        extra.push({ id: task.categoryId, label: task.categoryLabel });
      }
    }
    return [...data.categories, ...extra];
  }, [data.categories, data.tasks]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return data.tasks.filter((task) => {
      if (categoryId && task.categoryId !== categoryId) return false;
      if (!needle) return true;
      return (
        task.title.toLowerCase().includes(needle) ||
        task.sourceTemplateTitle.toLowerCase().includes(needle) ||
        task.categoryLabel.toLowerCase().includes(needle)
      );
    });
  }, [categoryId, data.tasks, query]);

  const hasFilters = Boolean(query.trim() || categoryId);
  const clearFilters = () => {
    setQuery('');
    setCategoryId(null);
  };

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
        <IconButton
          icon={Settings}
          label="Open settings"
          onPress={() => router.push('/settings')}
          background="surface"
          style={{ marginTop: 2 }}
        />
      </View>

      {loading ? (
        <LoadingBlock label="Loading history…" />
      ) : (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: 120 }}>
          <View style={{ paddingHorizontal: spacing.lg, marginTop: spacing.md }}>
            <Text style={[typography.display, { color: colors.text }]}>HISTORY</Text>
            <Text style={[typography.small, { color: colors.textMuted, marginTop: 2 }]}>
              Finished and archived tasks stay readable even if a template is deleted.
            </Text>
          </View>
          <View style={{ paddingHorizontal: spacing.lg, marginTop: spacing.md }}>
            <SearchField
              value={query}
              onChangeText={setQuery}
              placeholder="Search history…"
              accessibilityLabel="Search task history"
              testID="history-search"
            />
          </View>
          <View style={{ marginTop: spacing.md }}>
            <CategoryChips
              categories={categoriesWithExtras}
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

          <View style={{ paddingHorizontal: spacing.lg, marginTop: spacing.lg }}>
            {data.tasks.length === 0 ? (
              <EmptyState
                artKey="completion-crt"
                title="No finished tasks yet"
                body="Mark a task complete when all its steps are checked, or archive one. It will stay here as a readable record."
                actionLabel="Go to Tasks"
                onAction={() => router.navigate('/')}
              />
            ) : visible.length === 0 ? (
              <View
                style={{
                  borderRadius: radii.lg,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: colors.border,
                  backgroundColor: colors.surface,
                  padding: spacing.lg,
                  alignItems: 'center',
                  gap: spacing.sm,
                }}>
                <Text style={[typography.bodyStrong, { color: colors.text }]}>
                  Nothing matches those filters.
                </Text>
                <Button
                  label="Clear filters"
                  variant="secondary"
                  compact
                  onPress={clearFilters}
                />
              </View>
            ) : (
              <>
                <Text style={[typography.caption, { color: colors.textSubtle, marginBottom: spacing.md }]}>
                  {visible.length} {visible.length === 1 ? 'RECORD' : 'RECORDS'}
                  {hasFilters ? ' MATCHING' : ''}
                </Text>
                {visible.map((task) => (
                  <TaskCard
                    key={task.id}
                    task={task}
                    coverUri={
                      task.customImageId ? (data.imageUris[task.customImageId] ?? null) : null
                    }
                    mode="history"
                    onPress={() => router.push(`/task/${task.id}`)}
                  />
                ))}
              </>
            )}
          </View>
        </ScrollView>
      )}
    </Screen>
  );
}
