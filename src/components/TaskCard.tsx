import { ArrowRight, PauseCircle } from 'lucide-react-native';
import { StyleSheet, Text, View } from 'react-native';

import { DEFAULT_TASK_IMAGE_ART_KEY } from '@/assets/art';
import { Artwork } from '@/components/Artwork';
import { Card, ProgressSegments, TagLabel } from '@/components/ui';
import type { TaskWithSteps } from '@/domain/models';
import { progressCount } from '@/domain/models';
import { formatDate, formatDateTime } from '@/lib/format';
import { useTheme } from '@/theme/ThemeProvider';

export function TaskCard({
  task,
  coverUri,
  onPress,
  mode,
}: {
  task: TaskWithSteps;
  coverUri: string | null;
  onPress: () => void;
  mode: 'active' | 'history';
}) {
  const { colors, spacing, typography } = useTheme();
  const progress = progressCount(task.steps);
  const allDone = progress.total > 0 && progress.checked === progress.total;
  const historyDate = task.completedAt ?? task.updatedAt;
  const accessibilityLabel = `${task.title}, ${task.sourceTemplateTitle}, ${progress.checked} of ${progress.total} steps${
    mode === 'history' ? `, ${task.status}` : ''
  }`;
  const dateLine =
    mode === 'history'
      ? task.status === 'archived'
        ? `Archived · ${formatDateTime(historyDate)}`
        : `Completed · ${formatDate(task.completedAt)}`
      : task.instanceNote ||
        (task.status === 'paused'
          ? 'Open to resume'
          : allDone
            ? 'All steps checked — ready to finish'
            : task.sourceTemplateTitle);

  return (
    <Card
      onPress={onPress}
      accessibilityLabel={accessibilityLabel}
      style={{ marginBottom: spacing.md }}>
      <View style={[styles.row, { padding: spacing.md, gap: spacing.md }]}>
        <View>
          <Artwork
            assetKey={task.coverAsset ?? DEFAULT_TASK_IMAGE_ART_KEY}
            customUri={coverUri}
            size={84}
            rounded={14}
            background="muted"
          />
          {mode === 'active' && task.status === 'paused' ? (
            <View style={styles.artBadge}>
              <TagLabel label="Paused" tone="ink" rotate="-4deg" />
            </View>
          ) : null}
        </View>
        <View style={{ flex: 1, gap: 5, minWidth: 0 }}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 6 }}>
            <Text
              style={[typography.cardTitle, { color: colors.text, flex: 1 }]}
              numberOfLines={2}>
              {task.title}
            </Text>
            {mode === 'active' && task.status === 'paused' ? (
              <PauseCircle size={18} color={colors.textSubtle} style={{ marginTop: 1 }} />
            ) : null}
          </View>
          <Text
            style={[typography.tiny, { color: colors.textMuted }]}
            numberOfLines={1}>
            {task.sourceTemplateTitle} · {task.categoryLabel}
          </Text>
          <ProgressSegments
            checked={progress.checked}
            total={progress.total}
            height={9}
            style={{ marginTop: 1 }}
          />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={[typography.label, { color: colors.text, flex: 1 }]}>
              {progress.checked}/{progress.total}
            </Text>
            <Text
              style={[
                typography.tiny,
                { color: mode === 'active' && allDone ? colors.accent : colors.textSubtle, flex: 2 },
              ]}
              numberOfLines={1}>
              {dateLine}
            </Text>
            <ArrowRight size={16} color={colors.textSubtle} />
          </View>
        </View>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  artBadge: {
    position: 'absolute',
    left: -4,
    bottom: -7,
  },
});
