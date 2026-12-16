import { ScrollView, StyleSheet, View } from 'react-native';

import { Chip } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';

export function CategoryChips({
  categories,
  selectedId,
  onSelect,
  allLabel = 'All',
  includeAll = true,
}: {
  categories: { id: string; label: string }[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  allLabel?: string;
  includeAll?: boolean;
}) {
  const { spacing } = useTheme();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{
        paddingHorizontal: spacing.lg,
        gap: spacing.sm,
        paddingVertical: 2,
      }}
      style={styles.scroll}>
      {includeAll ? (
        <Chip label={allLabel} selected={selectedId === null} onPress={() => onSelect(null)} />
      ) : null}
      {categories.map((category) => (
        <Chip
          key={category.id}
          label={category.label}
          selected={selectedId === category.id}
          onPress={() => onSelect(category.id)}
        />
      ))}
      <View style={{ width: spacing.lg }} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: {
    flexGrow: 0,
  },
});
