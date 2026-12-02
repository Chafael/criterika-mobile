import type { ReactNode } from 'react';
import { Image, Pressable, type ImageStyle, type StyleProp } from 'react-native';

import { useProtectedMedia } from '@/hooks/use-protected-media';

type ProtectedImageProps = {
  /** Id the server already authorized for this account (avatar, card or stage), or null. */
  mediaId: string | null;
  /** Alternative text of the image. */
  accessibilityLabel: string;
  style: StyleProp<ImageStyle>;
  /** Shown while there is no image: no id, loading, not authorized or failed. */
  fallback: ReactNode;
};

/**
 * Shared image of `GET /media/{mediaId}`. React Native's `Image` with a
 * `data:` URI decodes from memory: no address with the id or the token is
 * built, and no disk cache keeps the bytes after the account changes.
 */
export function ProtectedImage({
  mediaId,
  accessibilityLabel,
  style,
  fallback,
}: ProtectedImageProps) {
  const { state, retry } = useProtectedMedia(mediaId);
  if (state.status === 'ready') {
    return (
      <Image
        accessible
        accessibilityRole="image"
        accessibilityLabel={accessibilityLabel}
        source={{ uri: state.uri }}
        style={style}
        resizeMode="cover"
      />
    );
  }
  if (state.status === 'error' && state.problem !== 'not-found') {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Reintentar imagen"
        accessibilityHint="Vuelve a cargar la imagen protegida."
        onPress={retry}>
        {fallback}
      </Pressable>
    );
  }
  return fallback;
}
