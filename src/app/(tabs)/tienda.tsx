import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { AlertBanner } from '@/components/alert/alert-banner';
import type { AlertContent } from '@/components/alert/alert-card';
import { AlertDialog } from '@/components/alert/alert-dialog';
import { DemoNotice } from '@/components/demo-notice';
import { ErrorState, LoadingState } from '@/components/economy/load-states';
import { PrimaryButton } from '@/components/primary-button';
import { LifePackageCard } from '@/components/shop/life-package-card';
import { ShopHeader } from '@/components/shop/shop-header';
import {
  demoLifePackages,
  demoMaxLives,
  purchaseDemoLives,
  useDemoProgress,
} from '@/data/demo-progress';
import { economyErrorMessage } from '@/data/economy-api';
import { useEconomy, type EconomyState } from '@/data/economy-store';
import { useDemoPlayer } from '@/data/level-path';
import type { LifePackage } from '@/data/life-shop-api';
import {
  blockText,
  confirmationCopy,
  confirmedCopy,
  lifePackageCopy,
  livesText,
  rejectedCopy,
  sortedBlocks,
  uncertainCopy,
  waitingCopy,
} from '@/data/life-shop-messages';
import {
  buyLives,
  dismissPurchaseResult,
  loadLifePackages,
  openIntent,
  resumePurchase,
  useLifeShop,
} from '@/data/life-shop-store';
import { useNextLifeCountdown, useRefreshEconomyOnFocus } from '@/hooks/use-economy';
import { useRetryCountdown } from '@/hooks/use-retry-countdown';
import { images } from '@/media';
import { radii, spacing, typography, useColors } from '@/theme';

type Live = Extract<EconomyState, { mode: 'live' }>;

/** "13. Tienda (Móvil)" (Figma 1:584). */
export default function Tienda() {
  const economy = useEconomy();
  useRefreshEconomyOnFocus();
  return economy.mode === 'live' ? <LiveShop live={economy} /> : <DemoShop />;
}

function SectionHeading() {
  const colors = useColors();
  return (
    <View style={styles.heading}>
      <Text accessibilityRole="header" style={[typography.title, { color: colors.textPrimary }]}>
        Paquetes de vidas
      </Text>
      <Text
        style={[
          typography.caption,
          styles.chip,
          { backgroundColor: colors.surfaceChip, color: colors.textSecondary },
        ]}>
        Recargas inmediatas
      </Text>
    </View>
  );
}

