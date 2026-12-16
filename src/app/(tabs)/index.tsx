import { useRouter } from 'expo-router';
import { Plus, Settings } from 'lucide-react-native';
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
  SectionLabel,
  Wordmark,
} from '@/components/ui';
import { getAttachmentUriMap, listActiveTasks, listCategories } from '@/db/queries';
import type { TaskWithSteps } from '@/domain/models';
import { useLiveData } from '@/hooks/useLiveData';
import { useTheme } from '@/theme/ThemeProvider';

type TasksData = {
  tasks: TaskWithSteps[];
  categories: { id: string; label: string }[];
  imageUris: Record<string, string>;
};

const EMPTY: TasksData = { tasks: [], categories: [], imageUris: {} };

export default function TasksScreen() {
  const router = useRouter();
  const { colors, spacing, typography } = useTheme();
  const [query, setQuery] = useState('');
  const [categoryId, setCategoryId] = useState<string | null>(null);

  const load = useCallback(async (): Promise<TasksData> => {
    const [tasks, categories, imageUris] = await Promise.all([
      listActiveTasks(),
      listCategories(),
      getAttachmentUriMap(),
    ]);
    return {
      tasks,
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

  const clearFilters = () => {
    setQuery('');
    setCategoryId(null);
  };
  const openTemplates = () => router.navigate('/(tabs)/templates');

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
          testID="open-settings"
        />
      </View>

      {loading ? (
        <LoadingBlock label="Loading tasks…" />
      ) : (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: 120 }}>
          <View style={{ paddingHorizontal: spacing.lg, marginTop: spacing.md }}>
            <SearchField
              value={query}
              onChangeText={setQuery}
              placeholder="Search tasks…"
              accessibilityLabel="Search active tasks"
              testID="tasks-search"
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

          {data.tasks.length === 0 ? (
            <EmptyState
              artKey="clapperboard"
              title="No tasks in motion"
              body="Pick a template, give the project a name, and start checking off steps. You can run several tasks at once."
              actionLabel="Start a Task"
              onAction={openTemplates}
            />
          ) : (
            <>
              <View style={{ paddingHorizontal: spacing.lg, marginTop: spacing.md }}>
                <Button
                  label="Start a Task"
                  icon={Plus}
                  onPress={openTemplates}
                  testID="start-task"
                />
              </View>
              <View style={{ paddingHorizontal: spacing.lg, marginTop: spacing.xl }}>
                <SectionLabel
                  right={
                    <Text style={[typography.tiny, { color: colors.textSubtle }]}>
                      {visible.length} shown
                    </Text>
                  }>
                  IN PROGRESS
                </SectionLabel>
                {visible.length === 0 ? (
                  <View
                    style={[
                      styles.noMatches,
                      { borderColor: colors.border, backgroundColor: colors.surface },
                    ]}>
                    <Text style={[typography.bodyStrong, { color: colors.text }]}>
                      No tasks match those filters.
                    </Text>
                    <Text style={[typography.small, { color: colors.textMuted }]}>
                      Try a different search or category.
                    </Text>
                    <Button
                      label="Clear filters"
                      variant="secondary"
                      compact
                      onPress={clearFilters}
                      style={{ marginTop: spacing.sm }}
                    />
                  </View>
                ) : (
                  visible.map((task) => (
                    <TaskCard
                      key={task.id}
                      task={task}
                      coverUri={
                        task.customImageId ? (data.imageUris[task.customImageId] ?? null) : null
                      }
                      mode="active"
                      onPress={() => router.push(`/task/${task.id}`)}
                    />
                  ))
                )}
              </View>
            </>
          )}
        </ScrollView>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  noMatches: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    padding: 18,
    alignItems: 'center',
    gap: 6,
  },
});
