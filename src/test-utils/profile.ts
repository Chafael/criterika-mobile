import type { UserProfile } from '@/data/profile-api';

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
