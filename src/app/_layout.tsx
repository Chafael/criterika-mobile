import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import { AppState, Button, Text, useColorScheme, View } from 'react-native';

import { IdentityConfirmationHost } from '@/components/security/identity-confirmation-host';
import { restoreSession, useSession, useSessionRestoration } from '@/data/session';
import { colors } from '@/theme';
import { useAppFonts } from '@/theme/fonts';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const { loaded, error } = useAppFonts();
  const session = useSession();
  const restoration = useSessionRestoration();
  const ready = (loaded || error !== null) && (restoration !== 'loading' || session !== null);
  const isDark = useColorScheme() === 'dark';
  const tokens = colors[isDark ? 'dark' : 'light'];
  const base = isDark ? DarkTheme : DefaultTheme;

  // The translucent header and tab bar sit on the screen background in Figma,
  // so the navigator background must match the design token.
  const navigationTheme = {
    ...base,
    colors: {
      ...base.colors,
      background: tokens.background,
      card: tokens.background,
      text: tokens.textPrimary,
      primary: tokens.tabActive,
    },
  };

  useEffect(() => {
    void restoreSession();
  }, []);

  useEffect(() => {
    if (!session?.backend) return;
    const delay =
      restoration === 'error'
        ? 30000
        : Math.max(1000, (session.backend.accessExpiresIn - 60) * 1000);
    const timer = setTimeout(() => void restoreSession(), delay);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void restoreSession();
    });
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, [session, restoration]);

  useEffect(() => {
    if (ready) {
      SplashScreen.hideAsync();
    }
  }, [ready]);

  if (!ready) {
    return null;
  }

  if (restoration === 'error' && !session) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', padding: 24, gap: 16 }}>
        <Text>No se pudo recuperar la sesión. Revisa tu conexión e inténtalo de nuevo.</Text>
        <Button title="Reintentar" onPress={() => void restoreSession()} />
      </View>
    );
  }

  // The app opens on the sign in screen; tabs only exist with a session.
  return (
    <ThemeProvider value={navigationTheme}>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="confirmar-correo" />
        <Stack.Screen name="privacidad-externa" />
        <Stack.Screen name="privacidad-externa-nueva" />
        <Stack.Screen name="privacidad-externa-solicitud" />
        <Stack.Protected guard={session !== null} redirectTo="/inicio-sesion">
          <Stack.Screen name="(tabs)" />
          <Stack.Screen
            name="nivel/[levelId]"
            options={session?.backend ? { presentation: 'transparentModal' } : undefined}
          />
          <Stack.Screen name="movimientos" />
          <Stack.Screen name="cambiar-contrasena" />
          <Stack.Screen name="sesiones" />
          <Stack.Screen name="documentos" />
          <Stack.Screen name="privacidad" />
          <Stack.Screen name="privacidad-nueva" />
          <Stack.Screen name="privacidad-solicitud" />
          <Stack.Screen name="exportar-datos" />
          <Stack.Screen name="eliminar-cuenta" />
          <Stack.Screen name="avatar" />
          <Stack.Screen name="partida/[levelId]" />
          <Stack.Screen name="historial" />
        </Stack.Protected>
        <Stack.Protected guard={session === null}>
          <Stack.Screen name="(auth)" />
        </Stack.Protected>
      </Stack>
      {session?.backend ? <IdentityConfirmationHost /> : null}
    </ThemeProvider>
  );
}
