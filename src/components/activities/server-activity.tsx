import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { PuzzleStatus } from '@/components/activities/puzzle-status';
import { PrimaryButton } from '@/components/primary-button';
import type { LiveGame } from '@/data/live-game';
import { radii, spacing, typography, useColors } from '@/theme';

function Choices({
  items,
  selected,
  select,
  blocked,
  label,
}: {
  items: { id: string; texto: string }[];
  selected: string | undefined;
  select: (id: string) => void;
  blocked: boolean;
  label: string;
}) {
  const colors = useColors();
  return (
    <View accessibilityLabel={label} style={styles.options}>
      {items.map((item) => (
        <Pressable
          key={item.id}
          accessibilityRole="radio"
          disabled={blocked}
          accessibilityState={{ checked: selected === item.id, disabled: blocked }}
          onPress={() => select(item.id)}
          style={[
            styles.option,
            {
              backgroundColor: colors.surfaceCard,
              borderColor: selected === item.id ? colors.primary : colors.surfaceCard,
            },
          ]}>
          <Text style={[typography.body, { color: colors.textPrimary }]}>{item.texto}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export function ServerQuestion({ board, blocked, submit }: LiveGame<'PREGUNTAS'>) {
  const colors = useColors();
  const [option, setOption] = useState<string>();
  return (
    <View style={styles.options}>
      <PuzzleStatus
        execution={board.number}
        maxExecutions={3}
        limit={`Necesitas ${board.required} de ${board.total} correctas`}
      />
      <Text style={[typography.captionBold, { color: colors.textSecondary }]}>
        Pregunta {board.answered + 1} de {board.total}
      </Text>
      <Text accessibilityRole="header" style={[typography.title, { color: colors.textPrimary }]}>
        {board.question.title}
      </Text>
      {board.question.hint && (
        <Text style={[typography.body, { color: colors.textSecondary }]}>
          {board.question.hint}
        </Text>
      )}
      <Choices
        items={board.question.options}
        selected={option}
        select={setOption}
        blocked={blocked}
        label="Opciones"
      />
      <PrimaryButton
        label="Confirmar respuesta"
        disabled={!option || blocked}
        onPress={() => {
          if (option)
            submit({ tipo: 'PREGUNTAS', preguntaId: board.question.id, opcionId: option });
        }}
      />
    </View>
  );
}

export function ServerMatching({ board, blocked, submit }: LiveGame<'RELACIONAR'>) {
  const colors = useColors();
  const [left, setLeft] = useState<string>();
  const [right, setRight] = useState<string>();
  const availableLeft = board.left.filter(
    ({ id }) => !board.solved.some((pair) => pair.izquierdaId === id),
  );
  const availableRight = board.right.filter(
    ({ id }) => !board.solved.some((pair) => pair.derechaId === id),
  );
  return (
    <View style={styles.options}>
      <PuzzleStatus
        execution={board.number}
        maxExecutions={3}
        limit={`Errores: ${board.errors} de ${board.limit}`}
      />
      <Text accessibilityRole="header" style={[typography.title, { color: colors.textPrimary }]}>
        Relaciona los conceptos
      </Text>
      <Text style={[typography.body, { color: colors.textSecondary }]}>{board.instructions}</Text>
      <Text style={[typography.captionBold, { color: colors.textSecondary }]}>
        {board.solved.length} de {board.left.length} pares resueltos
      </Text>
      <View style={styles.columns}>
        <Choices
          items={availableLeft}
          selected={left}
          select={setLeft}
          blocked={blocked}
          label="Conceptos"
        />
        <Choices
          items={availableRight}
          selected={right}
          select={setRight}
          blocked={blocked}
          label="Definiciones"
        />
      </View>
      <PrimaryButton
        label="Comprobar relación"
        disabled={!left || !right || blocked}
        onPress={() => {
          if (!left || !right) return;
          submit({ tipo: 'RELACIONAR', izquierdaId: left, derechaId: right });
          setLeft(undefined);
          setRight(undefined);
        }}
      />
    </View>
  );
}
const styles = StyleSheet.create({
  options: { gap: spacing.md, flexGrow: 1, flexBasis: 0 },
  columns: { flexDirection: 'row', gap: spacing.md },
  option: {
    borderWidth: 2,
    borderRadius: radii.md,
    minHeight: 48,
    justifyContent: 'center',
    padding: spacing.md,
  },
});
