import type * as DevSessionTools from '@/dev/dev-session-tools';

/**
 * Development-only tools, or null in production builds. Metro replaces
 * `__DEV__` with `false` in release bundles and drops the `require`, so the
 * tools and the token paste never ship.
 */
export const devTools: typeof DevSessionTools | null = __DEV__
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require('@/dev/dev-session-tools') as typeof DevSessionTools)
  : null;
