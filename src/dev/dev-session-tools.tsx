import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { signOut, useSession } from '@/data/session';
import { openDevSession } from '@/dev/dev-session';
import { radii, spacing, typography, useColors } from '@/theme';

/**
 * Development only: pastes an access token from POST /api/v1/auth/sessions
 * and opens the session. The token lives only in the session store memory.
 */
export function DevSessionOpener() {
  const colors = useColors();
  const [token, setToken] = useState('');
  const [invalid, setInvalid] = useState(false);

  const open = () => {
    const opened = openDevSession(token);
    setInvalid(!opened);
    if (opened) setToken('');
  };

  return (
    <View style={[styles.box, { borderColor: colors.textSecondary }]}>
      <Text style={[typography.caption, { color: colors.textSecondary }]}>
        Solo desarrollo: sesión real con access token
      </Text>
      <TextInput
        accessibilityLabel="Access token de desarrollo"
        value={token}
        onChangeText={(value) => {
          setToken(value);
          setInvalid(false);
        }}
        placeholder="Pega el access token"
        placeholderTextColor={colors.textSecondary}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        importantForAutofill="no"
        style={[styles.input, { color: colors.textPrimary, borderColor: colors.textSecondary }]}
      />
      {invalid ? (
        <Text accessibilityRole="alert" style={[typography.caption, { color: colors.textPrimary }]}>
          El token no tiene el formato esperado.
        </Text>
      ) : null}
      <Pressable
        accessibilityRole="button"
        onPress={open}
        disabled={token.trim() === ''}
        style={[styles.button, { borderColor: colors.textPrimary }]}>
        <Text style={[typography.body, { color: colors.textPrimary }]}>
          Abrir sesión de desarrollo
        </Text>
      </Pressable>
    </View>
  );
}

/** Development only: closes the current session, real or demo. */
export function DevSessionCloser() {
  const colors = useColors();
  const session = useSession();
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!session) return null;
  return (
    <View style={[styles.box, { borderColor: colors.textSecondary }]}>
      <Text style={[typography.caption, { color: colors.textSecondary }]}>
        Solo desarrollo · {session.backend ? 'sesión real' : 'sesión demo'}
      </Text>
      <Pressable
        accessibilityRole="button"
        disabled={working}
        onPress={async () => {
          if (working) return;
          setWorking(true);
          setFailed(false);
          try {
            await signOut();
          } catch {
            setFailed(true);
          } finally {
            setWorking(false);
          }
        }}
        style={[styles.button, { borderColor: colors.textPrimary }]}>
        <Text style={[typography.body, { color: colors.textPrimary }]}>
          Cerrar sesión de desarrollo
        </Text>
      </Pressable>
      {failed && (
        <Text accessibilityRole="alert" style={[typography.caption, { color: colors.textPrimary }]}>
          No se pudo cerrar la sesión. Inténtalo de nuevo.
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    gap: spacing.xs * 2,
    marginTop: spacing.xs * 4,
    padding: spacing.xs * 3,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: radii.xs,
  },
  input: {
    borderWidth: 1,
    borderRadius: radii.xs,
    paddingHorizontal: spacing.xs * 2,
    paddingVertical: spacing.xs * 2,
  },
  button: {
    alignItems: 'center',
    paddingVertical: spacing.xs * 2,
    borderWidth: 1,
    borderRadius: radii.xs,
  },
});
