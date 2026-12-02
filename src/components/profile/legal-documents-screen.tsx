import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AlertDialog } from '@/components/alert/alert-dialog';
import {
  DocumentViewer,
  documentTitles,
  RegistrationConsent,
} from '@/components/auth/registration-consent';
import { DemoNotice, EmptyState, ErrorState, LoadingState } from '@/components/economy/load-states';
import { PrimaryButton } from '@/components/primary-button';
import { economyErrorMessage } from '@/data/economy-api';
import type { LegalAcceptance } from '@/data/legal-api';
import {
  acceptanceStatus,
  confirmAcceptance,
  dismissAcceptance,
  loadMoreAcceptances,
  openLegalDocuments,
  retryAcceptances,
  retryLegalDocuments,
  setAcceptanceSelection,
  useLegalDocuments,
  waitSeconds,
  type AcceptState,
  type LiveLegal,
} from '@/data/legal-documents-store';
import type { RegistrationDocuments } from '@/data/registration-api';
import { icons } from '@/media';
import { authColors, radii, shadows, spacing, typography, useColors } from '@/theme';

import {
  acceptedCopy,
  acceptProblemCopy,
  legalDate,
  legalDateTime,
  retryableAcceptProblems,
} from './legal-documents-messages';

type DocumentKey = keyof RegistrationDocuments;

/** Re-renders once `until` passes, so a 429 wait unlocks its button. The timer is always cleared. */
function useRerenderAt(until: number | null) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (until === null) return;
    const delay = until - Date.now();
    if (delay <= 0) return;
    const timer = setTimeout(() => setTick((tick) => tick + 1), delay);
    return () => clearTimeout(timer);
  }, [until]);
}

/**
 * Terms and Privacy Notice in force and the account's own acceptances, read
 * from the server each time the screen opens. The texts are never bundled.
 */
export function LegalDocumentsScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const state = useLegalDocuments();
  const [open, setOpen] = useState<DocumentKey | null>(null);

  useEffect(() => {
    void openLegalDocuments();
  }, []);

  const live = state.mode === 'live' ? state : null;
  const history = live?.history;
  const showList = history !== undefined && (history.status === 'ready' || history.items.length > 0);
  const shown = open && live?.documents.value ? live.documents.value[open] : null;

  return (
    <View style={[styles.root, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Volver"
          hitSlop={12}
          onPress={() => router.back()}
          style={styles.back}>
          <icons.arrowBack color={colors.textPrimary} />
        </Pressable>
        <Text accessibilityRole="header" style={[typography.headline, { color: colors.textPrimary }]}>
          Documentos legales
        </Text>
      </View>
      <FlatList
        data={showList ? history.items : []}
        keyExtractor={(item) => item.id}
        contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + spacing.block }]}
        ListHeaderComponent={
          live ? (
            <LiveHeader state={live} onOpen={setOpen} />
          ) : (
            <DemoNotice message="Los documentos y tus aceptaciones se consultan con una cuenta del servidor. Conecta la app a la API para verlos." />
          )
        }
        ListFooterComponent={live && showList ? <ListFooter state={live} /> : undefined}
        renderItem={({ item }) =>
          live ? <AcceptanceRow acceptance={item} documents={live.documents.value} /> : null
        }
      />
      {shown && open ? (
        <DocumentViewer title={documentTitles[open]} document={shown} onClose={() => setOpen(null)} />
      ) : null}
      {live ? <AcceptDialog accept={live.accept} /> : null}
    </View>
  );
}

