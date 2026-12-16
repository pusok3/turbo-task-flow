import { Text, View } from 'react-native';

import { Artwork } from '@/components/Artwork';
import { Card, TagLabel } from '@/components/ui';
import type { TemplateWithSteps } from '@/domain/models';
import { useTheme } from '@/theme/ThemeProvider';

export function TemplateCard({
  template,
  categoryLabel,
  coverUri,
  width,
  onPress,
}: {
  template: TemplateWithSteps;
  categoryLabel: string;
  coverUri: string | null;
  width: number;
  onPress: () => void;
}) {
  const { colors, spacing, typography } = useTheme();
  const coverHeight = Math.round(width * 0.7);
  return (
    <Card
      onPress={onPress}
      accessibilityLabel={`${template.title}, ${template.steps.length} steps, ${categoryLabel}`}
      style={{ width, overflow: 'hidden' }}>
      <View style={{ padding: 9 }}>
        <View style={{ position: 'relative' }}>
          <Artwork
            assetKey={template.coverAsset}
            customUri={coverUri}
            width={width - 18}
            height={coverHeight}
            rounded={12}
            background="muted"
          />
          <View style={{ position: 'absolute', left: 7, bottom: 7 }}>
            <TagLabel label={categoryLabel} tone="ink" rotate="-2deg" />
          </View>
        </View>
        <View style={{ paddingHorizontal: 3, paddingTop: spacing.sm, gap: 4 }}>
          <Text
            style={[typography.cardTitle, { color: colors.text, lineHeight: 20 }]}
            numberOfLines={2}>
            {template.title}
          </Text>
          <Text style={[typography.tiny, { color: colors.textMuted }]} numberOfLines={1}>
            {template.steps.length} {template.steps.length === 1 ? 'step' : 'steps'}
          </Text>
        </View>
      </View>
    </Card>
  );
}
