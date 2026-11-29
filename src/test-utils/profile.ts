import type { UserProfile } from '@/data/profile-api';
import { getProfileState, type LiveProfile } from '@/data/profile-store';

/** `UserProfile` of the contract for the test account `id` at `version`. */
export function sampleProfile(
  id: string,
  version = 3,
  change: Partial<UserProfile> = {},
): UserProfile {
  return {
    id,
    nombre: 'Ana',
    apellidos: 'Pérez',
    fechaNacimiento: '2000-04-15',
    correo: `${id}@example.test`,
    avatarMediaId: null,
    estado: 'ACTIVA',
    suspensionHasta: null,
    creadaEn: '2026-11-01T10:00:00Z',
    version,
    ...change,
  };
}

/** What the client returns for a GET: the profile and its strong ETag. */
export function profileRead(profile: UserProfile) {
  return { profile, etag: `"v${profile.version}"` };
}

/** What the client returns for a PATCH of the account `ana`. */
export function profileSaved(version: number, change: Partial<UserProfile> = {}, replayed = false) {
  return { ...profileRead(sampleProfile('ana', version, change)), replayed };
}

/** The live profile state; fails when the store is not connected to the server. */
export function liveProfile(): LiveProfile {
  const state = getProfileState();
  if (state.mode !== 'live') throw new Error('El perfil no está conectado.');
  return state;
}

/** Lets pending promise callbacks run. */
export async function flush() {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
}
