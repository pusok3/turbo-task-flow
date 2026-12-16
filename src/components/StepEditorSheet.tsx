import { ImageIcon } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { artLabel } from '@/assets/art';
import { Artwork } from '@/components/Artwork';
import { ArtworkPickerContent } from '@/components/ArtworkPickerContent';
import { useToast } from '@/components/ToastProvider';
import {
  AppTextInput,
  BottomSheet,
  Button,
  FieldLabel,
  HelperText,
  InlineNotice,
} from '@/components/ui';
import type { Attachment } from '@/domain/models';
import { useTheme } from '@/theme/ThemeProvider';

export type StepEditorValue = {
  title: string;
  notes: string;
  assetKey: string | null;
  customImageId: string | null;
};

export function StepEditorSheet({
  visible,
  title,
  initialValue,
  imageUris,
  contextNote,
  submitLabel = 'Save Step',
  onClose,
  onSubmit,
}: {
  visible: boolean;
  title: string;
  initialValue: StepEditorValue;
  imageUris: Record<string, string>;
  contextNote?: string;
  submitLabel?: string;
  onClose: () => void;
  onSubmit: (value: StepEditorValue) => Promise<void>;
}) {
  const { colors, spacing, typography } = useTheme();
  const { showToast } = useToast();
  const [mode, setMode] = useState<'form' | 'artwork'>('form');
  const [stepTitle, setStepTitle] = useState(initialValue.title);
  const [notes, setNotes] = useState(initialValue.notes);
  const [assetKey, setAssetKey] = useState<string | null>(initialValue.assetKey);
  const [customImageId, setCustomImageId] = useState<string | null>(initialValue.customImageId);
  const [localUris, setLocalUris] = useState<Record<string, string>>(imageUris);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setMode('form');
    setStepTitle(initialValue.title);
    setNotes(initialValue.notes);
    setAssetKey(initialValue.assetKey);
    setCustomImageId(initialValue.customImageId);
    setLocalUris(imageUris);
    setError(null);
    setSaving(false);
    // Reset only when the sheet opens; imageUris is merged lazily below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  useEffect(() => {
    setLocalUris((current) => ({ ...current, ...imageUris }));
  }, [imageUris]);

  const customUri = customImageId ? localUris[customImageId] : null;

  const handleSubmit = async () => {
    const trimmed = stepTitle.replace(/\s+/g, ' ').trim();
    if (!trimmed) {
      setError('Add a short title for this step.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSubmit({
        title: trimmed,
        notes: notes.trim(),
        assetKey: customImageId ? null : assetKey,
        customImageId,
      });
      onClose();
    } catch (submitError) {
      const message =
        submitError instanceof Error ? submitError.message : 'The step could not be saved.';
      setError(message);
      showToast(message, 'danger');
    } finally {
      setSaving(false);
    }
  };

  const handlePhotoPicked = (attachment: Attachment) => {
    setLocalUris((current) => ({ ...current, [attachment.id]: attachment.localPath }));
    setCustomImageId(attachment.id);
    setAssetKey(null);
  };

  const imageDescription = customImageId
    ? 'Custom photo'
    : assetKey
      ? `Built-in · ${artLabel(assetKey)}`
      : 'Generic icon';

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={mode === 'artwork' ? 'Choose step image' : title}
      footer={
        mode === 'artwork' ? (
          <Button
            label="Back to step"
            variant="secondary"
            onPress={() => setMode('form')}
          />
        ) : (
          <View style={styles.footerRow}>
            <Button
              label="Cancel"
              variant="secondary"
              onPress={onClose}
              disabled={saving}
              style={{ flex: 1 }}
            />
            <Button
              label={submitLabel}
              onPress={() => {
                handleSubmit().catch(() => undefined);
              }}
              loading={saving}
              disabled={!stepTitle.trim()}
              style={{ flex: 1.3 }}
            />
          </View>
        )
      }>
      {mode === 'artwork' ? (
        <ArtworkPickerContent
          selectedAssetKey={assetKey}
          selectedCustomId={customImageId}
          imageUris={localUris}
          compact
          onSelectBuiltIn={(key) => {
            setAssetKey(key);
            setCustomImageId(null);
          }}
          onSelectGeneric={() => {
            setAssetKey(null);
            setCustomImageId(null);
          }}
          onPhotoPicked={handlePhotoPicked}
        />
      ) : (
        <View style={{ gap: spacing.sm }}>
          {contextNote ? <InlineNotice tone="info">{contextNote}</InlineNotice> : null}
          <FieldLabel>Step title</FieldLabel>
          <AppTextInput
            value={stepTitle}
            onChangeText={setStepTitle}
            placeholder="e.g. Rough cut the video"
            accessibilityLabel="Step title"
            maxLength={160}
            autoFocus
            returnKeyType="next"
          />
          <FieldLabel>Instructions or notes (optional)</FieldLabel>
          <AppTextInput
            value={notes}
            onChangeText={setNotes}
            placeholder="Add details you want to see when you open this step later."
            accessibilityLabel="Step instructions or notes"
            maxLength={4000}
            multiline
            style={{ minHeight: 120 }}
          />
          <HelperText>Long instructions stay collapsed in the checklist until tapped.</HelperText>

          <FieldLabel>Artwork (optional)</FieldLabel>
          <View
            style={[
              styles.artRow,
              {
                backgroundColor: colors.surfaceMuted,
                borderColor: colors.border,
                borderRadius: 14,
              },
            ]}>
            <Artwork
              assetKey={assetKey}
              customUri={customUri}
              size={64}
              rounded={12}
              genericIcon={ImageIcon}
            />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[typography.smallStrong, { color: colors.text }]}>
                {imageDescription}
              </Text>
              <Text style={[typography.tiny, { color: colors.textMuted }]}>
                Optional. Built-ins are lightweight; photos sync as compressed attachments.
              </Text>
            </View>
            <Button
              label="Choose"
              variant="secondary"
              compact
              onPress={() => setMode('artwork')}
              style={{ minWidth: 92 }}
            />
          </View>
          {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
        </View>
      )}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  footerRow: {
    flexDirection: 'row',
    gap: 10,
  },
  artRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 10,
  },
});
