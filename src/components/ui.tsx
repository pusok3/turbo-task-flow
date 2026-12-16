import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  Info,
  Search,
  X,
  type LucideIcon,
} from 'lucide-react-native';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Dimensions,
  Easing,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { Artwork } from '@/components/Artwork';
import { useTheme } from '@/theme/ThemeProvider';

export function Screen({
  children,
  style,
  edges = ['top'],
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  edges?: ('top' | 'bottom' | 'left' | 'right')[];
}) {
  const { colors } = useTheme();
  return (
    <SafeAreaView
      edges={edges}
      style={[{ flex: 1, backgroundColor: colors.background }, style]}>
      {children}
    </SafeAreaView>
  );
}

export function ScreenHeader({
  title,
  subtitle,
  onBack,
  right,
  titleLines = 2,
}: {
  title: string;
  subtitle?: string;
  onBack?: () => void;
  right?: React.ReactNode;
  titleLines?: number;
}) {
  const { colors, spacing, typography } = useTheme();
  return (
    <View
      style={{
        paddingHorizontal: spacing.lg,
        paddingTop: spacing.sm,
        paddingBottom: spacing.md,
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.sm,
      }}>
      {onBack ? (
        <IconButton
          icon={ChevronLeft}
          label="Go back"
          onPress={onBack}
          style={{ marginLeft: -spacing.sm }}
        />
      ) : null}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          accessibilityRole="header"
          style={[typography.title, { color: colors.text, fontSize: 24, lineHeight: 27 }]}
          numberOfLines={titleLines}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={[typography.small, { color: colors.textMuted, marginTop: 2 }]} numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right}
    </View>
  );
}

export function Wordmark({ compact = false }: { compact?: boolean }) {
  const { colors, typography } = useTheme();
  const size = compact ? 26 : 32;
  return (
    <View accessible accessibilityRole="header" accessibilityLabel="Turbo Task Flow">
      <Text
        style={[
          typography.caption,
          { color: colors.textMuted, letterSpacing: 2.6, fontSize: 9, lineHeight: 11 },
        ]}>
        TURBO
      </Text>
      <Text
        style={[
          typography.wordmark,
          { color: colors.text, fontSize: size, lineHeight: size * 0.86, marginTop: 1 },
        ]}>
        TASK
      </Text>
      <Text
        style={[
          typography.wordmark,
          { color: colors.text, fontSize: size, lineHeight: size * 0.86 },
        ]}>
        FLOWS
      </Text>
      <View
        style={{
          position: 'absolute',
          right: -10,
          bottom: 1,
          width: 34,
          height: 5,
          borderRadius: 2,
          backgroundColor: colors.accent,
          transform: [{ rotate: '-52deg' }],
        }}
      />
    </View>
  );
}

export function IconButton({
  icon: Icon,
  label,
  onPress,
  size = 22,
  color,
  disabled,
  style,
  background = 'transparent',
  testID,
}: {
  icon: LucideIcon;
  label: string;
  onPress?: () => void;
  size?: number;
  color?: string;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  background?: 'transparent' | 'surface';
  testID?: string;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(disabled) }}
      onPress={onPress}
      disabled={disabled}
      hitSlop={4}
      android_ripple={{ color: colors.accentSoft, borderless: true, radius: 24 }}
      style={({ pressed }) => [
        styles.iconButton,
        {
          backgroundColor: background === 'surface' ? colors.surface : 'transparent',
          borderColor: background === 'surface' ? colors.border : 'transparent',
          opacity: disabled ? 0.35 : pressed ? 0.6 : 1,
        },
        style,
      ]}>
      <Icon size={size} color={color ?? colors.text} strokeWidth={1.9} />
    </Pressable>
  );
}

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'ink';

