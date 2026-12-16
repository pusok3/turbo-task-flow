import Constants from 'expo-constants';
import { useFocusEffect, useRouter } from 'expo-router';
import {
  Cloud,
  CloudDownload,
  History,
  LogOut,
  Monitor,
  Moon,
  RotateCcw,
  Sun,
  Trash2,
  TriangleAlert,
} from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppUpdateSection } from '@/components/AppUpdateSection';
import { DoubleConfirmSheet } from '@/components/DoubleConfirmSheet';
import { useDialog } from '@/components/DialogProvider';
import { SyncStatusBadge } from '@/components/SyncStatusBadge';
import { useToast } from '@/components/ToastProvider';
import {
  BottomSheet,
  Button,
  Card,
  HelperText,
  InlineNotice,
  Screen,
  ScreenHeader,
  SectionLabel,
} from '@/components/ui';
import { DATA_FOLDER_CONFIGURED } from '@/config';
import { getLastPullAt } from '@/db/settings';
import { getLatestSyncBackup } from '@/db/syncStore';
import type { DataUpdatePlanItem } from '@/domain/dataSyncPlan';
import { dataUpdateSummary } from '@/domain/dataSyncPlan';
import { useLiveData } from '@/hooks/useLiveData';
import { formatDateTime, formatRelative } from '@/lib/format';
import { useApp } from '@/state/AppProvider';
import { useSync } from '@/state/SyncProvider';
import {
  actionClearHistory,
  actionDeleteAllTaskProgress,
} from '@/state/dataActions';
import { useTheme } from '@/theme/ThemeProvider';
import type { ThemeMode } from '@/theme/tokens';

type SettingsInfo = {
  lastPullAt: string | null;
  latestBackup: Awaited<ReturnType<typeof getLatestSyncBackup>>;
};

const EMPTY_INFO: SettingsInfo = { lastPullAt: null, latestBackup: null };

const KIND_LABEL: Record<DataUpdatePlanItem['kind'], string> = {
  new: 'NEW',
  updated: 'CHANGED',
  removed: 'REMOVED',
  conflict: 'CONFLICT',
};

