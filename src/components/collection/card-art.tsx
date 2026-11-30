import { StyleSheet, View } from 'react-native';

import { icons } from '@/media';
import { radii, useColors } from '@/theme';

type CardArtProps = {
  /** Card name, for the accessible description. */
  name: string;
  /**
   * Media id the server authorized for this account, or null when the card or
   * stage is not acquired. The id is never turned into a URL here: protected
   * images are delivered by the authorized media route, which is not available
   * yet, so an acquired image shows a neutral placeholder.
   */
  mediaId: string | null;
  size?: number;
};

/** Card or stage artwork. A locked card only shows a lock, never an image. */
export function CardArt({ name, mediaId, size = 56 }: CardArtProps) {
  const colors = useColors();
  const locked = mediaId === null;
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={locked ? 'Carta bloqueada' : `Imagen de ${name}, aún no disponible`}
      style={[
        styles.frame,
        {
          width: size,
          height: size * 1.4,
          backgroundColor: locked ? colors.surfaceCard : colors.surfaceChip,
          borderColor: locked ? colors.textSecondary : colors.tabActive,
        },
      ]}>
      {locked ? (
        <icons.lock color={colors.textSecondary} />
      ) : (
        <icons.tabCartas color={colors.tabActive} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.md,
    borderWidth: 1,
  },
});
