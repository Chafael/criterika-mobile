import { apiRequest, EconomyError, type ApiRequest } from '@/data/economy-api';
import { currentSession, restoreSession } from '@/data/session';

/** Keep a logical operation, including any page or renewal, bound to its original session. */
export async function playerRequest(sessionId: string, path: string, options?: ApiRequest) {
  function sessionToken() {
    const session = currentSession()?.backend;
    if (session?.sessionId !== sessionId) throw new EconomyError('AUTHENTICATION_REQUIRED', 401);
    return session.accessToken;
  }

  async function request(token: string) {
    const { value } = await apiRequest(path, token, options);
    sessionToken();
    return value;
  }

  const token = sessionToken();
  try {
    return await request(token);
  } catch (error) {
    if (!(error instanceof EconomyError) || error.status !== 401) throw error;
    if (sessionToken() === token) await restoreSession();
    const renewed = sessionToken();
    if (renewed === token) throw error;
    return request(renewed);
  }
}
