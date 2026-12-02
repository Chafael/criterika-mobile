import * as Sharing from 'expo-sharing';
import { useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PrimaryButton } from '@/components/primary-button';
import {
  dismissPersonalExport,
  requestPersonalExport,
  usePersonalExport,
} from '@/data/personal-export';
import { waitSeconds } from '@/data/privacy-store';
import { spacing, typography, useColors } from '@/theme';

import { exportProblemMessages, formatBytes } from './personal-export-messages';
import { privacyStyles, ScreenHeader, useRerenderAt } from './privacy-ui';

/**
 * "Exportar mis datos": asks for the report of the account (after confirming
 * identity), keeps it in a private copy only while this screen is open and
 * hands it to the system share sheet. The server keeps no copy.
 */
export function PersonalExportScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const state = usePersonalExport();
  const [shareProblem, setShareProblem] = useState<string | null>(null);

  useEffect(() => () => dismissPersonalExport(), []);

  const retryAt = state.status === 'failed' ? state.retryAt : null;
  useRerenderAt(retryAt);
  const wait = waitSeconds(retryAt);
  const requesting = state.status === 'requesting';

  const share = async () => {
    if (state.status !== 'ready') return;
    setShareProblem(null);
    try {
      if (!(await Sharing.isAvailableAsync())) {
        setShareProblem('Este dispositivo no permite compartir archivos desde la app.');
        return;
      }
      await Sharing.shareAsync(state.uri, {
        mimeType: 'application/json',
        UTI: 'public.json',
        dialogTitle: 'Guardar mis datos de Criterika',
      });
    } catch {
      setShareProblem('No se pudo abrir el menú para guardar el archivo. Inténtalo de nuevo.');
    }
  };

  return (
    <View
      style={[privacyStyles.root, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <ScreenHeader title="Exportar mis datos" />
      <ScrollView
        contentContainerStyle={[
          privacyStyles.list,
          { paddingBottom: insets.bottom + spacing.block },
        ]}>
        <Text style={[typography.body, { color: colors.textPrimary }]}>
          Descarga un archivo JSON con tus datos: perfil, economía, progreso, intentos, cartas,
          aceptaciones legales, solicitudes de privacidad y tu foto si tienes una. No incluye
          contraseñas ni datos de otras personas.
        </Text>
        <Text style={[typography.body, { color: colors.textSecondary }]}>
          Te pediremos tu contraseña. El archivo se prepara al momento, el servidor no guarda una
          copia y la que se crea en este dispositivo se borra al salir de esta pantalla. Guárdalo en
          un lugar que controles: contiene información personal.
        </Text>
        {state.status === 'ready' ? (
          <View style={privacyStyles.gap}>
            <Text
              accessibilityRole="header"
              style={[typography.headline, { color: colors.textPrimary }]}>
              Archivo listo
            </Text>
            <Text selectable style={[typography.label, { color: colors.textPrimary }]}>
              {state.fileName} · {formatBytes(state.bytes)}
            </Text>
            <PrimaryButton label="Guardar o compartir" height={48} onPress={() => void share()} />
            <PrimaryButton
              label="Descartar copia"
              height={48}
              onPress={dismissPersonalExport}
              palette={{
                face: colors.surfaceChip,
                shadow: colors.surfaceChip,
                label: colors.textPrimary,
              }}
            />
            {shareProblem ? (
              <Text
                accessibilityRole="alert"
                style={[typography.body, { color: colors.textPrimary }]}>
                {shareProblem}
              </Text>
            ) : null}
          </View>
        ) : (
          <View style={privacyStyles.gap}>
            {state.status === 'failed' ? (
              <Text
                accessibilityRole="alert"
                accessibilityLiveRegion="polite"
                style={[typography.body, { color: colors.textPrimary }]}>
                {exportProblemMessages[state.problem]}
              </Text>
            ) : null}
            <PrimaryButton
              label={
                requesting
                  ? 'Preparando…'
                  : wait !== undefined
                    ? `Disponible en ${wait} s`
                    : 'Preparar mis datos'
              }
              height={48}
              disabled={requesting || wait !== undefined}
              onPress={() => void requestPersonalExport()}
            />
          </View>
        )}
      </ScrollView>
    </View>
  );
}
