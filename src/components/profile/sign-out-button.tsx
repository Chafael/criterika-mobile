import { useState } from 'react';
import { Text } from 'react-native';

import { PrimaryButton } from '@/components/primary-button';
import { signOut } from '@/data/session';
import { typography, useColors } from '@/theme';

/** Closes the session with the existing session code and reports a failure. */
export function SignOutButton() {
  const colors = useColors();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState(false);

  return (
    <>
      {error && (
        <Text accessibilityLiveRegion="polite" style={[typography.body, { color: colors.lives }]}>
          No se pudo cerrar la sesión. Comprueba tu conexión e inténtalo de nuevo.
        </Text>
      )}
      <PrimaryButton
        label="Cerrar sesión"
        disabled={working}
        onPress={async () => {
          if (working) return;
          setWorking(true);
          setError(false);
          try {
            await signOut();
          } catch {
            setError(true);
          } finally {
            setWorking(false);
          }
        }}
      />
    </>
  );
}
