import { Download, RefreshCw, ShieldCheck } from 'lucide-react-native';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { useToast } from '@/components/ToastProvider';
import { Button, InlineNotice, ProgressBar } from '@/components/ui';
import { openInstallPermissionSettings } from '@/lib/apkUpdater';
import { isDriveApiConfigured } from '@/lib/googleDriveUpdates';
import { useUpdates, type UpdateStatus } from '@/state/UpdatesProvider';
import { useTheme } from '@/theme/ThemeProvider';

function statusTextFor(status: UpdateStatus, progress: number): string {
  switch (status) {
    case 'checking':
      return 'Checking for app updates…';
    case 'latest':
      return 'You’re using the latest version.';
    case 'available':
      return 'A new version is available.';
    case 'downloading':
      return `Downloading update… ${progress}%`;
    case 'verifying':
      return 'Verifying APK integrity…';
    case 'ready':
      return 'Installer opened. Follow Android’s confirmation.';
    case 'older':
      return 'This installed version is newer than the published release.';
    case 'cancelled':
      return 'Download cancelled.';
    case 'failed':
      return 'Update failed.';
    default:
      return 'Not checked yet.';
  }
}

export function AppUpdateSection() {
  const { colors, spacing, typography, radii } = useTheme();
  const { showToast } = useToast();
  const {
    installed,
    available,
    status,
    error,
    progress,
    checkForUpdates,
    installUpdate,
    cancelDownload,
  } = useUpdates();

  const configured = isDriveApiConfigured();
  const busy = status === 'checking' || status === 'downloading' || status === 'verifying';
  const statusColor =
    status === 'available'
      ? colors.accent
      : status === 'failed'
        ? colors.danger
        : status === 'latest' || status === 'ready'
          ? colors.success
          : colors.textMuted;

  const openPermission = async () => {
    try {
      await openInstallPermissionSettings();
    } catch (permissionError) {
      showToast(
        permissionError instanceof Error
          ? permissionError.message
          : 'Android install settings could not be opened.',
        'danger',
      );
    }
  };

  return (
    <View style={{ gap: spacing.md }}>
      <View
        style={[
          styles.card,
          {
            backgroundColor: colors.surface,
            borderColor: colors.border,
            borderRadius: radii.lg,
            padding: spacing.lg,
            gap: spacing.md,
          },
        ]}>
        <View>
          <Text style={[typography.caption, { color: colors.textSubtle }]}>INSTALLED VERSION</Text>
          <Text style={[typography.bodyStrong, { color: colors.text, marginTop: 3 }]}>
            {installed.versionName}
          </Text>
          <Text style={[typography.small, { color: colors.textMuted }]}>
            build {installed.versionCode}
          </Text>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
          {busy ? (
            <ActivityIndicator size="small" color={colors.accent} />
          ) : (
            <View
              style={{
                width: 7,
                height: 7,
                borderRadius: 4,
                backgroundColor: statusColor,
              }}
            />
          )}
          <Text style={[typography.small, { color: statusColor, flex: 1 }]}>
            {statusTextFor(status, progress)}
          </Text>
        </View>

        <Button
          label="Check for Updates"
          icon={RefreshCw}
          variant="secondary"
          onPress={() => {
            checkForUpdates().catch(() => undefined);
          }}
          loading={status === 'checking'}
          disabled={busy || !configured}
          testID="check-app-update"
        />

        {!configured ? (
          <InlineNotice tone="info">
            App update checks are not configured in this build. They need the dedicated Turbo Task
            Flow release folder plus either the private-build Drive authorization or a read-only
            Drive API key at build time. Everything else still works offline.
          </InlineNotice>
        ) : null}

        {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}

        {status === 'downloading' || status === 'verifying' ? (
          <View style={{ gap: 8 }}>
            <ProgressBar percent={progress} />
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <Text style={[typography.caption, { color: colors.textSubtle, flex: 1 }]}>
                {progress}% · checksum verified before installation
              </Text>
              {status === 'downloading' ? (
                <Button
                  label="Cancel"
                  variant="ghost"
                  compact
                  onPress={() => {
                    cancelDownload().catch(() => undefined);
                  }}
                  style={{ minWidth: 84 }}
                />
              ) : null}
            </View>
          </View>
        ) : null}
      </View>

      {available && status !== 'downloading' && status !== 'verifying' ? (
        <View
          style={[
            styles.updateCard,
            {
              backgroundColor: colors.accentSoft,
              borderColor: colors.borderStrong,
              borderRadius: radii.lg,
              padding: spacing.lg,
              gap: spacing.sm,
            },
          ]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <Download size={20} color={colors.text} />
            <Text style={[typography.bodyStrong, { color: colors.text, flex: 1 }]}>
              Version {available.manifest.versionName} · build {available.manifest.versionCode}
            </Text>
          </View>
          <Text style={[typography.small, { color: colors.textMuted }]}>
            {available.manifest.releaseNotes || 'No release notes provided.'}
          </Text>
          <Button
            label={status === 'ready' ? 'Downloaded — Installer Opened' : 'Download Update'}
            icon={Download}
            onPress={() => {
              installUpdate().catch(() => undefined);
            }}
            disabled={busy || status === 'ready'}
          />
          <Text style={[typography.small, { color: colors.textMuted }]}>
            Android shows its normal install confirmation after the download is verified. App
            data is preserved across an update. The first time, Android may ask you to allow
            “Install unknown apps” for Turbo Task Flow.
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open Android install permission settings"
            onPress={openPermission}
            hitSlop={6}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 42 }}>
            <ShieldCheck size={17} color={colors.textMuted} />
            <Text style={[typography.small, { color: colors.textMuted }]}>
              Open Android install permission settings
            </Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: StyleSheet.hairlineWidth,
  },
  updateCard: {
    borderWidth: StyleSheet.hairlineWidth,
  },
});
