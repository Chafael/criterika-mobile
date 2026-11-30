import {
  accountStatusLabel,
  formatBirthDate,
  initials,
  memberSince,
} from '@/components/profile/profile-messages';
import { sampleProfile } from '@/test-utils/profile';

describe('Textos del perfil', () => {
  const originalZone = process.env.TZ;

  beforeEach(() => {
    // UTC-6 all year: an instant after midnight UTC is still the previous local day.
    process.env.TZ = 'America/Mexico_City';
  });
  afterEach(() => {
    process.env.TZ = originalZone;
  });

  it('"Miembro desde" usa el día local del jugador, no el de UTC', () => {
    const profile = sampleProfile('ana', 3, { creadaEn: '2026-03-02T02:00:00Z' });

    expect(memberSince(profile)).toBe('1 de marzo de 2026');
  });

  it('la fecha de fin de una suspensión usa el día local', () => {
    const profile = sampleProfile('ana', 3, {
      estado: 'SUSPENDIDA',
      suspensionHasta: '2026-12-01T01:00:00Z',
    });

    expect(accountStatusLabel(profile)).toBe('Suspendida hasta el 30 de noviembre de 2026');
  });

  it('la fecha de nacimiento es de calendario y no cambia con la zona', () => {
    expect(formatBirthDate('2000-04-15')).toBe('15 de abril de 2000');
  });

  it('las iniciales conservan el acento de un nombre en forma descompuesta', () => {
    const profile = sampleProfile('ana', 3, { nombre: 'Émile', apellidos: 'Órtiz' });

    expect(initials(profile)).toBe('ÉÓ');
  });
});
