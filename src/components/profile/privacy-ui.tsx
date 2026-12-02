import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';

import { icons } from '@/media';
import { authTypography, radii, spacing, typography, useColors } from '@/theme';

import { profilePalette } from './palette';

/** Re-renders once `until` passes, so a 429 wait unlocks its button. The timer is always cleared. */
export function useRerenderAt(until: number | null) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (until === null) return;
    const delay = until - Date.now();
    if (delay <= 0) return;
    const timer = setTimeout(() => setTick((tick) => tick + 1), delay);
    return () => clearTimeout(timer);
  }, [until]);
}

export function ScreenHeader({ title }: { title: string }) {
  const colors = useColors();
  return (
    <View style={styles.header}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Volver"
        hitSlop={12}
        onPress={() => router.back()}
        style={styles.back}>
        <icons.arrowBack color={colors.textPrimary} />
      </Pressable>
      <Text accessibilityRole="header" style={[typography.headline, styles.flex, { color: colors.textPrimary }]}>
        {title}
      </Text>
    </View>
  );
}

export function SectionTitle({ children }: { children: string }) {
  const colors = useColors();
  return (
    <Text accessibilityRole="header" style={[typography.overline, { color: colors.textSecondary }]}>
      {children}
    </Text>
  );
}

type ChoiceProps = {
  label: string;
  hint?: string;
  selected: boolean;
  /** `radio` for one option of a group, `checkbox` for independent ones. */
  kind: 'radio' | 'checkbox';
  disabled?: boolean;
  onPress: () => void;
};

export function Choice({ label, hint, selected, kind, disabled = false, onPress }: ChoiceProps) {
  const colors = useColors();
  const palette = profilePalette(colors);
  return (
    <Pressable
      accessibilityRole={kind}
      accessibilityLabel={hint ? `${label}. ${hint}` : label}
      accessibilityState={{ checked: selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.choice,
        {
          backgroundColor: selected ? colors.surfaceChip : palette.field,
          borderColor: selected ? colors.primary : palette.fieldBorder,
        },
      ]}>
      <View
        style={[
          kind === 'radio' ? styles.radio : styles.checkbox,
          { borderColor: selected ? colors.primary : colors.textSecondary },
        ]}>
        {selected ? <icons.check width={12} height={12} color={colors.primary} /> : null}
      </View>
      <View style={styles.flex}>
        <Text style={[typography.label, { color: colors.textPrimary }]}>{label}</Text>
        {hint ? <Text style={[typography.caption, { color: colors.textSecondary }]}>{hint}</Text> : null}
      </View>
    </Pressable>
  );
}

type FieldProps = Pick<
  TextInputProps,
  'value' | 'onChangeText' | 'editable' | 'multiline' | 'maxLength' | 'keyboardType' | 'autoCapitalize' | 'placeholder'
> & { label: string; error?: string | null };

export function PrivacyField({ label, error, editable = true, multiline, ...input }: FieldProps) {
  const colors = useColors();
  const palette = profilePalette(colors);
  return (
    <View style={styles.field}>
      <Text style={[typography.label, { color: colors.textPrimary }]}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        accessibilityHint={error ?? undefined}
        accessibilityState={{ disabled: !editable }}
        editable={editable}
        multiline={multiline}
        autoCorrect={false}
        placeholderTextColor={colors.textDisabled}
        style={[
          authTypography.input,
          styles.input,
          multiline && styles.multiline,
          {
            color: colors.textPrimary,
            backgroundColor: palette.field,
            borderColor: error ? palette.danger : palette.fieldBorder,
          },
        ]}
        {...input}
      />
      {error ? (
        <Text accessibilityLiveRegion="polite" style={[typography.body, { color: palette.danger }]}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}

export const privacyStyles = StyleSheet.create({
  root: { flex: 1 },
  list: {
    gap: spacing.md,
    padding: spacing.screen,
    width: '100%',
    maxWidth: 540,
    alignSelf: 'center',
  },
  gap: { gap: spacing.md },
  flex: { flex: 1 },
  card: { gap: spacing.sm, padding: spacing.xl, borderRadius: radii.lg },
});

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xl,
    paddingHorizontal: spacing.screen,
    paddingVertical: spacing.xl,
  },
  back: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  flex: { flex: 1 },
  choice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderWidth: 1,
    borderRadius: radii.md,
    minHeight: 48,
  },
  radio: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 4,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  field: { gap: spacing.sm },
  input: { borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.md, minHeight: 48 },
  multiline: { minHeight: 120, paddingVertical: spacing.md, textAlignVertical: 'top' },
});