function LiveShop({ live }: { live: Live }) {
  const colors = useColors();
  const shop = useLifeShop();
  const { purchase } = shop;
  const [selected, setSelected] = useState<LifePackage>();
  const [uncertainHidden, setUncertainHidden] = useState(false);
  const countdown = useNextLifeCountdown(
    live.economy?.vidas ?? null,
    live.economy?.calculadaEn ?? null,
    live.receivedAt,
  );

  // Coming back to the shop reloads the packages and resumes an interrupted
  // purchase; the store holds it back until Retry-After has passed.
  useFocusEffect(
    useCallback(() => {
      void loadLifePackages();
      if (hasOpenIntent()) void resumePurchase();
    }, []),
  );

  const intent = openIntent(purchase);
  const waitSeconds = useRetryCountdown(
    intent,
    purchase.status === 'waiting' || purchase.status === 'uncertain'
      ? purchase.error.retryAfterSeconds
      : undefined,
  );
  const retryLabel = (busy: boolean) =>
    waitSeconds > 0
      ? `Espera ${waitSeconds} s para reintentar`
      : busy
        ? 'Consultando…'
        : 'Consultar de nuevo';
  const resolving = purchase.status === 'submitting' && purchase.error !== null;
  const uncertainVisible = !uncertainHidden && (purchase.status === 'uncertain' || resolving);
  const banner: AlertContent | null =
    purchase.status === 'confirmed'
      ? confirmedCopy(purchase.receipt)
      : purchase.status === 'rejected' && purchase.error.code === 'LIFE_CAP_EXCEEDED'
        ? rejectedCopy(purchase.error)
        : null;
  const rejection =
    purchase.status === 'rejected' && purchase.error.code !== 'LIFE_CAP_EXCEEDED'
      ? purchase.error
      : null;

  const confirm = () => {
    if (!selected) return;
    const pack = selected;
    setSelected(undefined);
    setUncertainHidden(false);
    void buyLives(pack.id);
  };

  const retry = () => {
    setUncertainHidden(false);
    void resumePurchase();
  };

  const maxLives = live.economy?.vidas.maximo ?? 5;
  const { packages } = shop;

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={styles.root}>
        <View style={styles.content}>
          <ShopHeader nextLifeSeconds={countdown} />
          {live.economy ? (
            <Text
              accessibilityLabel={`Saldo: ${live.economy.gemas} gemas, ${live.economy.vidas.disponibles} de ${live.economy.vidas.maximo} vidas`}
              style={[typography.label, { color: colors.textPrimary }]}>
              Tienes {live.economy.gemas} gemas y {live.economy.vidas.disponibles} de{' '}
              {live.economy.vidas.maximo} vidas.
            </Text>
          ) : null}
          <SectionHeading />
          {intent && !uncertainVisible ? (
            <PendingNotice
              content={
                purchase.status === 'waiting'
                  ? waitingCopy(purchase.error, waitSeconds)
                  : uncertainCopy
              }
              label={retryLabel(purchase.status === 'submitting')}
              disabled={purchase.status === 'submitting' || waitSeconds > 0}
              onRetry={retry}
            />
          ) : null}
          {packages.packages ? (
            packages.packages.map((item) => {
              const copy = lifePackageCopy[item.id];
              return (
                <LifePackageCard
                  key={item.id}
                  title={copy.title}
                  tagline={copy.tagline}
                  badge={copy.badge}
                  lives={item.vidas}
                  cost={item.costoGemas}
                  blocks={
                    item.disponible
                      ? []
                      : sortedBlocks(item.motivosBloqueo).map((block) => blockText(block, maxLives))
                  }
                  busy={intent !== null}
                  buying={purchase.status === 'submitting' && intent?.packageId === item.id}
                  onSelect={() => setSelected(item)}
                />
              );
            })
          ) : packages.error ? (
            <ErrorState
              message={economyErrorMessage(packages.error)}
              retryAfterSeconds={packages.error.retryAfterSeconds}
              cause={packages.error}
              onRetry={() => void loadLifePackages()}
            />
          ) : (
            <LoadingState label="Cargando los paquetes" />
          )}
        </View>
      </ScrollView>
      <AlertBanner alert={banner} onDismiss={dismissPurchaseResult} />
      <AlertDialog
        visible={!!selected}
        {...(selected ? confirmationCopy(selected, live.economy) : { title: '', message: '' })}
        primaryLabel={selected ? `Comprar por ${selected.costoGemas} gemas` : ''}
        onPrimary={confirm}
        secondaryLabel="Cancelar"
        onSecondary={() => setSelected(undefined)}
        onRequestClose={() => setSelected(undefined)}
      />
      <AlertDialog
        visible={uncertainVisible}
        {...uncertainCopy}
        primaryLabel={retryLabel(resolving)}
        primaryDisabled={resolving || waitSeconds > 0}
        onPrimary={retry}
        secondaryLabel="Cerrar"
        onSecondary={() => setUncertainHidden(true)}
        onRequestClose={() => setUncertainHidden(true)}
      />
      <AlertDialog
        visible={rejection !== null}
        {...(rejection ? rejectedCopy(rejection) : { title: '', message: '' })}
        primaryLabel={rejection?.code === 'INSUFFICIENT_GEMS' ? 'Ir a los niveles' : 'Entendido'}
        onPrimary={() => {
          const toLevels = rejection?.code === 'INSUFFICIENT_GEMS';
          dismissPurchaseResult();
          if (toLevels) router.push('/');
        }}
        secondaryLabel={rejection?.code === 'INSUFFICIENT_GEMS' ? 'Cerrar' : undefined}
        onSecondary={dismissPurchaseResult}
        onRequestClose={dismissPurchaseResult}
      />
    </View>
  );
}

