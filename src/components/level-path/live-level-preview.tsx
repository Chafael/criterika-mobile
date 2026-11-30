import { router } from 'expo-router';
import { useCallback } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

import { LevelPreviewSheet } from '@/components/level-path/level-preview-sheet';
import { PrimaryButton } from '@/components/primary-button';
import { getLevelPreview, learningErrorMessage } from '@/data/learning-path-api';
import { useLearningQuery } from '@/hooks/use-learning-query';
import { sheetColors, spacing, typography } from '@/theme';

export function LiveLevelPreview({ sessionId, levelId }: { sessionId: string; levelId: string }) {
  const load = useCallback(() => getLevelPreview(sessionId, levelId), [levelId, sessionId]);
  const { state, retry, wait } = useLearningQuery(load);
  const preview = state.status === 'ready' ? state.value : null;
  const close = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  };
  const details = (
    <View style={{ gap: spacing.md }}>
      {state.status === 'loading' && (
        <ActivityIndicator accessibilityLabel="Cargando nivel" color={sheetColors.title} />
      )}
      {state.status === 'error' && (
        <>
          <Text accessibilityRole="alert" style={[typography.body, { color: sheetColors.body }]}>
            {learningErrorMessage(state.error)}
          </Text>
          <PrimaryButton
            label={wait ? `Reintentar en ${wait} s` : 'Reintentar'}
            disabled={wait > 0}
            onPress={retry}
          />
        </>
      )}
      {preview?.canStart && (
        <Text style={[typography.body, { color: sheetColors.body }]}>Nivel disponible.</Text>
      )}
      {preview?.blockers.map((blocker) => (
        <Text key={blocker} style={[typography.body, { color: sheetColors.body }]}>
          {blocker}
        </Text>
      ))}
      {preview?.cardId && preview.showReward && (
        <Text style={[typography.body, { color: sheetColors.body }]}>
          Incluye una carta al aprobar por primera vez.
        </Text>
      )}
      {preview && (preview.canStart || preview.hasActiveAttempt) && (
        <PrimaryButton
          label={preview.hasActiveAttempt ? 'Ver intento en curso' : 'Ir al nivel'}
          onPress={() => router.replace({ pathname: '/partida/[levelId]', params: { levelId } })}
        />
      )}
    </View>
  );

  return (
    <LevelPreviewSheet
      visible
      inline
      level={preview?.level ?? null}
      preview={preview}
      details={details}
      showReward={preview?.showReward}
      onClose={close}
    />
  );
}
