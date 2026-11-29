import { createIdempotencyKey } from '@/data/idempotency-key';
jest.mock('expo-crypto', () => ({
  randomUUID: jest.requireActual<{ randomUUID: () => string }>('node:crypto').randomUUID,
}));
describe('Claves de intención UUIDv7', () => {
  it('lleva la fecha verificable y conserva variante y aleatoriedad segura', () => {
    const at = Date.UTC(2026, 10, 29, 12);
    const keys = Array.from({ length: 200 }, () => createIdempotencyKey(at));
    expect(new Set(keys).size).toBe(200);
    for (const key of keys) {
      expect(key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect(parseInt(key.replaceAll('-', '').slice(0, 12), 16)).toBe(at);
    }
  });
  it.each([NaN, -1, 2 ** 48, 1.5])('rechaza una hora inválida: %s', (at) => {
    expect(() => createIdempotencyKey(at)).toThrow();
  });
});
