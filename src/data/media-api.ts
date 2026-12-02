import { resolveApiRoot } from '@/data/api-configuration';
import { apiRequest, EconomyError, isRecord } from '@/data/economy-api';

/** Contract limits of `PUT /me/avatar` (5 MiB, 4096 x 4096). */
export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
export const AVATAR_MAX_SIDE = 4096;

const REQUEST_TIMEOUT_MS = 15000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
const MEDIA_TYPES = [...IMAGE_TYPES, 'application/pdf'] as const;
const retryAfterStatuses = new Set([409, 429, 503]);
const fallbackCodes: Record<number, string> = {
  400: 'INVALID_REQUEST',
  401: 'AUTHENTICATION_REQUIRED',
  403: 'FORBIDDEN',
  404: 'RESOURCE_NOT_FOUND',
  409: 'STATE_CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  422: 'VALIDATION_FAILED',
  429: 'RATE_LIMITED',
  500: 'INTERNAL_ERROR',
  503: 'SERVICE_UNAVAILABLE',
};

/** `MediaInfo` of the contract. The storage key never reaches the app. */
export type MediaInfo = {
  id: string;
  tipoContenido: (typeof MEDIA_TYPES)[number];
  bytes: number;
  creadoEn: string;
  ancho: number | null;
  alto: number | null;
};

/** An authorized image held only in memory: a `data:` URI, never a server address. */
export type ProtectedMedia = { contentType: (typeof IMAGE_TYPES)[number]; uri: string };

/** A local file chosen by the player, as React Native's FormData expects it. */
export type AvatarFile = { uri: string; name: string; type: string };

const unexpected = () => new EconomyError('UNEXPECTED_RESPONSE');

