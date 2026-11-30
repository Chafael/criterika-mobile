import { router } from 'expo-router';
import { useCallback } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';

import { LevelPathView } from '@/components/level-path/level-path-view';
import { UnitCard } from '@/components/level-path/unit-card';
import { PrimaryButton } from '@/components/primary-button';
import { getLearningUnits, learningErrorMessage } from '@/data/learning-path-api';
import type { Level } from '@/data/level-path';
import { useLearningQuery } from '@/hooks/use-learning-query';
import { spacing, typography, useColors } from '@/theme';

export function LiveLearningPath({ sessionId }: { sessionId: string }) {
  const colors = useColors();
  const load = useCallback(() => getLearningUnits(sessionId), [sessionId]);
  const { state, retry, wait } = useLearningQuery(load);
  const openPreview = (level: Level) =>
    router.push({ pathname: '/nivel/[levelId]', params: { levelId: level.id } });

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.background }}
      contentContainerStyle={styles.content}>
      <View style={styles.inset}>
        <PrimaryButton label="Historial de intentos" onPress={() => router.push('/historial')} />
      </View>
      {state.status === 'loading' && (
        <ActivityIndicator accessibilityLabel="Cargando camino" color={colors.primary} />
      )}
      {state.status === 'error' && (
        <View style={styles.inset}>
          <Text accessibilityRole="alert" style={[typography.body, { color: colors.textPrimary }]}>
            {learningErrorMessage(state.error)}
          </Text>
          <PrimaryButton
            label={wait ? `Reintentar en ${wait} s` : 'Reintentar'}
            disabled={wait > 0}
            onPress={retry}
          />
        </View>
      )}
      {state.status === 'ready' && state.value.length === 0 && (
        <Text style={[styles.inset, typography.body, { color: colors.textPrimary }]}>
          Todavía no hay niveles publicados.
        </Text>
      )}
      {state.status === 'ready' &&
        state.value.map((unit) => {
          const final = unit.levels.find((level) => level.final);
          return (
            <View key={unit.id}>
              <View style={styles.inset}>
                <UnitCard
                  unitNumber={unit.number}
                  title={unit.title}
                  description={unit.description}
                  completed={unit.completed}
                  total={unit.levels.length}
                />
              </View>
              <LevelPathView
                browse
                levels={unit.levels.filter((level) => level !== final)}
                closing={
                  final && { ...final, cardName: 'Carta de la unidad', badge: 'Cierre de unidad' }
                }
                onStartLevel={openPreview}
                onStartClosing={final ? () => openPreview(final) : undefined}
              />
            </View>
          );
        })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { paddingVertical: spacing.md, gap: spacing.screen },
  inset: { marginHorizontal: spacing.screen, gap: spacing.md },
});
