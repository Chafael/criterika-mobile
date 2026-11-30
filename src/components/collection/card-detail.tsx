import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { ErrorState, LoadingState } from '@/components/economy/load-states';
import { PrimaryButton } from '@/components/primary-button';
import { collectionErrorMessage, type CollectionCard } from '@/data/collection-api';
import type { CollectionDetail } from '@/data/collection-store';
import { icons } from '@/media';
import { radii, spacing, typography, useColors } from '@/theme';

import { CardArt } from './card-art';
import { cardStatus, stageStatus } from './card-status';
import { EvolutionPurchase } from './evolution-purchase';

type CardDetailProps = {
  detail: Exclude<CollectionDetail, { status: 'closed' }>;
  /** Seconds the store still refuses requests after a 429. */
  retryWait: number | undefined;
  onBack: () => void;
  onRetry: (id: string) => void;
};

/** Detail of a visible card, read again from the server. */
export function CardDetail({ detail, retryWait, onBack, onRetry }: CardDetailProps) {
  const colors = useColors();

  const body = () => {
    if (detail.status === 'loading') return <LoadingState label="Cargando carta" />;
    if (detail.status === 'error') {
      const gone = ['RESOURCE_NOT_FOUND', 'INVALID_CARD_ID'].includes(detail.error.code);
      return gone ? (
        <View style={[styles.card, { backgroundColor: colors.surfaceCard }]}>
          <Text accessibilityRole="alert" style={[typography.body, { color: colors.textPrimary }]}>
            {collectionErrorMessage(detail.error)}
          </Text>
          <PrimaryButton label="Volver a la colección" height={44} onPress={onBack} />
        </View>
      ) : (
        <ErrorState
          message={collectionErrorMessage(detail.error)}
          retryAfterSeconds={retryWait}
          cause={detail.error}
          onRetry={() => onRetry(detail.id)}
        />
      );
    }
    return <CardContent card={detail.card} />;
  };

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={styles.root}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Volver a la lista de cartas"
        hitSlop={12}
        onPress={onBack}
        style={styles.back}>
        <icons.arrowBackLine color={colors.textPrimary} />
        <Text style={[typography.textButton, { color: colors.textPrimary }]}>Mi colección</Text>
      </Pressable>
      {body()}
    </ScrollView>
  );
}

function CardContent({ card }: { card: CollectionCard }) {
  const colors = useColors();
  return (
    <>
      <View style={styles.hero}>
        <CardArt name={card.nombre} mediaId={card.imagenBaseMediaId} size={120} />
      </View>
      <Text accessibilityRole="header" style={[styles.title, { color: colors.textPrimary }]}>
        {card.nombre}
      </Text>
      <Text style={[typography.label, { color: card.obtenida ? colors.textSuccess : colors.textSecondary }]}>
        {cardStatus(card)[0].toUpperCase() + cardStatus(card).slice(1)}
      </Text>
      <Text selectable style={[typography.body, { color: colors.textPrimary }]}>
        {card.descripcion}
      </Text>
      {!card.obtenida && (
        <Text style={[typography.body, { color: colors.textSecondary }]}>
          Aún no obtienes esta carta. Su imagen y sus evoluciones se muestran cuando la consigues.
        </Text>
      )}
      <Text accessibilityRole="header" style={[typography.title, { color: colors.textPrimary }]}>
        Evoluciones
      </Text>
      {card.evoluciones.map((stage) => {
        const status = stageStatus(stage);
        const label = stage.obtenida
          ? `Etapa ${stage.etapa}, ${status}`
          : `Etapa ${stage.etapa}, ${status}, ${stage.costoGemas} gemas`;
        return (
          <View
            key={stage.etapa}
            accessible
            accessibilityLabel={label}
            style={[styles.stage, { backgroundColor: colors.surfaceChip }]}>
            <CardArt name={`${card.nombre}, etapa ${stage.etapa}`} mediaId={stage.imagenMediaId} size={40} />
            <View style={styles.stageText}>
              <Text style={[typography.title, { color: colors.textPrimary }]}>Etapa {stage.etapa}</Text>
              <Text style={[typography.caption, { color: colors.textSecondary }]}>
                {stage.obtenida ? 'Obtenida' : `${status[0].toUpperCase() + status.slice(1)} · ${stage.costoGemas} gemas`}
              </Text>
            </View>
          </View>
        );
      })}
      <EvolutionPurchase card={card} />
    </>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: spacing.screen,
    padding: spacing.screen,
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
  },
  back: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minHeight: 44 },
  card: { gap: spacing.screen, padding: spacing.screen, borderRadius: radii.md },
  hero: { alignItems: 'center' },
  title: { ...typography.title, fontSize: 26, lineHeight: 34 },
  stage: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.screen,
    padding: spacing.screen,
    borderRadius: radii.md,
  },
  stageText: { flex: 1, gap: spacing.xs },
});
