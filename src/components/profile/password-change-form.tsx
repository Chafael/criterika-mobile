import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { AuthButton } from '@/components/auth/auth-button';
import { AuthScreen } from '@/components/auth/auth-screen';
import { BackButton } from '@/components/auth/back-button';
import { PasswordRequirements } from '@/components/auth/password-requirements';
import { TextField, type TextFieldProps } from '@/components/auth/text-field';
import { usePasswordChange, type PasswordProblem } from '@/hooks/use-password-change';
import { icons } from '@/media';
import { authColors, authTypography, radii, shadows, typography } from '@/theme';

import { passwordProblemCopy, passwordServerCopy, uncertainCopy } from './password-change-messages';

const fieldBase = {
  gap: 6,
  radius: 8,
  autoCapitalize: 'none',
  autoCorrect: false,
} as const satisfies Partial<TextFieldProps>;

function FieldError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <Text accessibilityRole="alert" style={[typography.body, { color: authColors.required }]}>
      {message}
    </Text>
  );
}

function errorFor(field: 'current' | 'next' | 'confirmation', problem: PasswordProblem | null) {
  if (!problem) return null;
  const owner = problem === 'current-empty' ? 'current' : problem === 'mismatch' ? 'confirmation' : 'next';
  return owner === field ? passwordProblemCopy[problem] : null;
}

/**
 * Authenticated password change, reached from Perfil. Not drawn in Figma:
 * reuses the fields, requirements checklist and button of the recovery screen
 * (1:301) so the same password rules look the same.
 */
export function PasswordChangeForm() {
  const form = usePasswordChange();
  const [visible, setVisible] = useState({ current: false, next: false, confirmation: false });
  const toggle = (field: keyof typeof visible) => () =>
    setVisible((value) => ({ ...value, [field]: !value[field] }));
  const eye = (field: keyof typeof visible, name: string) => ({
    Icon: icons.eye,
    width: 18.333,
    height: 12.5,
    accessibilityLabel: `${visible[field] ? 'Ocultar' : 'Mostrar'} ${name}`,
    onPress: toggle(field),
  });
  const serverMessage = form.server ? passwordServerCopy(form.server, form.waitSeconds) : null;

  return (
    <AuthScreen paddingBottom={16}>
      <View style={styles.topBar}>
        <BackButton
          accessibilityLabel="Volver al perfil"
          surface="card"
          elevated={false}
          onPress={() => router.back()}
        />
        <Text
          accessibilityRole="header"
          style={[authTypography.displayCompact, styles.title, { color: authColors.textPrimary }]}>
          Cambiar contraseña
        </Text>
      </View>

      <View style={styles.card}>
        <TextField
          {...fieldBase}
          label="Contraseña actual"
          editable={!form.locked}
          secureTextEntry={!visible.current}
          autoComplete="current-password"
          textContentType="password"
          placeholder="Tu contraseña de ahora"
          value={form.fields.current}
          onChangeText={form.setCurrent}
          trailingAction={eye('current', 'contraseña actual')}>
          <FieldError
            message={
              form.server === 'invalid-current'
                ? passwordServerCopy('invalid-current', 0)
                : errorFor('current', form.problem)
            }
          />
        </TextField>
        <TextField
          {...fieldBase}
          label="Nueva contraseña"
          editable={!form.locked}
          secureTextEntry={!visible.next}
          autoComplete="new-password"
          textContentType="newPassword"
          placeholder="Crea una clave segura"
          value={form.fields.next}
          onChangeText={form.setNext}
          trailingAction={eye('next', 'nueva contraseña')}>
          <PasswordRequirements password={form.fields.next} />
          <FieldError message={errorFor('next', form.problem)} />
        </TextField>
        <TextField
          {...fieldBase}
          label="Confirmar nueva contraseña"
          editable={!form.locked}
          secureTextEntry={!visible.confirmation}
          autoComplete="new-password"
          textContentType="newPassword"
          placeholder="Repite la nueva contraseña"
          value={form.fields.confirmation}
          onChangeText={form.setConfirmation}
          onSubmitEditing={() => void form.submit()}
          trailingAction={eye('confirmation', 'confirmación de contraseña')}>
          <FieldError message={errorFor('confirmation', form.problem)} />
        </TextField>

        {form.uncertain ? (
          <View accessibilityRole="alert" style={styles.aside}>
            <icons.info width={16.667} height={18.667} color={authColors.link} />
            <View style={styles.asideText}>
              <Text style={[typography.label, { color: authColors.textPrimary }]}>
                {uncertainCopy.title}
              </Text>
              <Text style={[typography.body, { color: authColors.textSecondary }]}>
                {uncertainCopy.message}
              </Text>
            </View>
          </View>
        ) : (
          <View style={styles.aside}>
            <icons.info width={16.667} height={18.667} color={authColors.link} />
            <Text style={[typography.body, styles.asideText, { color: authColors.textSecondary }]}>
              Al cambiarla se cerrarán todas tus sesiones, también esta, y volverás a iniciar sesión.
            </Text>
          </View>
        )}

        {form.server && form.server !== 'invalid-current' ? (
          <Text
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            style={[typography.body, { color: authColors.required }]}>
            {serverMessage}
          </Text>
        ) : null}

        {form.uncertain ? (
          <AuthButton
            label={form.leaving ? 'Cerrando sesión…' : 'Ir a iniciar sesión'}
            size="medium"
            height={52}
            onPress={() => void form.signInAgain()}
            disabled={form.leaving}
          />
        ) : (
          <AuthButton
            label={
              form.busy
                ? 'Cambiando…'
                : `Cambiar contraseña${form.waitSeconds > 0 ? ` (${form.waitSeconds} s)` : ''}`
            }
            size="medium"
            height={52}
            icon={{ Icon: icons.shieldCheck, width: 13.333, height: 16.667 }}
            iconPosition="leading"
            onPress={() => void form.submit()}
            disabled={form.busy || form.waitSeconds > 0}
          />
        )}
      </View>
    </AuthScreen>
  );
}

const styles = StyleSheet.create({
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 4,
    paddingVertical: 8,
    marginBottom: 8,
  },
  title: { flex: 1 },
  card: {
    gap: 16,
    padding: 16,
    marginBottom: 16,
    borderRadius: radii.md,
    backgroundColor: authColors.surfaceRaised,
    boxShadow: shadows.raised,
  },
  aside: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    padding: 8,
    borderRadius: 8,
    backgroundColor: authColors.surfaceCard,
  },
  asideText: { flex: 1, gap: 2 },
});