function ThemeChoice({
  mode,
  label,
  current,
  onSelect,
  icon: Icon,
}: {
  mode: ThemeMode;
  label: string;
  current: ThemeMode;
  onSelect: (mode: ThemeMode) => void;
  icon: typeof Sun;
}) {
  const { colors, typography, radii } = useTheme();
  const selected = current === mode;
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={`${label} theme`}
      accessibilityState={{ selected }}
      onPress={() => onSelect(mode)}
      android_ripple={{ color: selected ? 'rgba(0,0,0,0.12)' : colors.accentSoft }}
      style={({ pressed }) => [
        styles.themeChoice,
        {
          backgroundColor: selected ? colors.accent : colors.surfaceMuted,
          borderColor: selected ? colors.accent : colors.border,
          borderRadius: radii.md,
          opacity: pressed ? 0.8 : 1,
        },
      ]}>
      <Icon size={20} color={selected ? colors.onAccent : colors.textMuted} strokeWidth={2} />
      <Text
        style={[
          typography.smallStrong,
          { color: selected ? colors.onAccent : colors.text, textAlign: 'center' },
        ]}
        numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

export default function SettingsScreen() {
  const router = useRouter();
  const { colors, spacing, typography, radii } = useTheme();
  const insets = useSafeAreaInsets();
  const { showToast } = useToast();
  const { showDialog } = useDialog();
  const {
    themeMode,
    setThemeMode,
    account,
    authConfigured,
    driveAuthMode,
    authBusy,
    connectGoogle,
    disconnectGoogle,
  } = useApp();
  const {
    syncing,
    applyingRemote,
    offline,
    canSync,
    syncBlockedReason,
    lastSyncAt,
    error,
    pending,
    pullPlan,
    pullChecking,
    pullError,
    checkForDataUpdates,
    applyPullPlan,
    clearPullPlan,
    restoreLatestBackup,
  } = useSync();

  const [planSheetOpen, setPlanSheetOpen] = useState(false);
  const [checkResult, setCheckResult] = useState<{
    message: string;
    tone: 'success' | 'warning' | 'info' | 'danger';
  } | null>(null);
  const [offerRestore, setOfferRestore] = useState(false);
  const [restoringBackup, setRestoringBackup] = useState(false);
  const [dataAction, setDataAction] = useState<'history' | 'progress' | null>(null);
  const offerCheckRunning = useRef(false);

  const leaveSettings = useCallback(() => {
    router.dismissTo('/');
  }, [router]);

  useFocusEffect(
    useCallback(() => {
      const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        leaveSettings();
        return true;
      });
      return () => subscription.remove();
    }, [leaveSettings]),
  );

  const loadInfo = useCallback(async (): Promise<SettingsInfo> => {
    const [lastPullAt, latestBackup] = await Promise.all([
      getLastPullAt(),
      getLatestSyncBackup(),
    ]);
    return { lastPullAt, latestBackup };
  }, []);
  const { data: info, reload: reloadInfo } = useLiveData(loadInfo, EMPTY_INFO);

  useEffect(() => {
    if (planSheetOpen && !pullPlan) setPlanSheetOpen(false);
  }, [planSheetOpen, pullPlan]);

  useEffect(() => {
    if (!offerRestore || !canSync || offerCheckRunning.current) return;
    offerCheckRunning.current = true;
    setOfferRestore(false);
    checkForDataUpdates()
      .then((plan) => {
        if (plan.items.length === 0) {
          setCheckResult({
            message: 'Up to date — no newer Drive data was found.',
            tone: 'success',
          });
        } else {
          setPlanSheetOpen(true);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        offerCheckRunning.current = false;
      });
  }, [canSync, checkForDataUpdates, offerRestore]);

  const handleTheme = async (mode: ThemeMode) => {
    try {
      await setThemeMode(mode);
    } catch (themeError) {
      showToast(
        themeError instanceof Error ? themeError.message : 'The theme could not be saved.',
        'danger',
      );
    }
  };

  const handleConnect = async () => {
    try {
      await connectGoogle();
      showToast('Google Drive connected', 'success');
      setCheckResult(null);
      setOfferRestore(true);
    } catch (connectError) {
      showToast(
        connectError instanceof Error ? connectError.message : 'Google Drive could not be connected.',
        'danger',
      );
    }
  };

  const handleDisconnect = () => {
    showDialog({
      title: 'Disconnect Google Drive?',
      message:
        'Local templates, tasks and queued changes stay on this device. Automatic upload and manual Drive checks stop until you reconnect.',
      confirmLabel: 'Disconnect',
      destructive: true,
    })
      .then((confirmed) => {
        if (!confirmed) return;
        setPlanSheetOpen(false);
        setCheckResult(null);
        clearPullPlan();
        return disconnectGoogle()
          .then(() => showToast('Google Drive disconnected'))
          .catch((disconnectError) => {
            showToast(
              disconnectError instanceof Error
                ? disconnectError.message
                : 'Google Drive could not be disconnected.',
              'danger',
            );
          });
      })
      .catch(() => undefined);
  };

  const handleCheck = async () => {
    if (pullChecking) return;
    setCheckResult(null);
    try {
      const plan = await checkForDataUpdates();
      if (plan.items.length === 0) {
        setCheckResult({
          message: 'Up to date — no newer Drive data was found.',
          tone: 'success',
        });
      } else {
        setPlanSheetOpen(true);
      }
    } catch {
      // The provider exposes pullError for the card and the sheet.
    }
  };

  const handleApplyPlan = async () => {
    if (!pullPlan || applyingRemote) return;
    const plan = pullPlan;
    const safeCount = plan.newCount + plan.updatedCount + plan.removedCount;
    try {
      const result = await applyPullPlan();
      setPlanSheetOpen(false);
      if (safeCount === 0 && result.conflicts > 0) {
        showToast('Conflict warnings recorded. Review them before uploading.', 'default');
        router.push('/conflicts');
        return;
      }
      const parts: string[] = [];
      if (result.created) parts.push(`${result.created} new`);
      if (result.updated) parts.push(`${result.updated} updated`);
      if (result.removed) parts.push(`${result.removed} removed`);
      const applied = parts.length ? parts.join(', ') : 'No data changes';
      const message =
        result.conflicts > 0
          ? `${applied}. ${result.conflicts} conflict${result.conflicts === 1 ? '' : 's'} need review; your local edits were kept.`
          : `${applied}. ${result.backupId ? 'A pre-pull local backup was kept.' : ''}`.trim();
      setCheckResult({
        message,
        tone: result.conflicts > 0 ? 'warning' : 'success',
      });
      showToast(message, result.conflicts > 0 ? 'default' : 'success');
    } catch {
      // pullError is shown inside the open sheet.
    }
  };

  const handleCancelPlan = () => {
    setPlanSheetOpen(false);
    clearPullPlan();
  };

  const handleRestoreBackup = () => {
    if (!info.latestBackup || restoringBackup) return;
    showDialog({
      title: 'Restore pre-pull backup?',
      message:
        'This restores the local workflow data saved before your last Drive pull. The restored records are queued for upload and any conflicting remote changes will be surfaced for review. Nothing in Drive is deleted.',
      confirmLabel: 'Restore Backup',
      destructive: true,
    })
      .then((confirmed) => {
        if (!confirmed) return;
        setRestoringBackup(true);
        return restoreLatestBackup()
          .then(() => {
            showToast('Local data restored from the pre-pull backup', 'success');
            reloadInfo().catch(() => undefined);
          })
          .catch((restoreError) => {
            showToast(
              restoreError instanceof Error
                ? restoreError.message
                : 'The backup could not be restored.',
              'danger',
            );
          })
          .finally(() => setRestoringBackup(false));
      })
      .catch(() => undefined);
  };

  const handleDataAction = async () => {
    if (!dataAction) return;
    clearPullPlan();
    setCheckResult(null);
    if (dataAction === 'history') {
      const result = await actionClearHistory();
      showToast(
        result.tasks === 0
          ? 'No completed or archived tasks to clear'
          : `${result.tasks} history task${result.tasks === 1 ? '' : 's'} removed`,
        'success',
      );
      return;
    }
    const result = await actionDeleteAllTaskProgress();
    showToast(
      result.tasks === 0
        ? 'There was no task progress to delete'
        : `${result.tasks} task${result.tasks === 1 ? '' : 's'} and their progress removed`,
      'success',
    );
  };

  const safePlanCount = pullPlan ? pullPlan.newCount + pullPlan.updatedCount + pullPlan.removedCount : 0;
  const visiblePlanItems = pullPlan ? pullPlan.items.slice(0, 60) : [];
  const appVersion = Constants.expoConfig?.version ?? '1.0.0';

  return (
    <Screen>
      <ScreenHeader title="Settings" onBack={leaveSettings} />
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingHorizontal: spacing.lg,
          paddingBottom: insets.bottom + 44,
          gap: spacing.lg,
        }}>
        <View>
          <SectionLabel>APPEARANCE</SectionLabel>
          <Card style={{ padding: spacing.lg, gap: spacing.md }}>
            <View>
              <Text style={[typography.bodyStrong, { color: colors.text }]}>Theme</Text>
              <HelperText style={{ marginTop: 2 }}>
                System follows your Android light or dark setting.
              </HelperText>
            </View>
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <ThemeChoice mode="system" label="System" current={themeMode} onSelect={handleTheme} icon={Monitor} />
              <ThemeChoice mode="light" label="Light" current={themeMode} onSelect={handleTheme} icon={Sun} />
              <ThemeChoice mode="dark" label="Dark" current={themeMode} onSelect={handleTheme} icon={Moon} />
            </View>
          </Card>
        </View>

        <View>
          <SectionLabel>GOOGLE DRIVE DATA SYNC</SectionLabel>
          <Card style={{ padding: spacing.lg, gap: spacing.md }}>
            <SyncStatusBadge compact={false} />
            <Text style={[typography.small, { color: colors.textMuted }]}>
              Every change saves on this device first and uploads automatically when Drive is
              connected. Pulling Drive changes is always manual, and nothing downloads until you
              confirm it.
            </Text>

            {!DATA_FOLDER_CONFIGURED ? (
              <InlineNotice tone="warning">
                Google Drive data sync is not configured in this build. It needs a dedicated Turbo
                Task Flow data folder provided at build time. Everything else works fully offline.
              </InlineNotice>
            ) : !authConfigured ? (
              <InlineNotice tone="warning">
                Google Drive sign-in is not configured in this build. It needs a public Google OAuth
                Web client ID at build time. Templates, checklists and history remain fully usable
                offline.
              </InlineNotice>
            ) : null}

            {authConfigured ? (
              account ? (
                <View
                  style={{
                    backgroundColor: colors.surfaceMuted,
                    borderRadius: radii.md,
                    padding: spacing.md,
                    gap: spacing.sm,
                  }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
                    <Cloud size={18} color={colors.textMuted} />
                    <View style={{ flex: 1 }}>
                      <Text style={[typography.smallStrong, { color: colors.text }]}>
                        {account.name || account.email || 'Google Drive connected'}
                      </Text>
                      {account.email && account.name ? (
                        <Text style={[typography.tiny, { color: colors.textMuted }]}>
                          {account.email}
                        </Text>
                      ) : null}
                    </View>
                  </View>
                  {driveAuthMode === 'embedded' ? (
                    <Text style={[typography.tiny, { color: colors.textMuted }]}>
                      Private build connection. No Google sign-in prompt is shown. Drive access is
                      provisioned in the build configuration.
                    </Text>
                  ) : null}
                  {account.needsDriveAccess ? (
                    <InlineNotice tone="warning">
                      Drive access was not granted. Reconnect and allow Google Drive access.
                    </InlineNotice>
                  ) : null}
                </View>
              ) : (
                <HelperText>
                  Connect your Google account to sync. The app only uses the Drive access you grant
                  for its dedicated data folder.
                </HelperText>
              )
            ) : null}

            {driveAuthMode !== 'embedded' && authConfigured && account && account.needsDriveAccess ? (
              <Button
                label="Reconnect Google Drive"
                icon={Cloud}
                onPress={() => {
                  handleConnect().catch(() => undefined);
                }}
                loading={authBusy}
                disabled={authBusy}
              />
            ) : null}

            {driveAuthMode !== 'embedded' && authConfigured && !account ? (
              <Button
                label="Connect Google Drive"
                icon={Cloud}
                onPress={() => {
                  handleConnect().catch(() => undefined);
                }}
                loading={authBusy}
                disabled={authBusy}
                testID="connect-drive"
              />
            ) : null}

            {pending.outbox > 0 && DATA_FOLDER_CONFIGURED && authConfigured ? (
              <Text style={[typography.small, { color: colors.textMuted }]}>
                {pending.outbox} local change{pending.outbox === 1 ? '' : 's'} waiting to upload.
              </Text>
            ) : null}

            {account && syncBlockedReason && offline ? (
              <InlineNotice tone="info">{syncBlockedReason}</InlineNotice>
            ) : null}

            {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}

            {account && !account.needsDriveAccess ? (
              <Button
                label="Check for Data Updates"
                icon={CloudDownload}
                variant="secondary"
                onPress={() => {
                  handleCheck().catch(() => undefined);
                }}
                loading={pullChecking}
                disabled={!canSync || pullChecking || applyingRemote}
                testID="check-data-updates"
              />
            ) : null}

            {account && !canSync && !offline && !account.needsDriveAccess ? (
              <HelperText>{syncBlockedReason}</HelperText>
            ) : null}

            {pullError && !planSheetOpen ? (
              <InlineNotice tone="danger">{pullError}</InlineNotice>
            ) : null}

            {checkResult ? (
              <InlineNotice tone={checkResult.tone}>{checkResult.message}</InlineNotice>
            ) : null}

            {pending.conflicts > 0 ? (
              <Button
                label={`Review Sync Conflicts (${pending.conflicts})`}
                icon={TriangleAlert}
                variant="danger"
                onPress={() => router.push('/conflicts')}
                testID="review-conflicts"
              />
            ) : null}

            <View style={{ gap: 2 }}>
              <HelperText>
                Last successful sync: {lastSyncAt ? formatDateTime(lastSyncAt) : 'Not yet'}
              </HelperText>
              <HelperText>
                Last Drive pull: {info.lastPullAt ? formatDateTime(info.lastPullAt) : 'Never'}
              </HelperText>
            </View>

            {driveAuthMode !== 'embedded' && account ? (
              <Button
                label="Disconnect Google Drive"
                icon={LogOut}
                variant="ghost"
                compact
                onPress={handleDisconnect}
                disabled={authBusy}
              />
            ) : null}

            {info.latestBackup ? (
              <View
                style={{
                  borderRadius: radii.md,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: colors.border,
                  padding: spacing.md,
                  gap: spacing.sm,
                }}>
                <Text style={[typography.label, { color: colors.text }]}>Local pull backup</Text>
                <HelperText>
                  Saved {formatRelative(info.latestBackup.createdAt)} before a Drive pull.
                </HelperText>
                <Button
                  label="Restore Pull Backup"
                  icon={RotateCcw}
                  variant="secondary"
                  compact
                  onPress={handleRestoreBackup}
                  loading={restoringBackup}
                  disabled={restoringBackup}
                />
              </View>
            ) : null}

            {syncing ? (
              <Text style={[typography.tiny, { color: colors.textSubtle }]}>
                Uploading queued changes…
              </Text>
            ) : null}
          </Card>
        </View>

        <View>
          <SectionLabel>TASK DATA</SectionLabel>
          <Card style={{ padding: spacing.lg, gap: spacing.md }}>
            <View>
              <Text style={[typography.bodyStrong, { color: colors.text }]}>Clear history</Text>
              <HelperText style={{ marginTop: 2 }}>
                Removes completed and archived tasks. Active and paused tasks, templates,
                categories, and images stay.
              </HelperText>
            </View>
            <Button
              label="Clear History"
              icon={History}
              variant="secondary"
              onPress={() => setDataAction('history')}
              testID="clear-history"
            />
            <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.border }} />
            <View>
              <Text style={[typography.bodyStrong, { color: colors.text }]}>
                Delete all progress
              </Text>
              <HelperText style={{ marginTop: 2 }}>
                Removes every task and its checked progress: active, paused, completed and
                archived. Templates, categories, and images stay. Deletions sync to Drive.
              </HelperText>
            </View>
            <Button
              label="Delete All Progress"
              icon={Trash2}
              variant="danger"
              onPress={() => setDataAction('progress')}
              testID="delete-all-progress"
            />
          </Card>
        </View>

        <View>
          <SectionLabel>APP UPDATE</SectionLabel>
          <AppUpdateSection />
        </View>

        <View>
          <SectionLabel>ABOUT</SectionLabel>
          <Card style={{ padding: spacing.lg, gap: spacing.xs }}>
            <Text style={[typography.bodyStrong, { color: colors.text }]}>Turbo Task Flow</Text>
            <Text style={[typography.small, { color: colors.textMuted }]}>
              Version {appVersion}. A personal library of repeatable processes. No accounts beyond
              optional Google Drive sync, no ads, and no network needed for your workflows.
            </Text>
          </Card>
        </View>
      </ScrollView>

      <BottomSheet
        visible={planSheetOpen && pullPlan !== null}
        onClose={handleCancelPlan}
        title="Drive data updates"
        footer={
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Button
              label="Cancel"
              variant="secondary"
              onPress={handleCancelPlan}
              disabled={applyingRemote}
              style={{ flex: 1 }}
            />
            <Button
              label={safePlanCount > 0 ? 'Download & Apply' : 'Review Conflicts'}
              onPress={() => {
                handleApplyPlan().catch(() => undefined);
              }}
              loading={applyingRemote}
              style={{ flex: 1.45 }}
              testID="apply-pull-plan"
            />
          </View>
        }>
        {pullPlan ? (
          <View style={{ gap: spacing.md }}>
            <Text style={[typography.body, { color: colors.text }]}>
              {pullPlan.items.length === 0
                ? 'Up to date.'
                : `${dataUpdateSummary(pullPlan)} available from Google Drive.`}
            </Text>
            {pullPlan.conflictCount > 0 ? (
              <InlineNotice tone="warning">
                Local edits with newer Drive changes are preserved as conflicts. Applying this check
                records them for review and never overwrites those pending edits.
              </InlineNotice>
            ) : null}
            {pullError ? <InlineNotice tone="danger">{pullError}</InlineNotice> : null}
            <View style={{ gap: 6 }}>
              {visiblePlanItems.map((item) => (
                <View
                  key={`${item.entityType}:${item.entityId}`}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8,
                    paddingVertical: 5,
                  }}>
                  <View
                    style={{
                      minWidth: 64,
                      borderRadius: 4,
                      paddingHorizontal: 6,
                      paddingVertical: 3,
                      backgroundColor:
                        item.kind === 'conflict'
                          ? colors.warningSurface
                          : item.kind === 'removed'
                            ? colors.dangerSurface
                            : item.kind === 'new'
                              ? colors.successSurface
                              : colors.surfaceMuted,
                    }}>
                    <Text
                      style={[
                        typography.tiny,
                        {
                          color:
                            item.kind === 'conflict'
                              ? colors.warning
                              : item.kind === 'removed'
                                ? colors.danger
                                : item.kind === 'new'
                                  ? colors.success
                                  : colors.textMuted,
                          textAlign: 'center',
                          fontWeight: '800',
                          fontSize: 10,
                        },
                      ]}>
                      {KIND_LABEL[item.kind]}
                    </Text>
                  </View>
                  <Text
                    style={[typography.small, { color: colors.text, flex: 1 }]}
                    numberOfLines={2}>
                    {item.label}
                  </Text>
                </View>
              ))}
              {pullPlan.items.length > visiblePlanItems.length ? (
                <HelperText>
                  …and {pullPlan.items.length - visiblePlanItems.length} more changes.
                </HelperText>
              ) : null}
            </View>
            <HelperText>
              Nothing is changed on this device until you tap the button below.
            </HelperText>
          </View>
        ) : null}
      </BottomSheet>

      <DoubleConfirmSheet
        visible={dataAction !== null}
        title={dataAction === 'history' ? 'Clear history?' : 'Delete all progress?'}
        body={
          dataAction === 'history'
            ? 'This permanently clears completed and archived task history. Active and paused tasks, templates, categories, and images are kept. The deletions will sync to Drive.'
            : 'This permanently deletes every task checklist, including active, paused, completed, and archived tasks. Templates, categories, and images are kept. The deletions will sync to Drive.'
        }
        confirmLabel={dataAction === 'history' ? 'Clear History' : 'Delete All Progress'}
        onClose={() => setDataAction(null)}
        onConfirm={handleDataAction}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  themeChoice: {
    flex: 1,
    minHeight: 66,
    borderWidth: 1.5,
    paddingHorizontal: 6,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
});