export function Button({
  label,
  onPress,
  icon: Icon,
  iconPosition = 'left',
  variant = 'primary',
  disabled,
  loading,
  style,
  testID,
  compact,
}: {
  label: string;
  onPress: () => void;
  icon?: LucideIcon;
  iconPosition?: 'left' | 'right';
  variant?: ButtonVariant;
  disabled?: boolean;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  compact?: boolean;
}) {
  const { colors, radii, typography } = useTheme();
  const isDisabled = disabled || loading;
  const backgroundColor =
    variant === 'primary'
      ? colors.accent
      : variant === 'danger'
        ? colors.dangerSurface
        : variant === 'secondary'
          ? colors.surface
          : variant === 'ink'
            ? '#1A1A18'
            : 'transparent';
  const foreground =
    variant === 'primary'
      ? colors.onAccent
      : variant === 'danger'
        ? colors.danger
        : variant === 'ink'
          ? colors.accent
          : variant === 'secondary'
            ? colors.text
            : colors.text;
  const borderColor =
    variant === 'secondary' ? colors.borderStrong : variant === 'ghost' ? 'transparent' : backgroundColor;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: isDisabled }}
      onPress={onPress}
      disabled={isDisabled}
      android_ripple={{
        color: variant === 'primary' ? 'rgba(0,0,0,0.14)' : 'rgba(255,255,255,0.12)',
      }}
      style={({ pressed }) => [
        styles.button,
        compact ? styles.buttonCompact : styles.buttonRegular,
        {
          backgroundColor,
          borderColor,
          borderRadius: radii.md,
          opacity: isDisabled ? 0.45 : pressed ? 0.84 : 1,
        },
        style,
      ]}>
      {loading ? (
        <ActivityIndicator size="small" color={foreground} />
      ) : Icon && iconPosition === 'left' ? (
        <Icon size={18} color={foreground} strokeWidth={2.1} />
      ) : null}
      <Text
        style={[
          typography.button,
          { color: foreground, textTransform: 'uppercase', textAlign: 'center', flexShrink: 1 },
        ]}
        numberOfLines={2}>
        {label}
      </Text>
      {Icon && iconPosition === 'right' && !loading ? (
        <Icon size={18} color={foreground} strokeWidth={2.1} />
      ) : null}
    </Pressable>
  );
}

export function Chip({
  label,
  selected,
  onPress,
  icon: Icon,
}: {
  label: string;
  selected?: boolean;
  onPress: () => void;
  icon?: LucideIcon;
}) {
  const { colors, typography, radii } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: Boolean(selected) }}
      onPress={onPress}
      android_ripple={{ color: selected ? 'rgba(0,0,0,0.12)' : colors.accentSoft }}
      style={({ pressed }) => [
        styles.chip,
        {
          backgroundColor: selected ? colors.accent : colors.surface,
          borderColor: selected ? colors.accent : colors.border,
          borderRadius: radii.pill,
          opacity: pressed ? 0.8 : 1,
        },
      ]}>
      {Icon ? (
        <Icon size={15} color={selected ? colors.onAccent : colors.textMuted} strokeWidth={2} />
      ) : null}
      <Text
        style={[typography.smallStrong, { color: selected ? colors.onAccent : colors.text }]}
        numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

export function SearchField({
  value,
  onChangeText,
  placeholder = 'Search…',
  accessibilityLabel,
  ...rest
}: {
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  accessibilityLabel?: string;
} & Omit<TextInputProps, 'value' | 'onChangeText' | 'placeholder'>) {
  const { colors, typography, spacing, radii } = useTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: colors.input,
        borderColor: colors.border,
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: radii.md,
        minHeight: 50,
        paddingLeft: spacing.md,
      }}>
      <Search size={18} color={colors.textSubtle} strokeWidth={2} />
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.textSubtle}
        accessibilityLabel={accessibilityLabel ?? placeholder}
        style={[
          typography.body,
          { color: colors.text, flex: 1, paddingHorizontal: spacing.sm, paddingVertical: 10 },
        ]}
        autoCorrect={false}
        returnKeyType="search"
        {...rest}
      />
      {value ? (
        <IconButton icon={X} label="Clear search" onPress={() => onChangeText('')} size={17} />
      ) : (
        <View style={{ width: 8 }} />
      )}
    </View>
  );
}

export function SectionLabel({
  children,
  right,
  style,
}: {
  children: React.ReactNode;
  right?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors, typography, spacing } = useTheme();
  return (
    <View
      style={[
        {
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing.sm,
          marginBottom: spacing.sm,
        },
        style,
      ]}>
      <Text style={[typography.caption, { color: colors.textSubtle, flex: 1 }]}>{children}</Text>
      {right}
    </View>
  );
}

