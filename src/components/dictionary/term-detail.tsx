import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { ErrorState, LoadingState } from '@/components/economy/load-states';
import { PrimaryButton } from '@/components/primary-button';
import {
  dictionaryErrorMessage,
  safeSourceUrl,
  type DictionaryTerm,
} from '@/data/dictionary-api';
import type { DictionaryDetail } from '@/data/dictionary-store';
import { icons } from '@/media';
import { radii, spacing, typography, useColors } from '@/theme';

import { dictionaryPalette } from './palette';

type TermDetailProps = {
  detail: Exclude<DictionaryDetail, { status: 'closed' }>;
  /** Seconds the store still refuses requests after a 429. */
  retryWait: number | undefined;
  onBack: () => void;
  onRetry: (id: string) => void;
};

/** Detail of an unlocked term (Figma 35:927), read again from the server. */
export function TermDetail({ detail, retryWait, onBack, onRetry }: TermDetailProps) {
  const colors = useColors();
  const palette = dictionaryPalette(colors);

  const body = () => {
    if (detail.status === 'loading') return <LoadingState label="Cargando término" />;
    if (detail.status === 'error') {
      const gone = ['RESOURCE_NOT_FOUND', 'INVALID_TERM_ID'].includes(detail.error.code);
      return gone ? (
        <View style={[styles.card, { backgroundColor: colors.surfaceCard }]}>
          <Text
            accessibilityRole="alert"
            style={[typography.body, { color: colors.textPrimary }]}>
            {dictionaryErrorMessage(detail.error)}
          </Text>
          <PrimaryButton label="Volver a la lista" height={44} onPress={onBack} />
        </View>
      ) : (
        <ErrorState
          message={dictionaryErrorMessage(detail.error)}
          retryAfterSeconds={retryWait}
          cause={detail.error}
          onRetry={() => onRetry(detail.id)}
        />
      );
    }
    return <TermContent term={detail.term} />;
  };

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={styles.root}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Volver al diccionario"
        hitSlop={12}
        onPress={onBack}
        style={styles.back}>
        <icons.arrowBackLine color={palette.title} />
        <Text style={[typography.textButton, { color: palette.title }]}>Diccionario</Text>
      </Pressable>
      {body()}
    </ScrollView>
  );
}

function TermContent({ term }: { term: DictionaryTerm }) {
  const colors = useColors();
  const palette = dictionaryPalette(colors);
  return (
    <>
      <View style={[styles.pill, { backgroundColor: palette.categoryPill }]}>
        <Text style={[styles.pillText, { color: palette.onCategoryPill }]}>{term.categoria}</Text>
      </View>
      <Text accessibilityRole="header" style={[styles.title, { color: palette.title }]}>
        {term.nombre}
      </Text>
      <Section label="Definición" text={term.definicion} background={palette.definitionCard} />
      <Section label="Ejemplo" text={term.ejemplo} background={palette.exampleCard} />
      <Source url={term.fuenteUrl} />
    </>
  );
}

function Section({ label, text, background }: { label: string; text: string; background: string }) {
  const colors = useColors();
  const palette = dictionaryPalette(colors);
  return (
    <View style={[styles.section, { backgroundColor: background, borderColor: palette.cardBorder }]}>
      <Text style={[styles.sectionLabel, { color: palette.cardLabel }]}>{label}</Text>
      <Text selectable style={[styles.sectionText, { color: palette.title }]}>
        {text}
      </Text>
    </View>
  );
}

/**
 * Source of the term. Only plain HTTP(S) addresses without credentials open;
 * a null source shows no link and any other scheme is refused.
 */
function Source({ url }: { url: string | null }) {
  const colors = useColors();
  const palette = dictionaryPalette(colors);
  const [failed, setFailed] = useState(false);
  const safe = safeSourceUrl(url);

  const note = (message: string) => (
    <Text style={[typography.body, { color: colors.textSecondary }]}>{message}</Text>
  );

  return (
    <View style={[styles.section, { backgroundColor: palette.definitionCard, borderColor: palette.cardBorder }]}>
      <Text style={[styles.sectionLabel, { color: palette.cardLabel }]}>Fuente</Text>
      {url === null && note('Este término no tiene una fuente registrada.')}
      {url !== null &&
        !safe &&
        note('La fuente registrada no es un enlace seguro, por eso no se puede abrir.')}
      {safe && (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={`Abrir fuente: ${new URL(safe).hostname}`}
          accessibilityHint="Se abre en el navegador"
          onPress={async () => {
            setFailed(false);
            try {
              await WebBrowser.openBrowserAsync(safe);
            } catch {
              setFailed(true);
            }
          }}
          style={styles.link}>
          <Text style={[typography.textButton, styles.linkText, { color: colors.tabActive }]}>
            {safe}
          </Text>
        </Pressable>
      )}
      {failed && (
        <Text accessibilityRole="alert" style={[typography.body, { color: colors.lives }]}>
          No pudimos abrir la fuente. Intenta de nuevo más tarde.
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: spacing.xxl,
    padding: spacing.screen,
    paddingBottom: spacing.block * 2,
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
  },
  back: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: spacing.sm,
  },
  card: { borderRadius: radii.md, gap: spacing.md, padding: spacing.screen },
  pill: {
    alignSelf: 'flex-start',
    borderRadius: radii.full,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xs,
  },
  pillText: { ...typography.captionBold, letterSpacing: 0, textTransform: 'uppercase' },
  title: { ...typography.headline, fontSize: 28 },
  section: {
    gap: spacing.sm,
    padding: spacing.screen,
    borderRadius: radii.lg,
    borderWidth: 1,
  },
  sectionLabel: { ...typography.captionBold, letterSpacing: 0, textTransform: 'uppercase' },
  sectionText: { ...typography.body, fontSize: 15, lineHeight: 21 },
  link: { minHeight: 44, justifyContent: 'center' },
  linkText: { textDecorationLine: 'underline' },
});
