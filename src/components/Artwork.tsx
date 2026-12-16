import { Image, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { CircleDashed, ImageOff, type LucideIcon } from 'lucide-react-native';

import { stickerSource } from '@/assets/art';
import { useTheme } from '@/theme/ThemeProvider';

type ArtworkProps = {
  assetKey?: string | null;
  customUri?: string | null;
  size?: number;
  width?: number | `${number}%`;
  height?: number;
  rounded?: number;
  background?: 'surface' | 'muted' | 'strong' | 'none';
  genericIcon?: LucideIcon;
  /** Use cover for user photos; stickers are always contained. */
  fit?: 'contain' | 'cover';
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  decorative?: boolean;
};

/**
 * Renders supplied built-in illustrations, an imported photo, or a native
 * generic mark. Built-ins are never regenerated or fetched from the network.
 */
export function Artwork({
  assetKey,
  customUri,
  size = 48,
  width,
  height,
  rounded = 10,
  background = 'muted',
  genericIcon: GenericIcon = CircleDashed,
  fit,
  style,
  accessibilityLabel,
  decorative = true,
}: ArtworkProps) {
  const { colors } = useTheme();
  const backgroundColor =
    background === 'none'
      ? 'transparent'
      : background === 'surface'
        ? colors.surface
        : background === 'strong'
          ? colors.surfaceStrong
          : colors.surfaceMuted;
  const source = customUri ? { uri: customUri } : stickerSource(assetKey);
  const resolvedFit = customUri ? (fit ?? 'cover') : 'contain';
  return (
    <View
      accessible={!decorative}
      accessibilityRole={decorative ? undefined : 'image'}
      accessibilityLabel={decorative ? undefined : accessibilityLabel}
      style={[
        styles.root,
        {
          width: width ?? size,
          height: height ?? size,
          borderRadius: rounded,
          backgroundColor,
        },
        style,
      ]}>
      {source ? (
        <Image source={source} style={styles.image} resizeMode={resolvedFit} />
      ) : (
        <GenericIcon size={Math.max(18, Math.round(size * 0.46))} color={colors.textSubtle} strokeWidth={1.7} />
      )}
    </View>
  );
}

/** Larger photo/illustration with a safe fallback if a custom file went missing. */
export function ArtworkOrFallback({
  assetKey,
  customUri,
  width,
  height,
  rounded = 16,
  style,
}: {
  assetKey?: string | null;
  customUri?: string | null;
  width?: number | `${number}%`;
  height: number;
  rounded?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  return (
    <View
      style={[
        styles.hero,
        {
          width: width ?? '100%',
          height,
          borderRadius: rounded,
          backgroundColor: colors.surfaceMuted,
        },
        style,
      ]}>
      {customUri ? (
        <Image source={{ uri: customUri }} style={styles.image} resizeMode="cover" />
      ) : stickerSource(assetKey) ? (
        <Image source={stickerSource(assetKey)!} style={styles.heroSticker} resizeMode="contain" />
      ) : (
        <View style={styles.fallback}>
          <ImageOff size={34} color={colors.textSubtle} strokeWidth={1.6} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  image: {
    width: '100%',
    height: '100%',
  },
  hero: {
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroSticker: {
    width: '78%',
    height: '86%',
  },
  fallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
