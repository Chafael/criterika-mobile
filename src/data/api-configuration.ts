/** Las credenciales remotas requieren HTTPS. HTTP solo se admite en desarrollo local. */
export function resolveApiRoot(
  configured: string | undefined,
  development: boolean,
): string {
  let url: URL;

  try {
    url = new URL(configured?.trim() ?? '');
  } catch {
    throw new Error('API_CONFIGURATION_INVALID');
  }

  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  const localDevelopment =
    development && loopback && url.protocol === 'http:';

  if (
    (url.protocol !== 'https:' && !localDevelopment) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error('API_CONFIGURATION_INVALID');
  }

  const path = url.pathname.replace(/\/+$/, '');
  url.pathname = path.endsWith('/api/v1') ? path : `${path}/api/v1`;

  return url.toString().replace(/\/+$/, '');
}