import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AlertCard, type AlertContent } from '@/components/alert/alert-card';
import { AlertDialog } from '@/components/alert/alert-dialog';
import { PrimaryButton } from '@/components/primary-button';
import type { CollectionCard, CollectionStage } from '@/data/collection-api';
import { useEconomy } from '@/data/economy-store';
import {
  evolutionConfirmationCopy,
  evolutionConfirmedCopy,
  evolutionRejectedCopy,
  evolutionUncertainCopy,
  evolutionWaitingCopy,
} from '@/data/evolution-shop-messages';
import {
  buyEvolution,
  dismissEvolutionResult,
  openEvolutionIntent,
  refreshEvolutionBalance,
  resumeEvolutionPurchase,
  useEvolutionShop,
} from '@/data/evolution-shop-store';
import { useRetryCountdown } from '@/hooks/use-retry-countdown';
import { spacing } from '@/theme';

/** The next stage the server marks as structurally available for an acquired card. */
function nextStage(card: CollectionCard): CollectionStage | undefined {
  if (!card.obtenida) return undefined;
  return card.evoluciones.find((stage) => !stage.obtenida && stage.disponible);
}

/**
 * Evolution purchase of the open card. The balance shown in the confirmation
 * is the shared server economy; the result only appears once the server
 * confirms it, and an open intent is always resumed with its own key.
 */
export function EvolutionPurchase({ card }: { card: CollectionCard }) {
  const { purchase } = useEvolutionShop();
  const economy = useEconomy();
  const [confirming, setConfirming] = useState<CollectionStage | null>(null);
  const intent = openEvolutionIntent(purchase);
  const waitSeconds = useRetryCountdown(
    intent,
    purchase.status === 'waiting' || purchase.status === 'uncertain'
      ? purchase.error.retryAfterSeconds
      : undefined,
  );
  const gems = economy.mode === 'live' ? (economy.economy?.gemas ?? null) : null;
  const stage = nextStage(card);

  const status = (): {
    copy: AlertContent;
    label: string;
    disabled?: boolean;
    onPress: () => void;
    secondary?: { label: string; onPress: () => void };
  } | null => {
    switch (purchase.status) {
      case 'uncertain':
        return {
          copy: evolutionUncertainCopy,
          label: 'Reintentar compra pendiente',
          onPress: () => void resumeEvolutionPurchase(),
        };
      case 'waiting':
        return {
          copy: evolutionWaitingCopy(purchase.error, waitSeconds || undefined),
          label: waitSeconds > 0 ? `Reintentar en ${waitSeconds} s` : 'Reintentar compra pendiente',
          disabled: waitSeconds > 0,
          onPress: () => void resumeEvolutionPurchase(),
        };
      case 'confirmed':
        if (purchase.receipt.cartaId !== card.id) return null;
        return {
          copy: evolutionConfirmedCopy(purchase.receipt, purchase.balance, gems),
          ...(purchase.balance === 'failed'
            ? {
                // The purchase stays confirmed: only the balance is read again.
                label: 'Actualizar saldo',
                onPress: () => void refreshEvolutionBalance(),
                secondary: { label: 'Entendido', onPress: dismissEvolutionResult },
              }
            : { label: 'Entendido', onPress: dismissEvolutionResult }),
        };
      case 'rejected':
        return purchase.cardId === card.id
          ? {
              copy: evolutionRejectedCopy(purchase.error),
              label: 'Entendido',
              onPress: dismissEvolutionResult,
            }
          : null;
      default:
        return null;
    }
  };

  const shown = status();

  return (
    <View style={styles.root}>
      {shown && (
        <View accessibilityLiveRegion="polite">
          <AlertCard
            variant="dialog"
            {...shown.copy}
            primaryLabel={shown.label}
            primaryDisabled={shown.disabled}
            onPrimary={shown.onPress}
            secondaryLabel={shown.secondary?.label}
            onSecondary={shown.secondary?.onPress}
          />
        </View>
      )}
      {purchase.status === 'submitting' && (
        <PrimaryButton label="Enviando compra" height={44} disabled onPress={() => undefined} />
      )}
      {!intent && stage && (
        <PrimaryButton
          label={`Desbloquear etapa ${stage.etapa} por ${stage.costoGemas} gemas`}
          height={44}
          onPress={() => setConfirming(stage)}
        />
      )}
      <AlertDialog
        visible={confirming !== null}
        {...(confirming ? evolutionConfirmationCopy(confirming, gems) : { title: '', message: '' })}
        primaryLabel={confirming ? `Comprar por ${confirming.costoGemas} gemas` : ''}
        onPrimary={() => {
          if (!confirming) return;
          setConfirming(null);
          void buyEvolution(card.id, confirming.etapa);
        }}
        secondaryLabel="Cancelar"
        onSecondary={() => setConfirming(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: spacing.screen },
});
