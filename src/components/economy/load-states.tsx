import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { PrimaryButton } from '@/components/primary-button';
import { radii, spacing, typography, useColors } from '@/theme';

/** Spinner announced to screen readers. */
export function LoadingState({ label }: { label: string }) {
  const colors = useColors();
  return (
    <View
      accessible
      accessibilityLabel={label}
      accessibilityLiveRegion="polite"
      style={styles.center}>
      <ActivityIndicator color={colors.primary} />
    </View>
  );
}

type ErrorStateProps = {
  message: string;
  onRetry: () => void;
  retryLabel?: string;
  /** After a 429 the button stays disabled for this many seconds. */
  retryAfterSeconds?: number;
  /** The failure shown; a new one restarts the wait. */
  cause?: unknown;
};

/** Failure message with its retry button. */
export function ErrorState({
  message,
  onRetry,
  retryLabel = 'Reintentar',
  retryAfterSeconds,
  cause,
}: ErrorStateProps) {
  const colors = useColors();
  const [shown, setShown] = useState(cause);
  const [waiting, setWaiting] = useState(Boolean(retryAfterSeconds));
  if (shown !== cause) {
    setShown(cause);
    setWaiting(Boolean(retryAfterSeconds));
  }

  useEffect(() => {
    if (!waiting || !retryAfterSeconds) return;
    const timer = setTimeout(() => setWaiting(false), retryAfterSeconds * 1000);
    return () => clearTimeout(timer);
  }, [waiting, retryAfterSeconds, cause]);

  return (
    <View style={[styles.card, { backgroundColor: colors.surfaceCard }]}>
      <Text
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        style={[typography.body, { color: colors.textPrimary }]}>
        {message}
      </Text>
      <PrimaryButton label={retryLabel} height={44} disabled={waiting} onPress={onRetry} />
    </View>
  );
}

/** Message for a list without items. */
export function EmptyState({ message }: { message: string }) {
  const colors = useColors();
  return (
    <View style={[styles.card, { backgroundColor: colors.surfaceCard }]}>
      <Text style={[typography.body, { color: colors.textSecondary }]}>{message}</Text>
    </View>
  );
}

/** Visible notice that the data on screen does not come from the server. */
export function DemoNotice({ message }: { message: string }) {
  const colors = useColors();
  return (
    <View
      accessible
      accessibilityRole="summary"
      style={[styles.card, styles.demo, { borderColor: colors.primary }]}>
      <Text style={[typography.label, { color: colors.textPrimary }]}>Modo demostración</Text>
      <Text style={[typography.body, { color: colors.textSecondary }]}>{message}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { paddingVertical: spacing.block, alignItems: 'center' },
  card: { borderRadius: radii.md, gap: spacing.md, padding: spacing.screen },
  demo: { borderWidth: 1, borderStyle: 'dashed' },
});