function apiRoot() {
  try {
    return resolveApiRoot(process.env.EXPO_PUBLIC_API_URL, __DEV__);
  } catch {
    throw new EconomyError('API_CONFIGURATION_INVALID');
  }
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Standard Base64 with padding. No dependency on `btoa` and binary strings. */
export function bytesToBase64(data: Uint8Array): string {
  const out: string[] = [];
  for (let i = 0; i < data.length; i += 3) {
    const a = data[i];
    const b = i + 1 < data.length ? data[i + 1] : 0;
    const c = i + 2 < data.length ? data[i + 2] : 0;
    const triple = (a << 16) | (b << 8) | c;
    out.push(
      ALPHABET[(triple >> 18) & 63],
      ALPHABET[(triple >> 12) & 63],
      i + 1 < data.length ? ALPHABET[(triple >> 6) & 63] : '=',
      i + 2 < data.length ? ALPHABET[triple & 63] : '=',
    );
  }
  return out.join('');
}

type Send = {
  method: 'GET' | 'PUT' | 'POST';
  accept: string;
  body?: FormData;
  idempotencyKey?: string;
  signal?: AbortSignal;
};

/**
 * One authenticated request whose body or answer is not JSON. Same error
 * rules as `apiRequest`; a caller's abort is ABORTED, not a network failure.
 * The timeout and the caller's signal stay in force until `read` has consumed
 * and parsed the body: a body that stalls after the headers is cut like a
 * request that never answered. An already aborted signal sends nothing.
 */
async function send<T>(
  path: string,
  token: string,
  request: Send,
  read: (response: Response) => Promise<T>,
): Promise<T> {
  if (request.signal?.aborted) throw new EconomyError('ABORTED');
  const url = `${apiRoot()}${path}`;
  const controller = new AbortController();
  let cut: (error: EconomyError) => void = () => undefined;
  // Settles only when the request is cut, so a body read that ignores the
  // signal still cannot keep the caller waiting.
  const stopped = new Promise<never>((_resolve, reject) => {
    cut = reject;
  });
  stopped.catch(() => undefined);
  const stop = () => {
    controller.abort();
    cut(new EconomyError(request.signal?.aborted ? 'ABORTED' : 'NETWORK_ERROR'));
  };
  const timeout = setTimeout(stop, REQUEST_TIMEOUT_MS);
  request.signal?.addEventListener('abort', stop);
  try {
    const pending = fetch(url, {
      method: request.method,
      headers: {
        Accept: request.accept,
        Authorization: `Bearer ${token}`,
        'Cache-Control': 'no-store',
        ...(request.idempotencyKey ? { 'Idempotency-Key': request.idempotencyKey } : {}),
      },
      body: request.body,
      signal: controller.signal,
    });
    const response = await Promise.race([pending, stopped]);
    if (!response.ok) {
      const value: unknown = await Promise.race([response.json().catch(() => null), stopped]);
      const code =
        isRecord(value) && typeof value.code === 'string'
          ? value.code
          : (fallbackCodes[response.status] ?? 'SERVER_UNAVAILABLE');
      const wait = Number(response.headers.get('Retry-After'));
      throw new EconomyError(
        code,
        response.status,
        retryAfterStatuses.has(response.status) && Number.isFinite(wait) && wait > 0
          ? Math.ceil(wait)
          : undefined,
      );
    }
    return await Promise.race([read(response), stopped]);
  } catch (error) {
    if (request.signal?.aborted) throw new EconomyError('ABORTED');
    if (error instanceof EconomyError) throw error;
    throw new EconomyError('NETWORK_ERROR');
  } finally {
    clearTimeout(timeout);
    request.signal?.removeEventListener('abort', stop);
  }
}

/**
 * GET /media/{mediaId}: the bytes of an image this session may see (own
 * avatar, acquired card or stage). The server answers 404 for anything else.
 * The result lives only in memory; nothing is written to disk.
 */
export async function getProtectedMedia(
  token: string,
  mediaId: string,
  signal?: AbortSignal,
): Promise<ProtectedMedia> {
  if (!UUID.test(mediaId)) throw new EconomyError('INVALID_REQUEST');
  return send(
    `/media/${mediaId}`,
    token,
    { method: 'GET', accept: `${IMAGE_TYPES.join(', ')}, application/problem+json`, signal },
    async (response) => {
      if (response.status !== 200) throw unexpected();
      const type = (response.headers.get('Content-Type') ?? '').split(';')[0].trim().toLowerCase();
      const contentType = IMAGE_TYPES.find((item) => item === type);
      if (!contentType) throw unexpected();
      const data = new Uint8Array(await response.arrayBuffer());
      if (data.length === 0) throw unexpected();
      return { contentType, uri: `data:${contentType};base64,${bytesToBase64(data)}` };
    },
  );
}

function parseMediaInfo(value: unknown): MediaInfo {
  if (!isRecord(value)) throw unexpected();
  const { id, tipoContenido, bytes, creadoEn, ancho, alto } = value;
  const side = (item: unknown) =>
    item === null || (Number.isInteger(item) && (item as number) >= 1 && (item as number) <= 4096);
  if (
    typeof id !== 'string' ||
    !UUID.test(id) ||
    !MEDIA_TYPES.includes(tipoContenido as MediaInfo['tipoContenido']) ||
    !Number.isInteger(bytes) ||
    (bytes as number) < 1 ||
    typeof creadoEn !== 'string' ||
    !Number.isFinite(Date.parse(creadoEn)) ||
    !side(ancho) ||
    !side(alto)
  )
    throw unexpected();
  return {
    id,
    tipoContenido: tipoContenido as MediaInfo['tipoContenido'],
    bytes: bytes as number,
    creadoEn,
    ancho: ancho as number | null,
    alto: alto as number | null,
  };
}

/**
 * PUT /me/avatar with the single multipart field `archivo`. The key
 * fingerprint is the SHA-256 of the file, so a retry of one intent must send
 * the same key and the same file. The server decides the type by signature.
 */
export async function replaceMyAvatar(
  token: string,
  input: { key: string; file: AvatarFile },
): Promise<{ media: MediaInfo; replayed: boolean }> {
  const body = new FormData();
  // React Native reads the file from `uri`; the cast is the documented RN shape.
  body.append('archivo', input.file as unknown as Blob);
  return send(
    '/me/avatar',
    token,
    {
      method: 'PUT',
      accept: 'application/json, application/problem+json',
      body,
      idempotencyKey: input.key,
    },
    async (response) => {
      if (response.status !== 200) throw unexpected();
      const value: unknown = await response.json().catch(() => null);
      const replayed = response.headers.get('Idempotency-Replayed') ?? 'false';
      if (replayed !== 'true' && replayed !== 'false') throw unexpected();
      return { media: parseMediaInfo(value), replayed: replayed === 'true' };
    },
  );
}

/** Contract limits of `POST /privacy/requests/{id}/attachments`. */
export const EVIDENCE_MAX_BYTES = 10 * 1024 * 1024;
export const EVIDENCE_MAX_FILES = 5;
export const EVIDENCE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'] as const;

/**
 * POST /privacy/requests/{id}/attachments with one file in the field
 * `archivo`. `token` is the credential of the caller: the player's Bearer or
 * the intake token of the external channel; this function never chooses one.
 * The key fingerprint includes the file, so a retry sends the same key and file.
 */
export async function attachEvidence(
  token: string,
  input: { requestId: string; key: string; file: AvatarFile; signal?: AbortSignal },
): Promise<{ media: MediaInfo; replayed: boolean }> {
  if (!UUID.test(input.requestId)) throw new EconomyError('INVALID_REQUEST');
  const body = new FormData();
  body.append('archivo', input.file as unknown as Blob);
  return send(
    `/privacy/requests/${input.requestId}/attachments`,
    token,
    {
      method: 'POST',
      accept: 'application/json, application/problem+json',
      body,
      idempotencyKey: input.key,
      signal: input.signal,
    },
    async (response) => {
      if (response.status !== 201) throw unexpected();
      const value: unknown = await response.json().catch(() => null);
      const replayed = response.headers.get('Idempotency-Replayed') ?? 'false';
      if (replayed !== 'true' && replayed !== 'false') throw unexpected();
      return { media: parseMediaInfo(value), replayed: replayed === 'true' };
    },
  );
}

/** DELETE /me/avatar. Without an avatar it is also 204: the final state is the one asked for. */
export async function deleteMyAvatar(token: string, input: { key: string }): Promise<void> {
  await apiRequest('/me/avatar', token, { method: 'DELETE', idempotencyKey: input.key });
}

export type AvatarAsset = {
  uri: string;
  width: number;
  height: number;
  fileSize?: number;
  mimeType?: string;
  fileName?: string | null;
};
export type AvatarAssetIssue = 'too-large' | 'dimensions';

/**
 * Local check of the contract limits, only to spare an upload that would be
 * refused. Size or sides the picker reports as unknown (0) are left to the
 * server, which also decides the real type by signature.
 */
export function checkAvatarAsset(asset: AvatarAsset): AvatarAssetIssue | null {
  if (asset.fileSize !== undefined && asset.fileSize > AVATAR_MAX_BYTES) return 'too-large';
  if (asset.width > AVATAR_MAX_SIDE || asset.height > AVATAR_MAX_SIDE) return 'dimensions';
  return null;
}
