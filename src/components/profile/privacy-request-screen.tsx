import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AlertDialog } from '@/components/alert/alert-dialog';
import { DemoNotice, ErrorState, LoadingState } from '@/components/economy/load-states';
import { PrimaryButton } from '@/components/primary-button';
import type { PrivacyCase } from '@/data/privacy-api';
import {
  dismissPrivacyMessage,
  openPrivacyRequest,
  sendPrivacyMessage,
  usePrivacy,
  waitSeconds,
  type MessageState,
} from '@/data/privacy-store';
import { radii, shadows, spacing, typography, useColors } from '@/theme';

import {
  correctionLabels,
  detailErrorMessage,
  messageProblemCopy,
  privacyDate,
  privacyDateTime,
  requestTypeLabels,
  resultLabels,
  scopeLabels,
  stateLabels,
} from './privacy-messages';
import { EvidenceSection } from './evidence-section';
import {
  PrivacyField,
  privacyStyles,
  ScreenHeader,
  SectionTitle,
  useRerenderAt,
} from './privacy-ui';

/** One own request: state, deadlines, resolution and messages, read from the server. */
export function PrivacyRequestScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const requestId = typeof id === 'string' ? id : '';
  const state = usePrivacy();

  useEffect(() => {
    if (requestId) void openPrivacyRequest(requestId);
  }, [requestId]);

  const live = state.mode === 'live' ? state : null;
  const detail = live?.detail.requestId === requestId ? live.detail : null;
  useRerenderAt(detail?.retryAt ?? null);

  let body;
  if (!live)
    body = (
      <DemoNotice message="Las solicitudes de privacidad se consultan con una cuenta del servidor." />
    );
  else if (detail?.value)
    body = <CaseDetail item={detail.value} message={live.message} retryAt={live.messageRetryAt} />;
  else if (detail?.status === 'error')
    body = (
      <ErrorState
        message={detailErrorMessage(detail.error)}
        retryAfterSeconds={waitSeconds(detail.retryAt)}
        cause={detail.error}
        onRetry={() => void openPrivacyRequest(requestId)}
      />
    );
  else body = <LoadingState label="Cargando solicitud" />;

  return (
    <View
      style={[privacyStyles.root, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <ScreenHeader title="Solicitud de privacidad" />
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          privacyStyles.list,
          { paddingBottom: insets.bottom + spacing.block },
        ]}>
        {body}
        {detail?.value && detail.status === 'error' ? (
          <ErrorState
            message={detailErrorMessage(detail.error)}
            retryAfterSeconds={waitSeconds(detail.retryAt)}
            cause={detail.error}
            onRetry={() => void openPrivacyRequest(requestId)}
          />
        ) : null}
      </ScrollView>
      {live ? <MessageDialog message={live.message} requestId={requestId} /> : null}
    </View>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  const colors = useColors();
  return (
    <View style={styles.line}>
      <Text style={[typography.caption, { color: colors.textSecondary }]}>{label}</Text>
      <Text style={[typography.body, { color: colors.textPrimary }]}>{value}</Text>
    </View>
  );
}