export function Card({
  children,
  style,
  onPress,
  accessibilityLabel,
  testID,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
  accessibilityLabel?: string;
  testID?: string;
}) {
  const { colors, radii } = useTheme();
  const base = [
    styles.card,
    {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderRadius: radii.lg,
    },
    style,
  ];
  if (!onPress) return <View style={base}>{children}</View>;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      android_ripple={{ color: colors.surfaceStrong }}
      style={({ pressed }) => [...base, { opacity: pressed ? 0.86 : 1 }]}>
      {children}
    </Pressable>
  );
}

export function ProgressSegments({
  checked,
  total,
  segmentLimit = 14,
  height = 10,
  style,
}: {
  checked: number;
  total: number;
  segmentLimit?: number;
  height?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  const safeTotal = Math.max(0, total);
  const safeChecked = Math.max(0, Math.min(checked, safeTotal));
  const ratio = safeTotal === 0 ? 0 : safeChecked / safeTotal;
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel="Checklist progress"
      accessibilityValue={{ min: 0, max: safeTotal, now: safeChecked }}
      style={[{ flexDirection: 'row', alignItems: 'center', gap: 3 }, style]}>
      {safeTotal === 0 ? (
        <View style={{ flex: 1, height, borderRadius: 3, backgroundColor: colors.surfaceStrong }} />
      ) : safeTotal > segmentLimit ? (
        <View
          style={{
            flex: 1,
            height,
            borderRadius: 4,
            backgroundColor: colors.surfaceStrong,
            overflow: 'hidden',
          }}>
          <View
            style={{
              height: '100%',
              width: `${Math.round(ratio * 100)}%`,
              backgroundColor: colors.accent,
              borderRadius: 4,
            }}
          />
        </View>
      ) : (
        Array.from({ length: safeTotal }, (_, index) => (
          <View
            key={index}
            style={{
              flex: 1,
              height,
              borderRadius: 3,
              backgroundColor: index < safeChecked ? colors.accent : colors.surfaceStrong,
            }}
          />
        ))
      )}
    </View>
  );
}

export function ProgressBar({
  percent,
  height = 8,
}: {
  percent: number;
  height?: number;
}) {
  const { colors } = useTheme();
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel="Progress"
      accessibilityValue={{ min: 0, max: 100, now: clamped }}
      style={{
        height,
        borderRadius: 4,
        backgroundColor: colors.surfaceStrong,
        overflow: 'hidden',
      }}>
      <View
        style={{
          height: '100%',
          width: `${clamped}%`,
          backgroundColor: colors.accent,
          borderRadius: 4,
        }}
      />
    </View>
  );
}

export function InlineNotice({
  children,
  tone = 'info',
  icon: Icon,
  style,
}: {
  children: React.ReactNode;
  tone?: 'info' | 'success' | 'warning' | 'danger';
  icon?: LucideIcon;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors, radii, spacing, typography } = useTheme();
  const palette =
    tone === 'success'
      ? { background: colors.successSurface, foreground: colors.success }
      : tone === 'warning'
        ? { background: colors.warningSurface, foreground: colors.warning }
        : tone === 'danger'
          ? { background: colors.dangerSurface, foreground: colors.danger }
          : { background: colors.surfaceMuted, foreground: colors.textMuted };
  const DefaultIcon =
    tone === 'danger' ? AlertCircle : tone === 'warning' ? AlertTriangle : tone === 'success' ? CheckCircle2 : Info;
  const IconComponent = Icon ?? DefaultIcon;
  return (
    <View
      style={[
        {
          flexDirection: 'row',
          alignItems: 'flex-start',
          gap: spacing.sm,
          backgroundColor: palette.background,
          borderRadius: radii.md,
          paddingHorizontal: spacing.md,
          paddingVertical: spacing.sm,
        },
        style,
      ]}>
      <IconComponent size={18} color={palette.foreground} style={{ marginTop: 1 }} />
      <Text style={[typography.small, { color: palette.foreground, flex: 1 }]}>{children}</Text>
    </View>
  );
}

