import type { Ref } from 'react';
import {
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputInstance,
  type TextInputProps,
} from 'react-native';

import { icons } from '@/media';
import { authTypography, radii, shadows, spacing, typography, useColors } from '@/theme';

import { profilePalette } from './palette';

type ProfileNameFieldProps = Pick<
  TextInputProps,
  'value' | 'onChangeText' | 'editable' | 'returnKeyType' | 'onSubmitEditing' | 'autoComplete'
> & {
  label: string;
  /** Validation message under the field; also announced with the field. */
  error?: string | null;
  ref?: Ref<TextInputInstance>;
};

/**
 * Required name input of the profile form (Figma 35:791). The box grows with
 * the text size instead of clipping it, and follows the light or dark theme.
 */
export function ProfileNameField({
  label,
  error,
  editable = true,
  ref,
  ...input
}: ProfileNameFieldProps) {
  const colors = useColors();
  const palette = profilePalette(colors);
  return (
    <View style={styles.root}>
      <Text style={[typography.label, { color: colors.textPrimary }]}>
        {label}
        <Text style={{ color: palette.danger }}> *</Text>
      </Text>
      <View
        style={[
          styles.box,
          {
            backgroundColor: palette.field,
            borderColor: error ? palette.danger : palette.fieldBorder,
          },
          !editable && styles.locked,
        ]}>
        <icons.person width={16} height={16} color={colors.textSecondary} />
        <TextInput
          ref={ref}
          accessibilityLabel={`${label}, obligatorio`}
          accessibilityHint={error ?? undefined}
          accessibilityState={{ disabled: !editable }}
          editable={editable}
          autoCapitalize="words"
          autoCorrect={false}
          submitBehavior="submit"
          placeholderTextColor={colors.textDisabled}
          style={[authTypography.input, styles.input, { color: colors.textPrimary }]}
          {...input}
        />
      </View>
      {error ? (
        <Text accessibilityLiveRegion="polite" style={[typography.body, { color: palette.danger }]}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: spacing.md },
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xl,
    minHeight: 48,
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: spacing.screen,
    boxShadow: shadows.card,
  },
  locked: { opacity: 0.7 },
  input: { flex: 1, minHeight: 46, paddingVertical: spacing.md },
});
