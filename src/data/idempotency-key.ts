import { randomUUID } from 'expo-crypto';

/** UUIDv7 for new intentions. Retries must keep the original key, including legacy ones. */
export function createIdempotencyKey(at = Date.now()): string {
  if (!Number.isSafeInteger(at) || at < 0 || at >= 2 ** 48)
    throw new RangeError('La hora del dispositivo no es válida.');
  const time = at.toString(16).padStart(12, '0');
  const entropy = randomUUID().replaceAll('-', '');
  return `${time.slice(0, 8)}-${time.slice(8)}-7${entropy.slice(13, 16)}-${entropy.slice(16, 20)}-${entropy.slice(20)}`;
}
