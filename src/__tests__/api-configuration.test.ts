import { resolveApiRoot } from '@/data/api-configuration';

describe('Configuración del origen de la API', () => {
  it.each([
    ['https://api.example.test', 'https://api.example.test/api/v1'],
    [' https://api.example.test/api/v1/// ', 'https://api.example.test/api/v1'],
    ['https://api.example.test/backend/', 'https://api.example.test/backend/api/v1'],
  ])('normaliza %s sin duplicar la versión', (input, expected) => {
    expect(resolveApiRoot(input, false)).toBe(expected);
  });

  it.each([
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'http://[::1]:3000',
  ])('admite %s únicamente en desarrollo', (input) => {
    expect(resolveApiRoot(input, true)).toBe(`${input}/api/v1`);
    expect(() => resolveApiRoot(input, false)).toThrow(
      'API_CONFIGURATION_INVALID',
    );
  });

  it.each([
    undefined,
    '',
    'no es una URL',
    'http://api.example.test',
    'http://localhost.example.test',
    'http://192.168.1.10:3000',
    'ftp://api.example.test',
    'https://user:password@api.example.test',
    'https://api.example.test?token=secret',
    'https://api.example.test#fragment',
  ])('rechaza una configuración insegura o ambigua', (input) => {
    expect(() => resolveApiRoot(input, true)).toThrow(
      /^API_CONFIGURATION_INVALID$/,
    );
  });
});