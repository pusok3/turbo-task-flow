import { X } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Animated, Easing, Image, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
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
  const [rendered, setRendered] = useState(visible);
  const [backdropOpacity] = useState(() => new Animated.Value(0));
  const [translateY] = useState(() => new Animated.Value(28));
  const [contentOpacity] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (visible) setRendered(true);
  }, [visible]);

  useEffect(() => {
    if (!rendered) return;
    if (visible) {
      backdropOpacity.setValue(0);
      translateY.setValue(28);
      contentOpacity.setValue(0);
      Animated.parallel([
        Animated.timing(backdropOpacity, {
          toValue: 1,
          duration: 220,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(translateY, {
          toValue: 0,
          duration: 280,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(contentOpacity, {
          toValue: 1,
          duration: 180,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
      ]).start();
    } else {
      Animated.parallel([
        Animated.timing(backdropOpacity, {
          toValue: 0,
          duration: 180,
          easing: Easing.in(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(translateY, {
          toValue: 28,
          duration: 220,
          easing: Easing.in(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(contentOpacity, {
          toValue: 0,
          duration: 140,
          easing: Easing.in(Easing.quad),
          useNativeDriver: true,
        }),
      ]).start(({ finished }) => {
        if (finished) setRendered(false);
      });
    }
    return () => {
      backdropOpacity.stopAnimation();
      translateY.stopAnimation();
      contentOpacity.stopAnimation();
    };
  }, [backdropOpacity, contentOpacity, rendered, translateY, visible]);

  const builtIn = stickerSource(assetKey);
  const source = customUri ? { uri: customUri } : builtIn;
  return (
    <Modal
      visible={rendered}
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={onClose}>
      <View style={styles.root}>
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { backgroundColor: '#0A0A0A', opacity: backdropOpacity }]}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close image preview"
          style={StyleSheet.absoluteFill}
          onPress={onClose}
        />
        <Animated.View
          pointerEvents="box-none"
          style={{ flex: 1, opacity: contentOpacity, transform: [{ translateY }] }}>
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
        </Animated.View>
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