function CaseDetail({
  item,
  message,
  retryAt,
}: {
  item: PrivacyCase;
  message: MessageState;
  retryAt: number | null;
}) {
  const colors = useColors();
  const card = [privacyStyles.card, styles.raised, { backgroundColor: colors.surfaceRaised }];
  return (
    <View style={privacyStyles.gap}>
      <View style={card}>
        <Text style={[typography.label, { color: colors.textPrimary }]}>
          {requestTypeLabels[item.type]}
        </Text>
        <View style={[styles.badge, { backgroundColor: colors.surfaceChip }]}>
          <Text style={[typography.label, { color: colors.textPrimary }]}>
            {stateLabels[item.state]}
          </Text>
        </View>
        <Line label="Folio" value={item.folio} />
        <Line label="Alcance" value={scopeLabels[item.scope]} />
        <Line label="Recibida" value={privacyDateTime(item.createdAt)} />
        <Line label="Respuesta a más tardar" value={privacyDate(item.responseDueAt)} />
        {item.executionDueAt ? (
          <Line label="Ejecución a más tardar" value={privacyDate(item.executionDueAt)} />
        ) : null}
        {item.completedAt ? (
          <Line label="Completada" value={privacyDateTime(item.completedAt)} />
        ) : null}
        <Line
          label="Identidad"
          value={item.identityVerified ? 'Verificada' : 'Pendiente de verificar por el responsable'}
        />
        <Line label="Descripción" value={item.description} />
        {item.corrections.map((correction) => (
          <Text key={correction.campo} style={[typography.body, { color: colors.textPrimary }]}>
            {`${correctionLabels[correction.campo]}: ${correction.valor}`}
          </Text>
        ))}
      </View>

      {item.resolution ? (
        <View style={card}>
          <SectionTitle>RESOLUCIÓN</SectionTitle>
          <Text style={[typography.label, { color: colors.textPrimary }]}>
            {resultLabels[item.resolution.result]}
          </Text>
          <Text style={[typography.body, { color: colors.textPrimary }]}>
            {item.resolution.reason}
          </Text>
          <Line label="Fundamento" value={item.resolution.basis} />
          {item.resolution.blockedUntil ? (
            <Line
              label="Datos bloqueados hasta"
              value={privacyDate(item.resolution.blockedUntil)}
            />
          ) : null}
          {item.resolution.retainedData.length > 0 ? (
            <Line label="Datos conservados" value={item.resolution.retainedData.join(', ')} />
          ) : null}
        </View>
      ) : null}

      <EvidenceSection channel="player" requestId={item.id} closed={item.state === 'COMPLETADA'} />

      <SectionTitle>MENSAJES</SectionTitle>
      {item.messages.length === 0 ? (
        <Text style={[typography.body, { color: colors.textSecondary }]}>
          Todavía no hay mensajes.
        </Text>
      ) : (
        item.messages.map((entry) => (
          <View
            key={entry.id}
            style={[privacyStyles.card, { backgroundColor: colors.surfaceCard }]}>
            <Text style={[typography.caption, { color: colors.textSecondary }]}>
              {privacyDateTime(entry.createdAt)}
            </Text>
            <Text style={[typography.body, { color: colors.textPrimary }]}>{entry.text}</Text>
          </View>
        ))
      )}
      {item.state === 'COMPLETADA' ? (
        <Text style={[typography.body, { color: colors.textSecondary }]}>
          La solicitud está completada; ya no admite mensajes.
        </Text>
      ) : (
        <MessageComposer requestId={item.id} message={message} retryAt={retryAt} />
      )}
    </View>
  );
}

function MessageComposer({
  requestId,
  message,
  retryAt,
}: {
  requestId: string;
  message: MessageState;
  retryAt: number | null;
}) {
  const [text, setText] = useState('');
  const sending = message.status === 'sending';
  useRerenderAt(retryAt);
  const wait = waitSeconds(retryAt);

  // A message the server saved clears the box; a failed one keeps it to retry with the same key.
  function send() {
    void sendPrivacyMessage(requestId, text).then((saved) => {
      if (saved) setText('');
    });
  }

  return (
    <View style={privacyStyles.gap}>
      <PrivacyField
        label="Mensaje para el responsable"
        multiline
        maxLength={2000}
        value={text}
        editable={!sending}
        onChangeText={setText}
      />
      <PrimaryButton
        label={sending ? 'Enviando…' : wait ? `Espera ${wait} s` : 'Enviar mensaje'}
        accessibilityLabel="Enviar mensaje"
        disabled={sending || !text.trim() || wait !== undefined}
        height={44}
        onPress={send}
      />
    </View>
  );
}

function MessageDialog({ message, requestId }: { message: MessageState; requestId: string }) {
  useRerenderAt(message.status === 'failed' ? message.retryAt : null);
  if (message.status !== 'failed' || message.requestId !== requestId) return null;
  const wait = waitSeconds(message.retryAt);
  // The text stays in the box: sending it again reuses the key while the outcome is unknown.
  return (
    <AlertDialog
      visible
      {...messageProblemCopy(message.problem, wait)}
      primaryLabel="Entendido"
      onPrimary={dismissPrivacyMessage}
    />
  );
}

const styles = StyleSheet.create({
  raised: { boxShadow: shadows.card },
  line: { gap: spacing.xxs },
  badge: {
    alignSelf: 'flex-start',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radii.md,
  },
});