function LiveHeader({ state, onOpen }: { state: LiveLegal; onOpen: (key: DocumentKey) => void }) {
  const colors = useColors();
  useRerenderAt(state.documents.retryAt);
  useRerenderAt(state.history.retryAt);
  const { documents, history } = state;

  return (
    <View style={styles.gap}>
      <Text style={[typography.overline, { color: colors.textSecondary }]}>VERSIONES VIGENTES</Text>
      {documents.value ? (
        (['terminos', 'avisoPrivacidad'] as const).map((key) => (
          <DocumentRow key={key} documentKey={key} documents={documents.value!} onOpen={onOpen} />
        ))
      ) : documents.status === 'error' ? (
        <ErrorState
          message={economyErrorMessage(documents.error)}
          retryAfterSeconds={waitSeconds(documents.retryAt)}
          cause={documents.error}
          onRetry={() => void retryLegalDocuments()}
        />
      ) : (
        <LoadingState label="Cargando documentos vigentes" />
      )}
      <AcceptanceBlock state={state} />
      <Text accessibilityRole="header" style={[typography.overline, { color: colors.textSecondary }]}>
        HISTORIAL DE ACEPTACIONES
      </Text>
      {history.status === 'error' ? (
        <ErrorState
          message={economyErrorMessage(history.error)}
          retryAfterSeconds={waitSeconds(history.retryAt)}
          cause={history.error}
          onRetry={() => void retryAcceptances()}
        />
      ) : history.status !== 'ready' && history.items.length === 0 ? (
        <LoadingState label="Cargando historial" />
      ) : history.status === 'ready' && history.items.length === 0 ? (
        <EmptyState message="Todavía no hay aceptaciones registradas." />
      ) : null}
    </View>
  );
}

