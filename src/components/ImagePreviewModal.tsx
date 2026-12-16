import { X } from 'lucide-react-native';
import { Image, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { stickerSource } from '@/assets/art';
import { IconButton } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * Full-screen preview when a user taps a step image. Controls are real native
 * buttons; custom photos and supplied illustrations render from local storage.
 */
export function ImagePreviewModal({
  visible,
  onClose,
  assetKey,
  customUri,
  title,
  caption,
}: {
  visible: boolean;
  onClose: () => void;
  assetKey?: string | null;
  customUri?: string | null;
  title: string;
  caption?: string;
}) {
  const { colors, typography, spacing } = useTheme();
  const insets = useSafeAreaInsets();
  const builtIn = stickerSource(assetKey);
  const source = customUri ? { uri: customUri } : builtIn;
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}>
      <View style={styles.root}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close image preview"
          style={[StyleSheet.absoluteFill, { backgroundColor: '#0A0A0A' }]}
          onPress={onClose}
        />
        <View style={{ paddingTop: insets.top + spacing.sm, paddingHorizontal: spacing.lg, flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
          <Text
            style={[typography.heading, { color: '#F5F2EB', flex: 1 }]}
            numberOfLines={2}
            accessibilityRole="header">
            {title}
          </Text>
          <IconButton icon={X} label="Close image preview" onPress={onClose} color="#F5F2EB" />
        </View>
        <View style={styles.imageWrap}>
          {source ? (
            <Image source={source} style={styles.image} resizeMode="contain" />
          ) : (
            <Text style={[typography.body, { color: '#B8B8B8', textAlign: 'center' }]}>
              This step uses a generic icon.
            </Text>
          )}
        </View>
        <View style={{ paddingHorizontal: spacing.xl, paddingBottom: insets.bottom + spacing.xl }}>
          {caption ? (
            <Text style={[typography.small, { color: '#B8B8B8', textAlign: 'center' }]}>
              {caption}
            </Text>
          ) : null}
          <Text style={[typography.tiny, { color: colors.textSubtle, textAlign: 'center', marginTop: 6 }]}>
            Tap anywhere to close
          </Text>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  imageWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  image: {
    width: '100%',
    height: '100%',
    maxWidth: 560,
  },
});
