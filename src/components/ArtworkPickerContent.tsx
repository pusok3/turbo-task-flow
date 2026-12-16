import { CircleDashed, ImagePlus } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { PICKABLE_ART_KEYS, artLabel } from '@/assets/art';
import { Artwork } from '@/components/Artwork';
import { useToast } from '@/components/ToastProvider';
import { HelperText, InlineNotice } from '@/components/ui';
import type { Attachment } from '@/domain/models';
import { pickPhotoAttachment } from '@/lib/attachments';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * Content-only artwork chooser. It is embedded in a BottomSheet so the step
 * editor and template editor can reuse the same chooser without nested modals.
 */
export function ArtworkPickerContent({
  selectedAssetKey,
  selectedCustomId,
  imageUris,
  onSelectBuiltIn,
  onSelectGeneric,
  onPhotoPicked,
  compact,
  genericLabel = 'Generic icon',
  genericArtKey = null,
}: {
  selectedAssetKey: string | null;
  selectedCustomId: string | null;
  imageUris: Record<string, string>;
  onSelectBuiltIn: (key: string) => void;
  onSelectGeneric: () => void;
  onPhotoPicked: (attachment: Attachment) => void;
  compact?: boolean;
  /** Label for the no-image fallback; task images call this the default image. */
  genericLabel?: string;
  /** Optional built-in illustration shown for the no-image fallback. */
  genericArtKey?: string | null;
}) {
  const { colors, radii, spacing, typography } = useTheme();
  const { showToast } = useToast();
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selectedCustomUri = selectedCustomId ? imageUris[selectedCustomId] : null;

  const pickPhoto = async () => {
    if (picking) return;
    setPicking(true);
    setError(null);
    try {
      const attachment = await pickPhotoAttachment();
      if (attachment) {
        onPhotoPicked(attachment);
        showToast('Photo added to this artwork', 'success');
      }
    } catch (pickError) {
      const message =
        pickError instanceof Error ? pickError.message : 'That photo could not be added.';
      setError(message);
      showToast(message, 'danger');
    } finally {
      setPicking(false);
    }
  };

  return (
    <View style={{ gap: spacing.md }}>
      {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
      <HelperText>
        Pick any supplied illustration, use a generic mark, or choose a compressed photo from
        this phone. Built-in artwork works fully offline.
      </HelperText>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Choose a photo from this phone"
          accessibilityState={{ disabled: picking }}
          onPress={() => {
            pickPhoto().catch(() => undefined);
          }}
          disabled={picking}
          style={({ pressed }) => [
            styles.option,
            {
              minWidth: compact ? 112 : 132,
              flexGrow: 1,
              backgroundColor: selectedCustomId ? colors.accentSoft : colors.surfaceMuted,
              borderColor: selectedCustomId ? colors.accent : colors.border,
              borderRadius: radii.md,
              opacity: pressed ? 0.8 : 1,
            },
          ]}>
          <View
            style={{
              width: 66,
              height: 66,
              borderRadius: 12,
              overflow: 'hidden',
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: colors.surfaceStrong,
            }}>
            {selectedCustomUri ? (
              <Artwork customUri={selectedCustomUri} size={66} rounded={12} background="none" />
            ) : picking ? (
              <ActivityIndicator color={colors.text} />
            ) : (
              <ImagePlus size={28} color={colors.text} strokeWidth={1.7} />
            )}
          </View>
          <Text style={[typography.smallStrong, { color: colors.text, textAlign: 'center' }]}>
            {picking ? 'Opening photos…' : 'Photo from phone'}
          </Text>
          <Text style={[typography.tiny, { color: colors.textMuted, textAlign: 'center' }]}>
            Compressed copy
          </Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Use ${genericLabel.toLowerCase()}`}
          accessibilityState={{ selected: !selectedAssetKey && !selectedCustomId }}
          onPress={onSelectGeneric}
          style={({ pressed }) => [
            styles.option,
            {
              minWidth: compact ? 112 : 132,
              flexGrow: 1,
              backgroundColor:
                !selectedAssetKey && !selectedCustomId ? colors.accentSoft : colors.surfaceMuted,
              borderColor:
                !selectedAssetKey && !selectedCustomId ? colors.accent : colors.border,
              borderRadius: radii.md,
              opacity: pressed ? 0.8 : 1,
            },
          ]}>
          <View
            style={{
              width: 66,
              height: 66,
              borderRadius: 12,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: colors.surfaceStrong,
            }}>
            {genericArtKey ? (
              <Artwork
                assetKey={genericArtKey}
                size={66}
                rounded={12}
                background="none"
              />
            ) : (
              <CircleDashed size={30} color={colors.textMuted} strokeWidth={1.7} />
            )}
          </View>
          <Text style={[typography.smallStrong, { color: colors.text, textAlign: 'center' }]}>
            {genericLabel}
          </Text>
          <Text style={[typography.tiny, { color: colors.textMuted, textAlign: 'center' }]}>
            {genericLabel === 'Generic icon' ? 'No artwork needed' : 'No image supplied'}
          </Text>
        </Pressable>
      </View>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
        {PICKABLE_ART_KEYS.map((key) => {
          const selected = selectedAssetKey === key && !selectedCustomId;
          return (
            <Pressable
              key={key}
              accessibilityRole="button"
              accessibilityLabel={`Use ${artLabel(key)} illustration`}
              accessibilityState={{ selected }}
              onPress={() => onSelectBuiltIn(key)}
              style={({ pressed }) => [
                styles.artOption,
                {
                  backgroundColor: selected ? colors.accentSoft : colors.surfaceMuted,
                  borderColor: selected ? colors.accent : colors.border,
                  borderRadius: radii.md,
                  opacity: pressed ? 0.78 : 1,
                },
              ]}>
              <Artwork
                assetKey={key}
                size={62}
                rounded={10}
                background="none"
              />
              <Text
                style={[typography.tiny, { color: colors.text, textAlign: 'center' }]}
                numberOfLines={2}>
                {artLabel(key)}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <HelperText>
        {selectedCustomId
          ? 'Custom photo selected. It syncs as an attachment before records that reference it.'
          : selectedAssetKey
            ? 'Built-in illustration selected. Only its key is stored in Drive.'
            : `${genericLabel} selected.`}
      </HelperText>
    </View>
  );
}

const styles = StyleSheet.create({
  option: {
    minHeight: 132,
    borderWidth: 1.5,
    padding: 10,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    flexBasis: 130,
  },
  artOption: {
    borderWidth: 1.5,
    paddingHorizontal: 6,
    paddingVertical: 8,
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 6,
    flexBasis: '30%',
    flexGrow: 1,
    minWidth: 88,
    minHeight: 106,
  },
});
