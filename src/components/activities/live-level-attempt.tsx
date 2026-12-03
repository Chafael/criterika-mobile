import { router, usePreventRemove } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ActivityHeader } from '@/components/activities/activity-header';
import { CrosswordGame } from '@/components/activities/crossword-game';
import {
  LevelResultScreen,
  type LevelResultData,
} from '@/components/activities/level-result-screen';
import { MemoramaGame } from '@/components/activities/memorama-game';
import { ServerMatching, ServerQuestion } from '@/components/activities/server-activity';
import { WordSearchGame } from '@/components/activities/word-search-game';
import { AlertDialog } from '@/components/alert/alert-dialog';
import { PrimaryButton } from '@/components/primary-button';
import { parseEconomy, type Economy } from '@/data/economy-api';
import { gameplayError, getRewardCardName, type GameExecution } from '@/data/game-api';
import { getLearningUnits } from '@/data/learning-path-api';
import { playerRequest } from '@/data/player-request';
import { useLiveAttempt } from '@/hooks/use-live-attempt';
import { useRetryCountdown } from '@/hooks/use-retry-countdown';
import { images } from '@/media';
import { spacing, typography, useColors } from '@/theme';

const dismiss = () => router.dismissTo('/');

export function LiveLevelAttempt({ levelId, sessionId }: { levelId: string; sessionId: string }) {
  const colors = useColors();
  const { width } = useWindowDimensions();
  const wide = width >= 800;
  const flow = useLiveAttempt(levelId, sessionId);
  const { attempt, preview, board, feedback, busy, initialized, error, pending, noLives, other } =
    flow;
  const [exit, setExit] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [unit, setUnit] = useState<{ title: string; number: number } | null>(null);
  const [card, setCard] = useState<string | null>(null);
  const [economy, setEconomy] = useState<{ value: Economy; receivedAt: number } | null>(null);
  const [economyError, setEconomyError] = useState<unknown>(null);
  const [answeredQuestion, setAnsweredQuestion] = useState<
    Extract<GameExecution, { type: 'PREGUNTAS' }> | null
  >(null);
  const [revision, setRevision] = useState(0);
  const active = attempt?.status === 'EN_CURSO';
  const wait = useRetryCountdown(flow.retryAt ? { retryAt: flow.retryAt } : null);
  usePreventRemove(active && !leaving, () => setExit(true));
  useEffect(() => {
    if (leaving) dismiss();
  }, [leaving]);
  const needsEconomy = noLives || (attempt !== null && !active && attempt.status !== 'APROBADO');
  const unitId = preview?.unitId;
  const cardId = attempt?.reward?.cardId ?? null;
  useEffect(() => {
    let alive = true;
    if (unitId)
      void getLearningUnits(sessionId)
        .then((rows) => {
          const row = rows.find(({ id }) => id === unitId);
          if (alive && row) setUnit(row);
        })
        .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [sessionId, unitId]);
  useEffect(() => {
    let alive = true;
    if (cardId)
      void getRewardCardName(sessionId, cardId)
        .then((name) => {
          if (alive) setCard(name);
        })
        .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [cardId, sessionId]);
  const terminalId = needsEconomy ? (attempt?.id ?? 'no-lives') : null;
  useEffect(() => {
    let alive = true;
    if (terminalId)
      void playerRequest(sessionId, '/me/economy')
        .then(parseEconomy)
        .then((value) => {
          if (alive) {
            setEconomy({ value, receivedAt: Date.now() });
            setEconomyError(null);
          }
        })
        .catch((failure: unknown) => {
          if (alive) setEconomyError(failure);
        });
    return () => {
      alive = false;
    };
  }, [revision, sessionId, terminalId]);

  const start = () => {
    setEconomy(null);
    setEconomyError(null);
    setCard(null);
    void flow.start();
  };
  let result: LevelResultData | null = null;
  if (attempt?.status === 'APROBADO' && attempt.reward) {
    result = {
      kind: 'passed',
      activities: attempt.completed,
      reward: { gems: attempt.reward.gems, xp: attempt.reward.xp },
      unit: preview?.level.final
        ? { title: unit?.title ?? '', card: cardId ? (card ?? 'Carta de la unidad') : undefined }
        : undefined,
    };
  } else if (needsEconomy && economy) {
    const { value, receivedAt } = economy;
    const lives = value.vidas;
    result = {
      kind: lives.disponibles === 0 ? 'no-lives' : 'failed',
      lives: lives.disponibles,
      maximumLives: lives.maximo,
      nextLifeAt: lives.proximaRegeneracionEn
        ? receivedAt + Date.parse(lives.proximaRegeneracionEn) - Date.parse(value.calculadaEn)
        : null,
      started: !!attempt,
      reason: attempt?.reason ?? undefined,
    };
  }
  const resultProps = {
    levelTitle: preview?.level.title ?? 'Nivel',
    levelNumber: preview?.level.number ?? 1,
    unitNumber: unit?.number ?? null,
    onBack: dismiss,
    onRetry: start,
    onShop: () => router.dismissTo('/tienda'),
    onCard: () => router.dismissTo('/cartas'),
  };
  if (result && !pending && !busy && !error)
    return <LevelResultScreen {...resultProps} result={result} />;

  const playable = active && board && board.id === attempt.executionId ? board : null;
  const activityEnded = feedback && feedback.outcome !== 'EN_CURSO' && active;
  const questionAnswered = feedback?.explanation != null && active;
  const questionFeedbackVisible = questionAnswered && !!answeredQuestion && !error && !busy;
  const visibleGame = questionAnswered && answeredQuestion ? answeredQuestion : playable;
  const blocked = busy || pending || !!error;
  const inputs = {
    blocked,
    feedback: feedback?.executionId === playable?.id ? feedback : null,
    submit: flow.answer,
  };
  const noop = () => undefined;
  const retryLabel = pending ? 'Confirmar operación pendiente' : 'Reintentar';
  return (
    <SafeAreaView style={[styles.root, { backgroundColor: colors.background }]}>
      {active && (
        <ActivityHeader
          title={resultProps.levelTitle}
          level={resultProps.levelNumber}
          completed={attempt.completed}
          total={attempt.total}
          wide={wide}
          onExit={() => setExit(true)}
        />
      )}
      <ScrollView contentContainerStyle={[styles.content, wide && styles.wide]}>
        {!active && (
          <Text
            accessibilityRole="header"
            style={[typography.headline, { color: colors.textPrimary }]}>
            {resultProps.levelTitle}
          </Text>
        )}
        {busy && (
          <ActivityIndicator accessibilityLabel="Consultando el servidor" color={colors.primary} />
        )}
        {error != null && (
          <View style={styles.notice}>
            <Text
              accessibilityRole="alert"
              style={[typography.body, { color: colors.textPrimary }]}>
              {pending ? 'La respuesta del servidor todavía no está confirmada. ' : ''}
              {gameplayError(error)}
            </Text>
            <PrimaryButton
              label={wait ? `Reintentar en ${wait} s` : retryLabel}
              onPress={() => void flow.retry()}
              disabled={busy || wait > 0}
            />
          </View>
        )}
        {pending && !busy && error == null && (
          <PrimaryButton
            label={wait ? `Reintentar en ${wait} s` : retryLabel}
            disabled={wait > 0}
            onPress={() => void flow.retry()}
          />
        )}
        {needsEconomy &&
          !economy &&
          !busy &&
          !error &&
          (economyError != null ? (
            <View style={styles.notice}>
              <Text accessibilityRole="alert" style={{ color: colors.textPrimary }}>
                {gameplayError(economyError)}
              </Text>
              <PrimaryButton label="Consultar vidas" onPress={() => setRevision((n) => n + 1)} />
            </View>
          ) : (
            <ActivityIndicator accessibilityLabel="Consultando vidas" color={colors.primary} />
          ))}
        {initialized &&
          !attempt &&
          !pending &&
          !noLives &&
          !error &&
          !busy &&
          (other ? (
            <PrimaryButton
              label="Volver al intento en curso"
              onPress={() =>
                router.replace({
                  pathname: '/partida/[levelId]',
                  params: { levelId: other.levelId },
                })
              }
            />
          ) : preview?.canStart ? (
            <PrimaryButton
              label={preview?.level.status === 'completed' ? 'Volver a jugar' : 'Jugar'}
              onPress={start}
            />
          ) : (
            <Text style={[typography.body, { color: colors.textPrimary }]}>
              {preview?.blockers.join('\n') || 'Este nivel no está disponible por el momento.'}
            </Text>
          ))}
        {feedback && active && !error && !questionAnswered && (
          <Text
            accessibilityLiveRegion="polite"
            style={[typography.body, { color: colors.textPrimary }]}>
            {activityEnded
              ? feedback.outcome === 'SUPERADA'
                ? '¡Actividad superada!'
                : 'La actividad volverá al final de la cola.'
              : feedback.correct
                ? 'Respuesta correcta.'
                : 'Respuesta incorrecta.'}
            {feedback.explanation ? ` ${feedback.explanation}` : ''}
          </Text>
        )}
        {(activityEnded || questionAnswered) &&
          !questionAnswered &&
          !error &&
          !busy && (
            <PrimaryButton
              label={activityEnded ? 'Siguiente actividad' : 'Siguiente pregunta'}
              onPress={flow.clearFeedback}
            />
          )}
        {visibleGame && (!activityEnded || questionAnswered) && (
          <View key={visibleGame.id}>
            {visibleGame.type === 'MEMORAMA' && (
              <MemoramaGame
                execution={visibleGame.number}
                wide={wide}
                remote={{ ...inputs, board: visibleGame, clearFeedback: flow.clearFeedback }}
              />
            )}
            {visibleGame.type === 'SOPA_LETRAS' && (
              <WordSearchGame
                index={(attempt?.completed ?? 0) + 1}
                execution={visibleGame.number}
                wide={wide}
                remote={{ ...inputs, board: visibleGame }}
                onOutcome={noop}
              />
            )}
            {visibleGame.type === 'CRUCIGRAMA' && (
              <CrosswordGame
                execution={visibleGame.number}
                wide={wide}
                remote={{ ...inputs, board: visibleGame }}
                onOutcome={noop}
              />
            )}
            {visibleGame.type === 'PREGUNTAS' && (
              <ServerQuestion
                key={visibleGame.question.id}
                {...inputs}
                blocked={blocked || !!questionAnswered}
                board={visibleGame}
                submit={(answer) => {
                  setAnsweredQuestion(visibleGame);
                  flow.answer(answer);
                }}
              />
            )}
            {visibleGame.type === 'RELACIONAR' && <ServerMatching {...inputs} board={visibleGame} />}
          </View>
        )}
        {active && (
          <PrimaryButton
            label="Volver al camino y retomar después"
            disabled={busy || pending}
            onPress={() => setLeaving(true)}
          />
        )}
      </ScrollView>
      <AlertDialog
        testID="question-feedback-modal"
        visible={questionFeedbackVisible}
        title={feedback?.correct ? '¡Respuesta correcta!' : 'Respuesta incorrecta'}
        message={feedback?.explanation ?? ''}
        primaryLabel={activityEnded ? 'Siguiente actividad' : 'Siguiente pregunta'}
        primaryTestID="question-feedback-next"
        onPrimary={flow.clearFeedback}
      />
      <AlertDialog
        visible={exit && active}
        title="¿Salir del nivel?"
        message="Si sales ahora, pierdes la vida reservada y el intento termina."
        mascot={images.mascotaSeria}
        primaryLabel="Seguir jugando"
        secondaryLabel="Salir del intento"
        onPrimary={() => setExit(false)}
        onRequestClose={() => setExit(false)}
        onSecondary={() => {
          setExit(false);
          if (!busy && !pending) void flow.abandon();
        }}
      />
    </SafeAreaView>
  );
}
const styles = StyleSheet.create({
  root: { flex: 1 },
  content: {
    width: '100%',
    maxWidth: 540,
    alignSelf: 'center',
    padding: spacing.screen,
    gap: spacing.screen,
  },
  wide: { maxWidth: 1160 },
  notice: { gap: spacing.md },
});
