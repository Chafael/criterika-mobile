import { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import { AuthButton } from '@/components/auth/auth-button';
import { TextField } from '@/components/auth/text-field';
import {
  cancelIdentityConfirmation,
  submitIdentityConfirmation,
  useIdentityConfirmation,
  type IdentityConfirmationState,
  type IdentityProblem,
} from '@/data/identity-confirmation';
import { useRetryCountdown } from '@/hooks/use-retry-countdown';
import { icons } from '@/media';
import { authColors, authTypography, radii, shadows, typography } from '@/theme';

function problemCopy(problem: IdentityProblem, wait: number): string {
  switch (problem) {
    case 'invalid':
      return 'La contraseña no es correcta.';
    case 'rate-limited':
      return `Demasiados intentos. Espera ${wait || 'unos'} segundos antes de intentarlo de nuevo.`;
    case 'uncertain':
      return 'No pudimos confirmar tu identidad. Revisa tu conexión e inténtalo de nuevo.';
    case 'restricted':
      return 'Tu cuenta no permite esta operación en este momento.';
    case 'failed':
      return 'No se pudo confirmar tu identidad. Inténtalo de nuevo.';
  }
}

/**
 * Asks for the password when a sensitive operation gets
 * REAUTHENTICATION_REQUIRED (see `withRecentIdentity`). Mounted once for the
 * signed-in app. The password lives only in the dialog while it is open;
 * closing unmounts it, so nothing of it survives.
 */
export function IdentityConfirmationHost() {
  const state = useIdentityConfirmation();
  if (state.status !== 'asking') return null;
  return <IdentityDialog state={state} />;
}

function IdentityDialog({
  state,
}: {
  state: Extract<IdentityConfirmationState, { status: 'asking' }>;
}) {
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  /** The problem belongs to the password that caused it; editing hides it. */
  const [edited, setEdited] = useState(false);
  const wait = useRetryCountdown(state.retryAt !== undefined ? { retryAt: state.retryAt } : null);
  const busy = state.busy;
  const problem = !edited && state.problem ? problemCopy(state.problem, wait) : null;

  const submit = () => {
    setEdited(false);
    void submitIdentityConfirmation(password);
  };

  return (
    <Modal transparent animationType="fade" visible onRequestClose={cancelIdentityConfirmation}>
      <View style={styles.backdrop}>
        <View
          accessibilityViewIsModal
          style={[styles.card, { backgroundColor: authColors.surfaceRaised }]}>
          <View style={styles.header}>
            <icons.shieldCheck width={16} height={20} color={authColors.link} />
            <Text
              accessibilityRole="header"
              style={[authTypography.fieldLabel, styles.flex, { color: authColors.textPrimary }]}>
              Confirma que eres tú
            </Text>
          </View>
          <Text style={[typography.body, { color: authColors.textSecondary }]}>
            Esta operación es sensible. Escribe tu contraseña para continuar; la confirmación vale
            solo para esta sesión durante unos minutos.
          </Text>
          <TextField
            label="Contraseña"
            gap={6}
            radius={8}
            editable={!busy}
            autoFocus
            secureTextEntry={!visible}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="current-password"
            textContentType="password"
            value={password}
            onChangeText={(value) => {
              if (busy) return;
              setEdited(true);
              setPassword(value);
            }}
            onSubmitEditing={submit}
            trailingAction={{
              Icon: icons.eye,
              width: 18.333,
              height: 12.5,
              accessibilityLabel: visible ? 'Ocultar contraseña' : 'Mostrar contraseña',
              onPress: () => setVisible((value) => !value),
            }}>
            {problem ? (
              <Text
                accessibilityRole="alert"
                accessibilityLiveRegion="polite"
                style={[typography.body, { color: authColors.required }]}>
                {problem}
              </Text>
            ) : null}
          </TextField>
          <AuthButton
            label={busy ? 'Confirmando…' : `Confirmar${wait > 0 ? ` (${wait} s)` : ''}`}
            size="medium"
            height={48}
            onPress={submit}
            disabled={busy || wait > 0 || !password}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Cancelar"
            disabled={busy}
            onPress={cancelIdentityConfirmation}
            style={styles.cancel}>
            <Text style={[typography.label, { color: authColors.linkStrong }]}>Cancelar</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'center',
    padding: 24,
    backgroundColor: 'rgba(0, 0, 0, 0.4)',
  },
  card: {
    gap: 12,
    padding: 16,
    borderRadius: radii.md,
    boxShadow: shadows.raised,
    width: '100%',
    maxWidth: 420,
    alignSelf: 'center',
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  flex: { flex: 1 },
  cancel: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
});
