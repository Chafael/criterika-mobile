import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import {
  authRequest,
  apiRoot,
  createRegistrationKey,
  parsePlayerSession,
  RegistrationError,
  type RegistrationSession,
} from '@/data/registration-api';

const key = 'criterika.player.session.v1';
type StoredSession = {
  api: string;
  backend: RegistrationSession;
  refreshIntent?: { key: string; createdAt: number };
};

let memory: StoredSession | null = null;
let activeRefresh: Promise<RegistrationSession> | null = null;
let storageQueue: Promise<unknown> = Promise.resolve();

function exclusive<T>(task: () => Promise<T>): Promise<T> {
  const run = storageQueue.then(task, task);
  storageQueue = run.catch(() => undefined);
  return run;
}

async function write(value: StoredSession | null) {
  if (Platform.OS === 'web') {
    memory = value;
  } else if (value) {
    await SecureStore.setItemAsync(key, JSON.stringify(value), {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
  } else {
    await SecureStore.deleteItemAsync(key);
  }
}

async function read(): Promise<StoredSession | null> {
  if (Platform.OS === 'web') {
    if (memory && memory.api !== apiRoot()) memory = null;
    return memory;
  }
  const configuredApi = apiRoot();
  const raw = await SecureStore.getItemAsync(key, {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    const record = parsed as Record<string, unknown>;
    const backend = parsePlayerSession(record.backend);
    let refreshIntent: StoredSession['refreshIntent'];
    if (record.refreshIntent !== undefined) {
      if (!record.refreshIntent || typeof record.refreshIntent !== 'object') throw new Error();
      const intent = record.refreshIntent as Record<string, unknown>;
      if (typeof intent.key !== 'string' || typeof intent.createdAt !== 'number') throw new Error();
      refreshIntent = { key: intent.key, createdAt: intent.createdAt };
    }
    if (record.api !== configuredApi) {
      await write(null);
      return null;
    }
    return { api: record.api, backend, refreshIntent };
  } catch {
    await write(null);
    return null;
  }
}

async function replaceIfCurrent(sessionId: string, value: StoredSession | null) {
  return exclusive(async () => {
    const current = await read();
    if (!current || current.backend.sessionId !== sessionId) return false;
    await write(value);
    return true;
  });
}

export function savePlayerSession(backend: RegistrationSession) {
  return exclusive(() => write({ api: apiRoot(), backend }));
}

export async function clearPlayerSession(sessionId?: string) {
  if (sessionId === undefined) {
    await exclusive(() => write(null));
    return;
  }
  await replaceIfCurrent(sessionId, null);
}

export async function loginPlayer(email: string, password: string, intention: string) {
  return parsePlayerSession(
    await authRequest('/auth/sessions', {
      key: intention,
      data: { correo: email.trim().toLowerCase(), contrasena: password },
    }),
  );
}

/** Keeps the old token and its intention together until the rotated token is safely stored. */
export async function refreshPlayerSession(): Promise<RegistrationSession | null> {
  if (activeRefresh) return activeRefresh;
  const stored = await exclusive(read);
  if (!stored) return null;
  // Recheck after the asynchronous read so concurrent callers share one request.
  if (activeRefresh) return activeRefresh;
  activeRefresh = (async () => {
    const intent = stored.refreshIntent ?? { key: createRegistrationKey(), createdAt: Date.now() };
    if (Date.now() - intent.createdAt >= 4 * 60 * 1000 || Date.now() < intent.createdAt) {
      await replaceIfCurrent(stored.backend.sessionId, null);
      throw new RegistrationError('REFRESH_RECOVERY_EXPIRED');
    }
    if (!stored.refreshIntent) {
      await replaceIfCurrent(stored.backend.sessionId, { ...stored, refreshIntent: intent });
    }
    try {
      const response = await authRequest('/auth/refresh', {
        key: intent.key,
        data: { refreshToken: stored.backend.refreshToken },
      });
      const backend = parsePlayerSession(response);
      await replaceIfCurrent(stored.backend.sessionId, { api: stored.api, backend });
      return backend;
    } catch (error) {
      if (
        error instanceof RegistrationError &&
        [
          'AUTHENTICATION_REQUIRED',
          'REFRESH_REUSED',
          'OPERATION_FORBIDDEN',
          'STATE_CONFLICT',
        ].includes(error.code)
      ) {
        await replaceIfCurrent(stored.backend.sessionId, null);
      }
      throw error;
    }
  })();
  try {
    return await activeRefresh;
  } finally {
    activeRefresh = null;
  }
}

export async function logoutPlayer(backend: RegistrationSession) {
  try {
    await authRequest('/auth/logout', { key: createRegistrationKey(), token: backend.accessToken });
  } catch (error) {
    if (!(error instanceof RegistrationError) || error.code !== 'AUTHENTICATION_REQUIRED')
      throw error;
  }
  await clearPlayerSession(backend.sessionId);
}
