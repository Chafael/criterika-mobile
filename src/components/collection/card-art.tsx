import { StyleSheet, View } from 'react-native';

import { ProtectedImage } from '@/components/media/protected-image';
import { icons } from '@/media';
import { radii, useColors } from '@/theme';

type CardArtProps = {
  /** Card name, for the accessible description. */
  name: string;
  /**
   * Media id the server authorized for this account (`imagenBaseMediaId` or
   * `imagenMediaId` of the collection), or null when the card or stage is not
   * acquired. The id is never turned into a URL here: `ProtectedImage` reads
   * the bytes from `GET /media/{mediaId}` with the session's Bearer.
   */
  mediaId: string | null;
  size?: number;
};

/** Card or stage artwork. A locked card only shows a lock, never an image. */
export function CardArt({ name, mediaId, size = 56 }: CardArtProps) {
  const colors = useColors();
  const frame = { width: size, height: size * 1.4 };
  if (mediaId === null) {
    return (
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel="Carta bloqueada"
        style={[
          styles.frame,
          frame,
          { backgroundColor: colors.surfaceCard, borderColor: colors.textSecondary },
        ]}>
        <icons.lock color={colors.textSecondary} />
      </View>
    );
  }
  return (
    <ProtectedImage
      mediaId={mediaId}
      accessibilityLabel={`Imagen de ${name}`}
      style={[styles.frame, frame, { borderColor: colors.tabActive }]}
      fallback={
        <View
          accessible
          accessibilityRole="image"
          accessibilityLabel={`Imagen de ${name} no disponible`}
          style={[
            styles.frame,
            frame,
            { backgroundColor: colors.surfaceChip, borderColor: colors.tabActive },
          ]}>
          <icons.tabCartas color={colors.tabActive} />
        </View>
      }
    />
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
