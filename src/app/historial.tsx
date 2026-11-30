import { Redirect, router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PrimaryButton } from '@/components/primary-button';
import { gameplayError, getAttempt, getAttemptHistory, type AttemptStatus } from '@/data/game-api';
import { getLearningUnits } from '@/data/learning-path-api';
import { useSession } from '@/data/session';
import { useLearningQuery } from '@/hooks/use-learning-query';
import { spacing, typography, useColors } from '@/theme';

const statusLabels: Record<AttemptStatus, string> = {
  EN_CURSO: 'En curso',
  APROBADO: 'Aprobado',
  FALLIDO: 'Fallido',
  ABANDONADO: 'Abandonado',
  CANCELADO: 'Cancelado',
};
const reasonLabels: Record<string, string> = {
  TODAS_SUPERADAS: 'Todas las actividades superadas',
  TERCER_FALLO: 'Tercer fallo en una actividad',
  SALIDA_CONFIRMADA: 'Salida confirmada',
  INTERRUPCION: 'Interrupción',
  TIMEOUT: 'Se agotó el plazo de comunicación',
  SANCION: 'Restricción de la cuenta',
  FALLO_SERVICIO: 'Fallo del servicio',
  PRIVACIDAD: 'Restricción de privacidad',
};
const localDate = (value: string) =>
  new Date(value).toLocaleString('es-MX', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

export default function AttemptHistoryRoute() {
  const sessionId = useSession()?.backend?.sessionId;
  if (!sessionId) return <Redirect href="/" />;
  return <AttemptHistory key={sessionId} sessionId={sessionId} />;
}

function AttemptHistory({ sessionId }: { sessionId: string }) {
  const colors = useColors();
  const [pages, setPages] = useState<(string | undefined)[]>([undefined]);
  const [selected, setSelected] = useState<string | null>(null);
  const [titles, setTitles] = useState<Map<string, string>>(() => new Map());
  useEffect(() => {
    let active = true;
    void getLearningUnits(sessionId)
      .then((units) => {
        if (active)
          setTitles(
            new Map(units.flatMap((unit) => unit.levels.map(({ id, title }) => [id, title]))),
          );
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [sessionId]);
  const close = () => {
    if (selected) setSelected(null);
    else if (router.canGoBack()) router.back();
    else router.replace('/');
  };
  return (
    <SafeAreaView style={[styles.root, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text
          accessibilityRole="header"
          style={[typography.headline, { color: colors.textPrimary }]}>
          {selected ? 'Detalle del intento' : 'Historial de intentos'}
        </Text>
        <PrimaryButton
          label={selected ? 'Volver al historial' : 'Volver al camino'}
          onPress={close}
        />
        {selected ? (
          <AttemptDetail key={selected} id={selected} sessionId={sessionId} titles={titles} />
        ) : (
          <HistoryPage
            cursor={pages.at(-1)}
            sessionId={sessionId}
            titles={titles}
            select={setSelected}
            next={(cursor) => setPages((previous) => [...previous, cursor])}
            previous={pages.length > 1 ? () => setPages((value) => value.slice(0, -1)) : undefined}
            reset={() => setPages([undefined])}
          />
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function HistoryPage({
  cursor,
  sessionId,
  titles,
  select,
  next,
  previous,
  reset,
}: {
  cursor?: string;
  sessionId: string;
  titles: Map<string, string>;
  select: (id: string) => void;
  next: (cursor: string) => void;
  previous?: () => void;
  reset: () => void;
}) {
  const load = useCallback(() => getAttemptHistory(sessionId, { cursor }), [cursor, sessionId]);
  const query = useLearningQuery(load);
  const { state } = query;
  if (state.status !== 'ready')
    return <HistoryFeedback query={query} reset={cursor ? reset : undefined} />;
  return (
    <>
      {state.value.items.length === 0 && (
        <HistoryText>Todavía no tienes intentos en esta página.</HistoryText>
      )}
      {state.value.items.map((item) => (
        <PrimaryButton
          key={item.id}
          label={`${titles.get(item.levelId) ?? 'Nivel'} · ${statusLabels[item.status]}`}
          accessibilityLabel={`${titles.get(item.levelId) ?? 'Nivel'}. ${statusLabels[item.status]}. ${localDate(item.startedAt)}`}
          onPress={() => select(item.id)}
        />
      ))}
      {previous && <PrimaryButton label="Página anterior" onPress={previous} />}
      {state.value.nextCursor && (
        <PrimaryButton label="Página siguiente" onPress={() => next(state.value.nextCursor!)} />
      )}
    </>
  );
}

function AttemptDetail({
  id,
  sessionId,
  titles,
}: {
  id: string;
  sessionId: string;
  titles: Map<string, string>;
}) {
  const load = useCallback(() => getAttempt(sessionId, id), [id, sessionId]);
  const query = useLearningQuery(load);
  if (query.state.status !== 'ready') return <HistoryFeedback query={query} />;
  const item = query.state.value;
  return (
    <View style={styles.details}>
      <HistoryText>
        {titles.get(item.levelId) ?? 'Nivel'} · {statusLabels[item.status]}
      </HistoryText>
      <HistoryText>Inicio {localDate(item.startedAt)}</HistoryText>
      {item.finishedAt && <HistoryText>Fin {localDate(item.finishedAt)}</HistoryText>}
      {item.reason && reasonLabels[item.reason] && (
        <HistoryText>{reasonLabels[item.reason]}</HistoryText>
      )}
      <HistoryText>
        {item.completed} de {item.total} actividades superadas
      </HistoryText>
      {item.reward && (
        <HistoryText>
          {item.reward.gems} gemas · {item.reward.xp} XP
        </HistoryText>
      )}
      {item.reward?.cardId && <HistoryText>Carta obtenida</HistoryText>}
      {item.status === 'EN_CURSO' && (
        <PrimaryButton
          label="Ver intento en curso"
          onPress={() =>
            router.replace({ pathname: '/partida/[levelId]', params: { levelId: item.levelId } })
          }
        />
      )}
    </View>
  );
}

function HistoryFeedback({
  query,
  reset,
}: {
  query: { state: { status: string; error?: unknown }; retry: () => void; wait: number };
  reset?: () => void;
}) {
  if (query.state.status === 'loading') return <HistoryText>Cargando intentos…</HistoryText>;
  return (
    <>
      <HistoryText>{gameplayError(query.state.error)}</HistoryText>
      <PrimaryButton
        label={query.wait ? `Reintentar en ${query.wait} s` : 'Reintentar'}
        disabled={query.wait > 0}
        onPress={query.retry}
      />
      {reset && <PrimaryButton label="Volver a la primera página" onPress={reset} />}
    </>
  );
}

function HistoryText({ children }: { children: React.ReactNode }) {
  const colors = useColors();
  return <Text style={[typography.body, { color: colors.textPrimary }]}>{children}</Text>;
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: {
    gap: spacing.md,
    padding: spacing.screen,
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
  },
  details: { gap: spacing.md },
});
