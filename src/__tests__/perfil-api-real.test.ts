/**
 * Real check of the profile client against a LOCAL backend with a disposable
 * PostgreSQL database and fictitious accounts. Skipped unless explicitly
 * enabled; the access token only comes from the environment and is never
 * printed. See docs/development/perfil-jugador.md.
 *
 *   PROFILE_REAL_API=1 PROFILE_REAL_TOKEN=<access> npx jest src/__tests__/perfil-api-real.test.ts
 *
 * jest-expo replaces `fetch` with a stub, so only the transport is swapped
 * for a minimal one over node:http; the client, its headers and its
 * validation are the real ones.
 *
 * It edits the `nombre` of the signed-in fictitious account (toggles between
 * two values), so never point it at a shared or production API.
 */
import { createIdempotencyKey } from '@/data/idempotency-key';
import { getProfile, ProfileError, updateProfile } from '@/data/profile-api';

// Same generator as the app; jest-expo has no native expo-crypto, so its source is node:crypto.
jest.mock('expo-crypto', () => ({
  randomUUID: jest.requireActual<{ randomUUID: () => string }>('node:crypto').randomUUID,
}));

/** The part of node:http used here (the project has no Node type definitions). */
type Incoming = {
  statusCode?: number;
  headers: Record<string, string | string[] | undefined>;
  setEncoding(encoding: string): void;
  on(event: string, listener: (chunk: string) => void): void;
};
type NodeHttp = {
  request(
    url: string,
    options: { method?: string; headers?: Record<string, string>; signal?: AbortSignal },
    onResponse: (incoming: Incoming) => void,
  ): {
    on(event: string, listener: (error: unknown) => void): void;
    write(body: string): void;
    end(): void;
  };
};
const { request } = jest.requireActual<NodeHttp>('node:http');

const enabled = process.env.PROFILE_REAL_API === '1';
const apiUrl = process.env.PROFILE_REAL_API_URL ?? 'http://localhost:3000';
const describeReal = enabled ? describe : describe.skip;

function token() {
  const value = process.env.PROFILE_REAL_TOKEN?.trim();
  if (!value)
    throw new Error('Falta PROFILE_REAL_TOKEN (access token de una cuenta ficticia local).');
  return value;
}

/** Minimal `fetch` over node:http: method, headers, body, abort signal and JSON answer. */
function nodeFetch(url: string, init: RequestInit = {}): Promise<Response> {
  return new Promise((resolve, reject) => {
    const outgoing = request(
      url,
      {
        method: init.method,
        headers: init.headers as Record<string, string>,
        signal: init.signal ?? undefined,
      },
      (incoming) => {
        let text = '';
        incoming.setEncoding('utf8');
        incoming.on('data', (chunk: string) => (text += chunk));
        incoming.on('end', () => {
          const headers = new Headers();
          for (const [name, value] of Object.entries(incoming.headers)) {
            if (value !== undefined)
              headers.set(name, Array.isArray(value) ? value.join(', ') : value);
          }
          const status = incoming.statusCode ?? 0;
          resolve({
            ok: status >= 200 && status < 300,
            status,
            headers,
            json: async () => JSON.parse(text),
          } as Response);
        });
      },
    );
    outgoing.on('error', reject);
    if (typeof init.body === 'string') outgoing.write(init.body);
    outgoing.end();
  });
}

async function failure(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error as ProfileError;
  }
  throw new Error('La solicitud no falló.');
}

describeReal('Perfil contra el backend local real', () => {
  const original = process.env.EXPO_PUBLIC_API_URL;

  beforeAll(() => {
    const host = new URL(apiUrl).hostname;
    if (!['localhost', '127.0.0.1', '[::1]'].includes(host)) {
      throw new Error('La prueba real solo corre contra un backend local.');
    }
    process.env.EXPO_PUBLIC_API_URL = apiUrl;
    jest.spyOn(globalThis, 'fetch').mockImplementation(nodeFetch as typeof fetch);
  });
  afterAll(() => {
    process.env.EXPO_PUBLIC_API_URL = original;
    jest.restoreAllMocks();
  });

  it('GET, PATCH, replay de la misma intención y 412 con una versión vieja', async () => {
    const access = token();

    // GET: confirmed profile with a strong ETag of the same version.
    const first = await getProfile(access);
    expect(first.etag).toBe(`"v${first.profile.version}"`);

    // PATCH: a real change (with Unicode) and the ETag read above.
    const nombre = first.profile.nombre === 'Ana Móvil' ? 'Ana Movil' : 'Ana Móvil';
    const intent = {
      key: createIdempotencyKey(),
      ifMatch: first.etag,
      changes: { nombre },
    };
    const saved = await updateProfile(access, intent);
    expect(saved.replayed).toBe(false);
    expect(saved.profile.nombre).toBe(nombre);
    expect(saved.profile.version).toBe(first.profile.version + 1);
    expect(saved.etag).toBe(`"v${saved.profile.version}"`);

    // Replay: same key, body and If-Match return the original result, no second edit.
    const replay = await updateProfile(access, intent);
    expect(replay.replayed).toBe(true);
    expect(replay.etag).toBe(saved.etag);
    expect(replay.profile).toEqual(saved.profile);
    const afterReplay = await getProfile(access);
    expect(afterReplay.profile.version).toBe(saved.profile.version);

    // 412: a new intent with the old ETag is refused and changes nothing.
    const stale = await failure(
      updateProfile(access, {
        key: createIdempotencyKey(),
        ifMatch: first.etag,
        changes: { apellidos: 'Conflicto' },
      }),
    );
    expect(stale).toBeInstanceOf(ProfileError);
    expect(stale.status).toBe(412);
    expect(stale.code).toBe('VERSION_CONFLICT');
    const final = await getProfile(access);
    expect(final.profile.version).toBe(saved.profile.version);
    expect(final.profile.apellidos).toBe(first.profile.apellidos);
  });
});