export function TagLabel({
  label,
  tone = 'accent',
  rotate = '-3deg',
  style,
}: {
  label: string;
  tone?: 'accent' | 'muted' | 'ink';
  rotate?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors, typography, radii } = useTheme();
  const palette =
    tone === 'accent'
      ? { background: colors.accent, foreground: colors.onAccent }
      : tone === 'ink'
        ? { background: '#1A1A18', foreground: colors.accent }
        : { background: colors.surfaceStrong, foreground: colors.text };
  return (
    <View
      style={[
        {
          alignSelf: 'flex-start',
          backgroundColor: palette.background,
          borderRadius: radii.xs,
          paddingHorizontal: 8,
          paddingVertical: 5,
          transform: [{ rotate }],
        },
        style,
      ]}>
      <Text
        style={[
          typography.caption,
          { color: palette.foreground, letterSpacing: 1.3, fontSize: 10, lineHeight: 12 },
        ]}>
        {label.toUpperCase()}
      </Text>
    </View>
  );
}

export function TapeAccent({
  width = 76,
  height = 18,
  rotate = '-6deg',
  tone = 'accent',
  style,
}: {
  width?: number;
  height?: number;
  rotate?: string;
  tone?: 'accent' | 'muted';
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  return (
    <View
      pointerEvents="none"
      style={[
        {
          width,
          height,
          backgroundColor: tone === 'accent' ? colors.tape : colors.tapeMuted,
          transform: [{ rotate }],
        },
        style,
      ]}
    />
  );
}

export function BottomSheet({
  visible,
  onClose,
  title,
  children,
  footer,
  contentStyle,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  contentStyle?: StyleProp<ViewStyle>;
}) {
  const { colors, typography, spacing, radii } = useTheme();
  const insets = useSafeAreaInsets();
  const [rendered, setRendered] = useState(visible);
  const [backdropOpacity] = useState(() => new Animated.Value(0));
  const [translateY] = useState(() => new Animated.Value(Dimensions.get('window').height));

  useEffect(() => {
    if (visible) setRendered(true);
  }, [visible]);

  useEffect(() => {
    if (!rendered) return;
    if (visible) {
      backdropOpacity.setValue(0);
      translateY.setValue(Dimensions.get('window').height);
      Animated.parallel([
        Animated.timing(backdropOpacity, {
          toValue: 1,
          duration: 220,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(translateY, {
          toValue: 0,
          duration: 300,
          easing: Easing.out(Easing.cubic),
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
          toValue: Dimensions.get('window').height,
          duration: 220,
          easing: Easing.in(Easing.cubic),
          useNativeDriver: true,
        }),
      ]).start(({ finished }) => {
        if (finished) setRendered(false);
      });
    }
    return () => {
      backdropOpacity.stopAnimation();
      translateY.stopAnimation();
    };
  }, [backdropOpacity, rendered, translateY, visible]);

  return (
    <Modal
      visible={rendered}
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <View style={{ flex: 1, justifyContent: 'flex-end' }}>
          <Animated.View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: colors.overlay, opacity: backdropOpacity },
            ]}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close sheet"
            onPress={onClose}
            style={StyleSheet.absoluteFill}
          />
          <Animated.View
            style={{
              maxHeight: '94%',
              backgroundColor: colors.surface,
              borderTopLeftRadius: radii.xl,
              borderTopRightRadius: radii.xl,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: colors.borderStrong,
              borderBottomWidth: 0,
              transform: [{ translateY }],
            }}>
            <View
              style={{
                alignSelf: 'center',
                width: 42,
                height: 4,
                borderRadius: 2,
                backgroundColor: colors.borderStrong,
                marginTop: spacing.sm,
              }}
            />
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: spacing.sm,
                paddingHorizontal: spacing.lg,
                paddingTop: spacing.sm,
                paddingBottom: spacing.md,
              }}>
              <Text
                accessibilityRole="header"
                style={[typography.heading, { color: colors.text, flex: 1 }]}
                numberOfLines={2}>
                {title}
              </Text>
              <IconButton icon={X} label="Close" onPress={onClose} />
            </View>
            <ScrollView
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              style={{ flexShrink: 1 }}
              contentContainerStyle={[
                {
                  paddingHorizontal: spacing.lg,
                  paddingBottom: spacing.lg,
                },
                contentStyle,
              ]}>
              {children}
            </ScrollView>
            {footer ? (
              <View
                style={{
                  paddingHorizontal: spacing.lg,
                  paddingTop: spacing.md,
                  paddingBottom: spacing.md + insets.bottom,
                  borderTopWidth: StyleSheet.hairlineWidth,
                  borderTopColor: colors.border,
                  backgroundColor: colors.surface,
                }}>
                {footer}
              </View>
            ) : (
              <View style={{ height: Math.max(insets.bottom, 8) }} />
            )}
          </Animated.View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function EmptyState({
  title,
  body,
  artKey,
  actionLabel,
  onAction,
}: {
  title: string;
  body: string;
  artKey?: string | null;
  actionLabel?: string;
  onAction?: () => void;
}) {
  const { colors, typography, spacing } = useTheme();
  return (
    <View
      style={{
        alignItems: 'center',
        paddingHorizontal: spacing.xl,
        paddingVertical: spacing.xxl,
        gap: spacing.md,
      }}>
      <View style={{ transform: [{ rotate: '-2deg' }] }}>
        <Artwork assetKey={artKey ?? 'video-editing'} size={148} genericIcon={Info} rounded={18} />
        <TapeAccent style={{ position: 'absolute', top: -4, left: 12 }} width={60} />
      </View>
      <Text style={[typography.heading, { color: colors.text, textAlign: 'center' }]}>{title}</Text>
      <Text style={[typography.small, { color: colors.textMuted, textAlign: 'center' }]}>
        {body}
      </Text>
      {actionLabel && onAction ? (
        <Button label={actionLabel} onPress={onAction} style={{ marginTop: spacing.xs, alignSelf: 'stretch' }} />
      ) : null}
    </View>
  );
}

