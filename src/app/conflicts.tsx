import { useRouter } from 'expo-router';
import { AlertTriangle, CloudDownload, HardDrive } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useToast } from '@/components/ToastProvider';
import {
  Button,
  Card,
  EmptyState,
  HelperText,
  InlineNotice,
  LoadingBlock,
  Screen,
  ScreenHeader,
  TagLabel,
} from '@/components/ui';
import { listSyncConflicts } from '@/db/queries';
import type { EntityType, SyncConflict } from '@/domain/models';
import { formatDateTime, formatRelative } from '@/lib/format';
import { useLiveData } from '@/hooks/useLiveData';
import { useSync } from '@/state/SyncProvider';
import { useTheme } from '@/theme/ThemeProvider';

type ConflictsData = { conflicts: SyncConflict[] };
const EMPTY: ConflictsData = { conflicts: [] };

const ENTITY_LABEL: Record<EntityType, string> = {
  category: 'Category',
  template: 'Template',
  template_step: 'Template step',
  instance: 'Task',
  instance_step: 'Task step',
  attachment: 'Image attachment',
};

export default function ConflictsScreen() {
  const router = useRouter();
  const { colors, spacing, typography, radii } = useTheme();
  const insets = useSafeAreaInsets();
  const { showToast } = useToast();
  const {
    resolveConflictKeepLocal,
    resolveConflictUseRemote,
    syncBlockedReason,
    refreshSyncStatus,
  } = useSync();
  const [busy, setBusy] = useState<{ key: string; action: 'keep' | 'drive' } | null>(null);

  const load = useCallback(async (): Promise<ConflictsData> => {
    const conflicts = await listSyncConflicts();
    return { conflicts };
  }, []);
  const { data, loading, error, reload } = useLiveData(load, EMPTY);

  const keyFor = (conflict: SyncConflict) => `${conflict.entityType}:${conflict.entityId}`;

  const keepLocal = async (conflict: SyncConflict) => {
    if (busy) return;
    const key = keyFor(conflict);
    setBusy({ key, action: 'keep' });
    try {
      await resolveConflictKeepLocal(conflict.entityType, conflict.entityId);
      showToast('Local version kept and queued for upload', 'success');
    } catch (keepError) {
      showToast(
        keepError instanceof Error ? keepError.message : 'The local version could not be queued.',
        'danger',
      );
    } finally {
      setBusy(null);
    }
  };

  const applyDriveCopy = async (conflict: SyncConflict) => {
    if (busy) return;
    const key = keyFor(conflict);
    setBusy({ key, action: 'drive' });
    try {
      const result = await resolveConflictUseRemote(conflict.entityType, conflict.entityId);
      showToast(
        result.removed ? 'Drive removal applied to the local record' : 'Current Drive copy applied',
        'success',
      );
      await refreshSyncStatus().catch(() => undefined);
    } catch (driveError) {
      showToast(
        driveError instanceof Error ? driveError.message : 'The Drive copy could not be applied.',
        'danger',
      );
    } finally {
      setBusy(null);
    }
  };

  return (
    <Screen>
      <ScreenHeader
        title="Sync conflicts"
        subtitle="Nothing is overwritten until you choose."
        onBack={() => router.back()}
      />
      {loading ? (
        <LoadingBlock label="Loading conflicts…" />
      ) : data.conflicts.length === 0 ? (
        <EmptyState
          artKey="completion-crt"
          title="No sync conflicts"
          body="When the same record is edited here and on another device, it will show up here so you can choose which version to keep."
          actionLabel="Back"
          onAction={() => {
            if (router.canGoBack()) router.back();
            else router.replace('/settings');
          }}
        />
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{
            paddingHorizontal: spacing.lg,
            paddingBottom: insets.bottom + 32,
            gap: spacing.md,
          }}>
          {syncBlockedReason ? (
            <InlineNotice tone="warning">
              {syncBlockedReason} Resolving a conflict needs Google Drive.
            </InlineNotice>
          ) : null}
          {error ? (
            <View style={{ gap: spacing.sm }}>
              <InlineNotice tone="danger">{error}</InlineNotice>
              <Button
                label="Try again"
                variant="secondary"
                compact
                onPress={() => {
                  reload().catch(() => undefined);
                }}
              />
            </View>
          ) : null}
          <HelperText>
            Keep Local uploads your version and replaces the Drive copy. Use Drive Copy replaces the
            local pending edits. Both versions are still present until you choose one.
          </HelperText>

          {data.conflicts.map((conflict) => {
            const key = keyFor(conflict);
            const busyHere = busy?.key === key;
            const remoteMissing = !conflict.remoteFileId;
            return (
              <Card
                key={key}
                style={{
                  padding: spacing.lg,
                  gap: spacing.md,
                  borderRadius: radii.lg,
                  borderColor: colors.border,
                }}>
                <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm }}>
                  <View
                    style={{
                      width: 34,
                      height: 34,
                      borderRadius: 17,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: colors.warningSurface,
                    }}>
                    <AlertTriangle size={18} color={colors.warning} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[typography.cardTitle, { color: colors.text }]}>
                      {conflict.entityLabel}
                    </Text>
                    <Text style={[typography.tiny, { color: colors.textMuted, marginTop: 2 }]}>
                      {ENTITY_LABEL[conflict.entityType]} · detected{' '}
                      {formatRelative(conflict.detectedAt)}
                    </Text>
                  </View>
                  <TagLabel label="Conflict" tone="ink" rotate="2deg" />
                </View>

                <View
                  style={{
                    gap: 8,
                    borderTopWidth: StyleSheet.hairlineWidth,
                    borderTopColor: colors.border,
                    paddingTop: spacing.md,
                  }}>
                  <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' }}>
                    <HardDrive size={16} color={colors.textMuted} style={{ marginTop: 2 }} />
                    <View style={{ flex: 1 }}>
                      <Text style={[typography.smallStrong, { color: colors.text }]}>
                        Local edits
                      </Text>
                      <Text style={[typography.tiny, { color: colors.textMuted }]}>
                        Revision {conflict.localRevision} · waiting on this device
                      </Text>
                    </View>
                  </View>
                  <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' }}>
                    <CloudDownload size={16} color={colors.textMuted} style={{ marginTop: 2 }} />
                    <View style={{ flex: 1 }}>
                      <Text style={[typography.smallStrong, { color: colors.text }]}>
                        Google Drive copy
                      </Text>
                      <Text style={[typography.tiny, { color: colors.textMuted }]}>
                        {remoteMissing
                          ? 'The Drive copy was removed or is no longer available.'
                          : conflict.remoteRevision
                            ? `Revision ${conflict.remoteRevision} · newer or incompatible changes`
                            : 'Newer or incompatible changes are waiting in Drive'}
                        {'\n'}Detected {formatDateTime(conflict.detectedAt)}
                      </Text>
                    </View>
                  </View>
                </View>

                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
                  <Button
                    label="Keep Local"
                    variant="secondary"
                    compact
                    onPress={() => {
                      keepLocal(conflict).catch(() => undefined);
                    }}
                    loading={busyHere && busy?.action === 'keep'}
                    disabled={Boolean(busy) || Boolean(syncBlockedReason)}
                    style={{ flexGrow: 1, minWidth: 132 }}
                  />
                  <Button
                    label={remoteMissing ? 'Use Drive Removal' : 'Use Drive Copy'}
                    variant="primary"
                    compact
                    onPress={() => {
                      applyDriveCopy(conflict).catch(() => undefined);
                    }}
                    loading={busyHere && busy?.action === 'drive'}
                    disabled={Boolean(busy) || Boolean(syncBlockedReason)}
                    style={{ flexGrow: 1, minWidth: 132 }}
                  />
                </View>
                <HelperText>
                  {remoteMissing
                    ? 'Using the Drive removal discards your local edits to this record. Keeping local re-uploads your version.'
                    : 'Keep Local re-uploads your version over the Drive copy. Use Drive Copy replaces your local edits with the current Drive version.'}
                </HelperText>
              </Card>
            );
          })}
          {syncBlockedReason ? null : (
            <HelperText>
              After you resolve conflicts, normal automatic upload resumes for local-kept records.
            </HelperText>
          )}
        </ScrollView>
      )}
    </Screen>
  );
}
