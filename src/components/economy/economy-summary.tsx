import type { FC, ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { SvgProps } from 'react-native-svg';

import { formatCountdown } from '@/hooks/use-economy';
import { icons } from '@/media';
import { radii, shadows, spacing, typography, useColors } from '@/theme';

export type EconomySummaryData = {
  xp: number;
  gems: number;
  streakDays: number;
  lives: { available: number; reserved: number; max: number; nextInSeconds: number | null };
  levelsCompleted: number;
  unitsCompleted: number | null;
  /** Null when the source does not know the collection (demo). */
  collection: { cards: number; evolutions: number; terms: number } | null;
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function livesLine({
  available,
  reserved,
  max,
  nextInSeconds,
}: EconomySummaryData['lives']) {
  return [
    `${available} de ${max}`,
    reserved > 0 ? plural(reserved, 'reservada', 'reservadas') : null,
    nextInSeconds !== null ? `próxima en ${formatCountdown(nextInSeconds)}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Section title ("Heading 2", 1:2354). */
export function SectionTitle({ children }: { children: string }) {
  const colors = useColors();
  return (
    <Text
      accessibilityRole="header"
      accessibilityLabel={children}
      style={[typography.overline, styles.sectionTitle, { color: colors.textSecondary }]}>
      {children.toUpperCase()}
    </Text>
  );
}

/** "Progreso actual" (1:2352): XP, gems and streak. */
export function EconomyStats({
  xp,
  gems,
  streakDays,
}: Pick<EconomySummaryData, 'xp' | 'gems' | 'streakDays'>) {
  const colors = useColors();
  return (
    <View style={styles.section}>
      <SectionTitle>Progreso actual</SectionTitle>
      <View style={styles.stats}>
        <Stat
          Icon={icons.star}
          color={colors.reward}
          value={String(xp)}
          label="XP General"
          accessibilityLabel={`${xp} de XP general`}
        />
        <Stat
          Icon={icons.gems}
          color={colors.gems}
          value={String(gems)}
          label="Gemas"
          accessibilityLabel={`${gems} gemas`}
        />
        <Stat
          Icon={icons.streak}
          color={colors.streak}
          value={plural(streakDays, 'día', 'días')}
          label="Racha"
          accessibilityLabel={`Racha de ${plural(streakDays, 'día', 'días')}`}
        />
      </View>
    </View>
  );
}

type StatProps = {
  Icon: FC<SvgProps>;
  color: string;
  value: string;
  label: string;
  accessibilityLabel: string;
};

/** "XP Stat" / "Gems Stat" / "Streak Stat" (1:2356). */
function Stat({ Icon, color, value, label, accessibilityLabel }: StatProps) {
  const colors = useColors();
  return (
    <View
      accessible
      accessibilityLabel={accessibilityLabel}
      style={[styles.stat, { backgroundColor: colors.surfaceRaised }]}>
      <View style={[styles.iconCircle, { backgroundColor: colors.surfaceChip }]}>
        <Icon color={color} />
      </View>
      <Text style={[typography.title, { color: colors.textPrimary }]}>{value}</Text>
      <Text style={[typography.caption, { color: colors.textSecondary }]}>{label}</Text>
    </View>
  );
}

type ProgressCardProps = EconomySummaryData & { onOpenMovements: () => void };

/** "Tu avance" (35:717): lives, path, collection and the gem movements entry. */
export function ProgressCard({
  lives,
  levelsCompleted,
  unitsCompleted,
  collection,
  onOpenMovements,
}: ProgressCardProps) {
  const colors = useColors();
  const path = [
    plural(levelsCompleted, 'nivel completado', 'niveles completados'),
    unitsCompleted === null
      ? null
      : plural(unitsCompleted, 'unidad completada', 'unidades completadas'),
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <View style={styles.section}>
      <SectionTitle>Tu avance</SectionTitle>
      <View style={[styles.card, { backgroundColor: colors.surfaceRaised }]}>
        <Row Icon={icons.lives} color={colors.lives} title="Vidas" subtitle={livesLine(lives)} />
        <Separator />
        <Row Icon={icons.unitTopic} color={colors.success} title="Tu camino" subtitle={path} />
        {collection && (
          <>
            <Separator />
            <Row
              Icon={icons.tabCartas}
              color={colors.reward}
              title={`Colección: ${plural(collection.cards, 'carta', 'cartas')}`}
              subtitle={`${plural(collection.evolutions, 'evolución', 'evoluciones')} · ${plural(collection.terms, 'término desbloqueado', 'términos desbloqueados')}`}
            />
          </>
        )}
        <Separator />
        <Row
          Icon={icons.history}
          color={colors.gems}
          title="Movimientos de gemas"
          subtitle="Lo que ganaste y gastaste"
          onPress={onOpenMovements}
          trailing={<icons.arrowForward color={colors.textSecondary} />}
        />
      </View>
    </View>
  );
}

type RowProps = {
  Icon: FC<SvgProps>;
  color: string;
  title: string;
  subtitle: string;
  onPress?: () => void;
  trailing?: ReactNode;
};

/** "Fila: Vidas" (64 px, 40 px icon). Pressable rows act as buttons. */
function Row({ Icon, color, title, subtitle, onPress, trailing }: RowProps) {
  const colors = useColors();
  const content = (
    <>
      <View style={[styles.rowIcon, { backgroundColor: colors.surfaceChip }]}>
        <Icon color={color} />
      </View>
      <View style={styles.rowText}>
        <Text style={[typography.label, { color: colors.textPrimary }]}>{title}</Text>
        <Text style={[typography.body, { color: colors.textSecondary }]}>{subtitle}</Text>
      </View>
      {trailing}
    </>
  );
  if (!onPress) {
    return (
      <View accessible accessibilityLabel={`${title}: ${subtitle}`} style={styles.row}>
        {content}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={subtitle}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
      {content}
    </Pressable>
  );
}

function Separator() {
  const colors = useColors();
  return <View style={[styles.separator, { backgroundColor: colors.surfaceTrack }]} />;
}

const styles = StyleSheet.create({
  section: { gap: spacing.md },
  sectionTitle: { paddingHorizontal: spacing.xs },
  stats: { flexDirection: 'row', gap: spacing.xl },
  stat: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: spacing.screen,
    borderRadius: radii.lg,
    boxShadow: shadows.card,
  },
  iconCircle: {
    width: 40,
    height: 40,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.sm,
  },
  card: { borderRadius: radii.lg, boxShadow: shadows.card, overflow: 'hidden' },
  row: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xl,
    paddingHorizontal: spacing.screen,
    paddingVertical: spacing.xl,
  },
  pressed: { opacity: 0.7 },
  rowIcon: {
    width: 40,
    height: 40,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowText: { flex: 1 },
  separator: { height: 1 },
});
