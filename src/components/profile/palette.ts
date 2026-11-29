import type { ColorTokens } from '@/theme';

/**
 * Profile colors from 1:2328 / 35:791 (light) and 119:2314 (dark) that are
 * not theme tokens yet. 35:791 is only drawn in light: the dark form reuses
 * the dark profile surfaces.
 */
export function profilePalette(colors: ColorTokens) {
  const light = colors.background === '#FBF8F0';
  return light
    ? {
        card: '#FFFDF8',
        avatar: '#F7E9CE',
        field: '#FFFDF8',
        fieldBorder: '#F1E2C8',
        iconCircle: '#F6EAD5',
        danger: '#BA1A1A',
        success: '#536516',
      }
    : {
        card: colors.surfaceChip,
        avatar: colors.surfaceCard,
        field: colors.surfaceChip,
        fieldBorder: colors.surfaceTrack,
        iconCircle: colors.surfaceCard,
        danger: colors.lives,
        success: colors.textSuccess,
      };
}
