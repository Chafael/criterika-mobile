import { Text, View } from 'react-native';

import { PrimaryButton } from '@/components/primary-button';
import {
  discardEvidenceSelection,
  evidenceWaitSeconds,
  pickEvidence,
  uploadEvidence,
  useEvidence,
  type EvidenceChannel,
  type EvidenceProblem,
} from '@/data/evidence-store';
import { EVIDENCE_MAX_FILES } from '@/data/media-api';
import { typography, useColors } from '@/theme';

import { profilePalette } from './palette';
import { privacyStyles, SectionTitle, useRerenderAt } from './privacy-ui';

export const evidenceProblemMessages: Record<EvidenceProblem, string> = {
  'too-large': 'El archivo pesa más de 10 MiB. Elige uno más ligero.',
  unsupported: 'Solo se aceptan imágenes (PNG, JPEG o WebP) y PDF.',
  'too-many': 'Ya adjuntaste cinco documentos, que es el máximo por solicitud.',
  invalid:
    'El servidor no aceptó el archivo: puede estar dañado, tener contenido activo, ser demasiado grande de lado o la solicitud ya tiene cinco documentos.',
  uncertain:
    'No sabemos si se recibió porque la conexión falló. Reintenta: se envía el mismo archivo y no se duplica.',
  'rate-limited': 'Hiciste demasiados envíos. Espera un momento.',
  conflict:
    'La solicitud ya no admite documentos o el envío anterior sigue en curso. Revisa su estado.',
  'not-found': 'No encontramos esta solicitud.',
  auth: 'Tu acceso ya no es válido. Vuelve a entrar o a verificar tu correo.',
  picker: 'No se pudo abrir el selector. Inténtalo de nuevo.',
  failed: 'No se pudo enviar el documento. Inténtalo de nuevo.',
};

const mib = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;

/** Attach images or PDF to a request. Same component for the signed-in player and the external channel. */
export function EvidenceSection({
  channel,
  requestId,
  closed = false,
}: {
  channel: EvidenceChannel;
  requestId: string;
  closed?: boolean;
}) {
  const colors = useColors();
  const state = useEvidence(channel, requestId);
  const { action, selection, items } = state;
  useRerenderAt(action.status === 'failed' ? action.retryAt : null);
  const wait = action.status === 'failed' ? evidenceWaitSeconds(action.retryAt) : undefined;
  const busy = action.status === 'busy';
  const full = items.length >= EVIDENCE_MAX_FILES;
  return (
    <View style={privacyStyles.gap}>
      <SectionTitle>DOCUMENTOS</SectionTitle>
      <Text style={[typography.body, { color: colors.textSecondary }]}>
        Puedes adjuntar hasta cinco imágenes o PDF de 10 MiB cada uno como evidencia o sustento.
      </Text>
      {items.map((item) => (
        <Text key={item.id} style={[typography.body, { color: colors.textPrimary }]}>
          {`Adjuntado: ${item.name} (${mib(item.bytes)})`}
        </Text>
      ))}
      {closed ? (
        <Text style={[typography.body, { color: colors.textSecondary }]}>
          La solicitud está completada; ya no admite documentos.
        </Text>
      ) : (
        <>
          {selection ? (
            <Text style={[typography.body, { color: colors.textPrimary }]}>
              {`Listo para enviar: ${selection.file.name}${selection.bytes ? ` (${mib(selection.bytes)})` : ''}`}
            </Text>
          ) : null}
          {action.status === 'failed' ? (
            <Text
              accessibilityRole="alert"
              accessibilityLiveRegion="polite"
              style={[typography.body, { color: profilePalette(colors).danger }]}>
              {evidenceProblemMessages[action.problem]}
            </Text>
          ) : null}
          {selection ? (
            <>
              <PrimaryButton
                label={
                  busy ? 'Enviando…' : wait !== undefined ? `Espera ${wait} s` : 'Enviar documento'
                }
                accessibilityLabel="Enviar documento"
                height={48}
                disabled={busy || wait !== undefined}
                onPress={() => void uploadEvidence(channel, requestId)}
              />
              <PrimaryButton
                label="Quitar selección"
                height={48}
                disabled={busy}
                palette={{
                  face: colors.surfaceChip,
                  shadow: colors.surfaceChip,
                  label: colors.textPrimary,
                }}
                onPress={() => discardEvidenceSelection(channel, requestId)}
              />
            </>
          ) : (
            <>
              <PrimaryButton
                label="Elegir imagen"
                height={48}
                disabled={busy || full}
                onPress={() => void pickEvidence(channel, requestId, 'image')}
              />
              <PrimaryButton
                label="Elegir PDF"
                height={48}
                disabled={busy || full}
                palette={{
                  face: colors.surfaceChip,
                  shadow: colors.surfaceChip,
                  label: colors.textPrimary,
                }}
                onPress={() => void pickEvidence(channel, requestId, 'pdf')}
              />
            </>
          )}
        </>
      )}
    </View>
  );
}
