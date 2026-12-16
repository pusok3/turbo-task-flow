import { TriangleAlert } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import {
  AppTextInput,
  BottomSheet,
  Button,
  FieldLabel,
  HelperText,
  InlineNotice,
} from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';

const CONFIRM_WORD = 'CONFIRM';

/**
 * Destructive action with two independent typing confirmations. The backdrop
 * fades while the BottomSheet panel slides, matching every other popup.
 */
export function DoubleConfirmSheet({
  visible,
  title,
  body,
  confirmLabel,
  onClose,
  onConfirm,
}: {
  visible: boolean;
  title: string;
  body: string;
  confirmLabel: string;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const { colors, spacing, typography } = useTheme();
  const [stage, setStage] = useState<1 | 2>(1);
  const [value, setValue] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setStage(1);
    setValue('');
    setError(null);
    setWorking(false);
  }, [visible]);

  const matches = value.trim() === CONFIRM_WORD;

  const handleContinue = async () => {
    if (!matches || working) return;
    if (stage === 1) {
      setStage(2);
      setValue('');
      setError(null);
      return;
    }
    setWorking(true);
    setError(null);
    try {
      await onConfirm();
      onClose();
    } catch (confirmError) {
      setError(
        confirmError instanceof Error ? confirmError.message : 'That action could not be completed.',
      );
    } finally {
      setWorking(false);
    }
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={() => {
        if (!working) onClose();
      }}
      title={title}
      footer={
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Button
            label="Cancel"
            variant="secondary"
            onPress={onClose}
            disabled={working}
            style={{ flex: 1 }}
          />
          <Button
            label={stage === 1 ? 'Continue' : confirmLabel}
            variant={stage === 2 ? 'danger' : 'primary'}
            onPress={() => {
              handleContinue().catch(() => undefined);
            }}
            loading={working}
            disabled={!matches || working}
            style={{ flex: 1.4 }}
            testID="double-confirm-continue"
          />
        </View>
      }>
      <View style={{ gap: spacing.sm }}>
        <InlineNotice tone="warning">
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm }}>
            <TriangleAlert size={18} color={colors.warning} style={{ marginTop: 1 }} />
            <View style={{ flex: 1 }}>
              <Text style={[typography.caption, { color: colors.text, marginBottom: 4 }]}>
                {stage === 1 ? 'STEP 1 OF 2 — TYPE TO CONFIRM' : 'STEP 2 OF 2 — TYPE AGAIN'}
              </Text>
              <Text style={[typography.small, { color: colors.text }]}>{body}</Text>
            </View>
          </View>
        </InlineNotice>
        <FieldLabel>
          Type {CONFIRM_WORD} {stage === 1 ? 'to continue' : 'again to confirm'}
        </FieldLabel>
        <AppTextInput
          key={stage}
          value={value}
          onChangeText={setValue}
          placeholder={CONFIRM_WORD}
          accessibilityLabel={`Type ${CONFIRM_WORD} to confirm`}
          autoCapitalize="characters"
          autoCorrect={false}
          autoComplete="off"
          autoFocus
          maxLength={20}
          editable={!working}
          returnKeyType="done"
          onSubmitEditing={() => {
            handleContinue().catch(() => undefined);
          }}
          testID="double-confirm-input"
        />
        <HelperText>
          This cannot be undone.{' '}
          {stage === 1
            ? 'You will be asked to type it a second time.'
            : 'This is the final confirmation.'}
        </HelperText>
        {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
      </View>
    </BottomSheet>
  );
}
