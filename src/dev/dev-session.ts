import type { RegistrationSession } from '@/data/registration-api';
import { startBackendSession } from '@/data/session';

type AccessClaims = { sub: string; sid: string; exp: number };

function decodeClaims(token: string): AccessClaims | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const claims: unknown = JSON.parse(atob(padded));
    if (typeof claims !== 'object' || claims === null) return null;
    const { sub, sid, exp } = claims as Record<string, unknown>;
    if (typeof sub !== 'string' || typeof sid !== 'string' || typeof exp !== 'number') return null;
    return { sub, sid, exp };
  } catch {
    return null;
  }
}

/**
 * Builds the session the store expects from an access token obtained outside
 * the app (POST /api/v1/auth/sessions). The claims are read, not verified: the
 * backend verifies the token on every request. There is no refresh token.
 */
export function devSessionFromAccessToken(
  pasted: string,
  now: number = Date.now(),
): RegistrationSession | null {
  const token = pasted.trim().replace(/^Bearer\s+/i, '');
  const claims = decodeClaims(token);
  if (!claims) return null;
  return {
    accessToken: token,
    refreshToken: '',
    accessExpiresIn: Math.max(0, Math.floor(claims.exp - now / 1000)),
    sessionExpiresAt: new Date(claims.exp * 1000).toISOString(),
    sessionId: claims.sid,
    tokenType: 'Bearer',
    usuario: {
      id: claims.sub,
      nombre: 'Sesión de desarrollo',
      correo: `${claims.sub}@dev-session.invalid`,
    },
  };
}

/** Opens the pasted session in the in-memory store. False when the token is malformed. */
export function openDevSession(pasted: string): boolean {
  const backend = devSessionFromAccessToken(pasted);
  if (!backend) return false;
  startBackendSession(backend);
  return true;
}