function hasOpenIntent() {
  return openIntent() !== null;
}

/** An unresolved purchase, shown in place while its dialog is closed. */
function PendingNotice({
  content,
  label,
  disabled,
  onRetry,
}: {
  content: AlertContent;
  label: string;
  disabled: boolean;
  onRetry: () => void;
}) {
  const colors = useColors();
  return (
    <View
      accessibilityLiveRegion="polite"
      style={[styles.notice, { backgroundColor: colors.surfaceCard }]}>
      <Text style={[typography.title, { color: colors.textPrimary }]}>{content.title}</Text>
      <Text style={[typography.body, { color: colors.textSecondary }]}>{content.message}</Text>
      <PrimaryButton
        label={label}
        accessibilityHint="Reintenta la misma compra sin cobrarla dos veces"
        height={48}
        disabled={disabled}
        onPress={onRetry}
      />
    </View>
  );
}

/** Demo mode: local packages, clearly marked, never mixed with server data. */
function DemoShop() {
  const colors = useColors();
  const player = useDemoPlayer();
  const progress = useDemoProgress(player);
  const [pack, setPack] = useState<(typeof demoLifePackages)[number]>();
  const [notice, setNotice] = useState('');
  return (
    <ScrollView contentContainerStyle={[styles.root, { backgroundColor: colors.background }]}>
      <View style={styles.content}>
        <ShopHeader nextLifeSeconds={null} />
        <DemoNotice message="Las compras y los saldos de esta tienda son de prueba." />
        <Text style={[typography.body, { color: colors.textSecondary }]}>
          Usa tus gemas de demostración para recuperar hasta {demoMaxLives} vidas.
        </Text>
        <SectionHeading />
        {demoLifePackages.map((item) => {
          const id = item.lives === 1 ? 'VIDA_1' : item.lives === 3 ? 'VIDAS_3' : 'VIDAS_5';
          const copy = lifePackageCopy[id];
          const blocks = [
            ...(progress.lives + item.lives > demoMaxLives
              ? [blockText('LIMITE_VIDAS', demoMaxLives)]
              : []),
            ...(progress.gems < item.gems ? [blockText('SALDO_INSUFICIENTE', demoMaxLives)] : []),
          ];
          return (
            <LifePackageCard
              key={item.lives}
              title={copy.title}
              tagline={copy.tagline}
              badge={copy.badge}
              lives={item.lives}
              cost={item.gems}
              blocks={blocks}
              onSelect={() => setPack(item)}
            />
          );
        })}
        {notice ? (
          <Text
            accessibilityLiveRegion="polite"
            style={[typography.label, { color: colors.textPrimary }]}>
            {notice}
          </Text>
        ) : null}
      </View>
      <AlertDialog
        visible={!!pack}
        title={pack ? `¿Comprar ${livesText(pack.lives)}?` : ''}
        message={pack ? `El paquete cuesta ${pack.gems} gemas de demostración.` : ''}
        mascot={images.mascotaSaludando}
        primaryLabel={pack ? `Comprar por ${pack.gems} gemas` : ''}
        secondaryLabel="Cancelar"
        onPrimary={() => {
          if (!pack) return;
          const result = purchaseDemoLives(player, pack.lives);
          setPack(undefined);
          setNotice(
            result === 'purchased'
              ? 'Vidas de demostración disponibles en tu camino.'
              : result === 'limit'
                ? 'El paquete supera el límite de vidas.'
                : 'Gemas insuficientes.',
          );
        }}
        onSecondary={() => setPack(undefined)}
        onRequestClose={() => setPack(undefined)}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  root: { flexGrow: 1, padding: spacing.screen },
  content: { gap: spacing.screen, width: '100%', maxWidth: 540, alignSelf: 'center' },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  chip: {
    borderRadius: radii.full,
    overflow: 'hidden',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  notice: { borderRadius: radii.md, gap: spacing.md, padding: spacing.screen },
});
