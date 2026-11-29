import type { ColorTokens } from '@/theme';

/**
 * Dictionary colors from 1:2193 and 35:927 that are not theme tokens yet.
 * Figma only draws these screens in light, so dark reuses theme tokens.
 */
export function dictionaryPalette(colors: ColorTokens) {
  const light = colors.background === '#FBF8F0';
  return light
    ? {
        rowIcon: '#F3E3C8',
        chevron: '#867462',
        categoryPill: '#EEF2E2',
        onCategoryPill: '#5F7230',
        title: '#4A2418',
        cardLabel: '#70452E',
        cardBorder: '#F1E2C8',
        definitionCard: '#FFFDF8',
        exampleCard: '#FFF4DC',
        asideIcon: '#FFDDBB',
        onAsideIcon: '#2B1700',
        aside: '#FFFDF8',
      }
    : {
        rowIcon: colors.surfaceCard,
        chevron: colors.textSecondary,
        categoryPill: colors.successContainer,
        onCategoryPill: colors.textSuccess,
        title: colors.textPrimary,
        cardLabel: colors.textSecondary,
        cardBorder: colors.surfaceCard,
        definitionCard: colors.surfaceChip,
        exampleCard: colors.surfaceCard,
        asideIcon: colors.surfaceCard,
        onAsideIcon: colors.textPrimary,
        aside: colors.surfaceChip,
      };
}
