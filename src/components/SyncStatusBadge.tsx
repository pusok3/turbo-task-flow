import { AlertTriangle, CheckCircle2, CloudOff, HardDrive, RefreshCw } from 'lucide-react-native';
import { StyleSheet, Text, View } from 'react-native';

import { useSync } from '@/state/SyncProvider';
import { useTheme } from '@/theme/ThemeProvider';

export type SyncBadgeState = 'attention' | 'syncing' | 'offline' | 'synced' | 'local';

export function deriveSyncBadge(input: {
  conflicts: number;
  outbox: number;
  syncing: boolean;
  offline: boolean;
  canSync: boolean;
  hasError: boolean;
  lastSyncAt: string | null;
}): { state: SyncBadgeState; label: string } {
  if (input.conflicts > 0 || (input.hasError && input.outbox > 0)) {
    return { state: 'attention', label: 'Sync needs attention' };
  }
  if (input.syncing) return { state: 'syncing', label: 'Syncing' };
  if (input.offline && input.outbox > 0) {
    return { state: 'offline', label: 'Offline — changes queued' };
  }
  if (input.canSync && input.outbox === 0 && input.lastSyncAt) {
    return { state: 'synced', label: 'Synced' };
  }
  return { state: 'local', label: 'Saved locally' };
}

export function SyncStatusBadge({ compact = true }: { compact?: boolean }) {
  const { colors, typography } = useTheme();
  const { syncing, offline, pending, error, canSync, lastSyncAt } = useSync();
  const derived = deriveSyncBadge({
    conflicts: pending.conflicts,
    outbox: pending.outbox,
    syncing,
    offline,
    canSync,
    hasError: Boolean(error),
    lastSyncAt,
  });
  const Icon =
    derived.state === 'attention'
      ? AlertTriangle
      : derived.state === 'syncing'
        ? RefreshCw
        : derived.state === 'offline'
          ? CloudOff
          : derived.state === 'synced'
            ? CheckCircle2
            : HardDrive;
  const color =
    derived.state === 'attention'
      ? colors.danger
      : derived.state === 'offline'
        ? colors.warning
        : derived.state === 'synced'
          ? colors.success
          : derived.state === 'syncing'
            ? colors.accent
            : colors.textSubtle;
  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={`Sync status: ${derived.label}`}
      style={[styles.row, compact ? null : { marginTop: 4 }]}>
      <Icon size={compact ? 13 : 15} color={color} strokeWidth={2.2} />
      <Text style={[typography.tiny, { color, fontWeight: '700' }]} numberOfLines={1}>
        {derived.label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
});