function DocumentRow({
  documentKey,
  documents,
  onOpen,
}: {
  documentKey: DocumentKey;
  documents: RegistrationDocuments;
  onOpen: (key: DocumentKey) => void;
}) {
  const colors = useColors();
  const document = documents[documentKey];
  const title = documentTitles[documentKey];
  const published = document.publicadoEn ? ` · publicada el ${legalDate(document.publicadoEn)}` : '';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Leer ${title}, versión ${document.version}`}
      onPress={() => onOpen(documentKey)}
      style={[styles.row, { backgroundColor: colors.surfaceRaised }]}>
      <View style={[styles.rowIcon, { backgroundColor: colors.surfaceChip }]}>
        <icons.clipboard color={colors.textPrimary} />
      </View>
      <View style={styles.flex}>
        <Text style={[typography.label, { color: colors.textPrimary }]}>{title}</Text>
        <Text style={[typography.caption, { color: colors.textSecondary }]}>
          Versión {document.version}
          {published}
        </Text>
      </View>
      <icons.chevronForward color={colors.textSecondary} />
    </Pressable>
  );
}

/** Asks for a new acceptance only when the history does not cover the versions in force. */
function AcceptanceBlock({ state }: { state: LiveLegal }) {
  const colors = useColors();
  useRerenderAt(state.acceptRetryAt);
  const status = acceptanceStatus(state);
  if (status.kind === 'unknown') return null;
  if (status.kind === 'current')
    return (
      <View style={[styles.notice, { backgroundColor: colors.successContainer }]}>
        <icons.check width={16} height={16} color={colors.onSuccessContainer} />
        <Text style={[typography.label, styles.flex, { color: colors.onSuccessContainer }]}>
          Aceptaste las versiones vigentes.
        </Text>
      </View>
    );
  const documents = state.documents.value!;
  const submitting = state.accept.status === 'submitting';
  const wait = waitSeconds(state.acceptRetryAt);
  const ready = state.selection.terms && state.selection.privacy && !submitting && wait === undefined;
  return (
    <View style={[styles.consent, { backgroundColor: authColors.background }]}>
      <Text style={[typography.label, { color: authColors.textPrimary }]}>
        {status.required ? 'Hay versiones nuevas por aceptar' : 'Hay versiones nuevas publicadas'}
      </Text>
      <Text style={[typography.body, { color: authColors.textSecondary }]}>
        {status.required
          ? 'Mientras no las aceptes no podrás iniciar partidas nuevas ni comprar. Léelas y marca las dos casillas.'
          : 'Estas versiones no exigen una nueva aceptación, pero puedes registrarla si lo deseas.'}
      </Text>
      <RegistrationConsent
        documents={documents}
        selection={state.selection}
        onChange={setAcceptanceSelection}
      />
      <PrimaryButton
        label={submitting ? 'Registrando…' : wait ? `Espera ${wait} s` : 'Aceptar versiones vigentes'}
        accessibilityLabel="Aceptar versiones vigentes"
        disabled={!ready}
        height={48}
        onPress={() => void confirmAcceptance()}
      />
    </View>
  );
}

function AcceptanceRow({
  acceptance,
  documents,
}: {
  acceptance: LegalAcceptance;
  documents: RegistrationDocuments | null;
}) {
  const colors = useColors();
  const inForce =
    documents !== null &&
    acceptance.termsVersionId === documents.terminos.id &&
    acceptance.noticeVersionId === documents.avisoPrivacidad.id;
  return (
    <View style={[styles.row, { backgroundColor: colors.surfaceRaised }]}>
      <View style={[styles.rowIcon, { backgroundColor: colors.surfaceChip }]}>
        <icons.history color={colors.textPrimary} />
      </View>
      <View style={styles.flex}>
        <Text style={[typography.label, { color: colors.textPrimary }]}>
          {inForce ? 'Versiones vigentes' : 'Versiones anteriores'}
        </Text>
        <Text style={[typography.body, { color: colors.textSecondary }]}>
          Aceptada el {legalDateTime(acceptance.acceptedAt)}
        </Text>
        <Text style={[typography.caption, { color: colors.textSecondary }]}>
          {acceptance.ip ? `IP registrada: ${acceptance.ip}` : 'IP depurada conforme a la retención'}
        </Text>
      </View>
    </View>
  );
}

function ListFooter({ state }: { state: LiveLegal }) {
  const { history } = state;
  if (history.status === 'loading') return <LoadingState label="Actualizando historial" />;
  if (history.more === 'loading') return <LoadingState label="Cargando más aceptaciones" />;
  if (history.more === 'error') {
    const invalidCursor = history.moreError?.code === 'INVALID_CURSOR';
    return (
      <ErrorState
        message={economyErrorMessage(history.moreError)}
        retryLabel={invalidCursor ? 'Volver a cargar' : 'Reintentar'}
        retryAfterSeconds={waitSeconds(history.retryAt)}
        cause={history.moreError}
        onRetry={() => void retryAcceptances()}
      />
    );
  }
  if (history.nextCursor)
    return (
      <PrimaryButton label="Cargar más aceptaciones" height={44} onPress={() => void loadMoreAcceptances()} />
    );
  return null;
}

function AcceptDialog({ accept }: { accept: AcceptState }) {
  useRerenderAt(accept.status === 'failed' ? accept.retryAt : null);
  if (accept.status === 'idle' || accept.status === 'submitting') return null;
  if (accept.status === 'accepted')
    return <AlertDialog visible {...acceptedCopy} primaryLabel="Entendido" onPrimary={dismissAcceptance} />;
  const wait = waitSeconds(accept.retryAt);
  const copy = acceptProblemCopy(accept.problem, wait);
  if (accept.problem === 'outdated')
    return <AlertDialog visible {...copy} primaryLabel="Revisar" onPrimary={dismissAcceptance} />;
  if (!retryableAcceptProblems.has(accept.problem))
    return <AlertDialog visible {...copy} primaryLabel="Entendido" onPrimary={dismissAcceptance} />;
  return (
    <AlertDialog
      visible
      {...copy}
      primaryLabel={wait ? `Espera ${wait} s` : 'Reintentar'}
      primaryDisabled={wait !== undefined}
      onPrimary={() => void confirmAcceptance()}
      secondaryLabel="Cancelar"
      onSecondary={dismissAcceptance}
    />
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xl,
    paddingHorizontal: spacing.screen,
    paddingVertical: spacing.xl,
  },
  back: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  list: {
    gap: spacing.md,
    padding: spacing.screen,
    width: '100%',
    maxWidth: 540,
    alignSelf: 'center',
  },
  gap: { gap: spacing.md },
  flex: { flex: 1 },
  row: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xl,
    padding: spacing.xl,
    borderRadius: radii.lg,
    boxShadow: shadows.card,
  },
  rowIcon: {
    width: 40,
    height: 40,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    borderRadius: radii.md,
    padding: spacing.xl,
  },
  consent: {
    gap: spacing.md,
    padding: spacing.xl,
    borderRadius: radii.lg,
    boxShadow: shadows.card,
  },
});