export function LoadingBlock({ label = 'Loading…' }: { label?: string }) {
  const { colors, typography } = useTheme();
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 32 }}>
      <ActivityIndicator color={colors.accent} />
      <Text style={[typography.small, { color: colors.textMuted }]}>{label}</Text>
    </View>
  );
}

export function HelperText({
  children,
  style,
  tone = 'muted',
}: {
  children: React.ReactNode;
  style?: StyleProp<TextStyle>;
  tone?: 'muted' | 'danger' | 'warning';
}) {
  const { colors, typography } = useTheme();
  const color = tone === 'danger' ? colors.danger : tone === 'warning' ? colors.warning : colors.textMuted;
  return <Text style={[typography.small, { color }, style]}>{children}</Text>;
}

/** Shared label + input styling for template/task forms. */
export function FieldLabel({ children }: { children: React.ReactNode }) {
  const { colors, typography } = useTheme();
  return (
    <Text style={[typography.label, { color: colors.text, marginBottom: 6, marginTop: 2 }]}>
      {children}
    </Text>
  );
}

export const fieldStyles = StyleSheet.create({
  input: {
    minHeight: 50,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    lineHeight: 22,
  },
  multiline: {
    minHeight: 104,
    textAlignVertical: 'top',
  },
});

export function AppTextInput({
  style,
  multiline,
  ...rest
}: TextInputProps & { style?: StyleProp<TextStyle> }) {
  const { colors, typography } = useTheme();
  return (
    <TextInput
      placeholderTextColor={colors.textSubtle}
      style={[
        fieldStyles.input,
        typography.body,
        {
          backgroundColor: colors.input,
          borderColor: colors.border,
          color: colors.text,
        },
        multiline ? fieldStyles.multiline : null,
        style,
      ]}
      multiline={multiline}
      {...rest}
    />
  );
}

const styles = StyleSheet.create({
  iconButton: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 24,
    overflow: 'hidden',
  },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderWidth: 1.5,
    overflow: 'hidden',
  },
  buttonRegular: {
    minHeight: 52,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  buttonCompact: {
    minHeight: 48,
    paddingHorizontal: 13,
    paddingVertical: 8,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 48,
    paddingHorizontal: 14,
    borderWidth: 1.5,
  },
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
});
