export * from './types';
export { MockAuthClient, MOCK_INVITE_CODE, EXPIRED_TOKEN } from './mock';

import { MockAuthClient } from './mock';
import type { AuthClient } from './types';

/**
 * The client the app signs in with. Only the mock exists until a real
 * magic-link provider is wired up; swap it here and nowhere else.
 */
export function createAuthClient(): AuthClient {
  return new MockAuthClient({ storage: window.localStorage, origin: window.location.origin });
}

export function isMock(client: AuthClient): client is MockAuthClient {
  return client instanceof MockAuthClient;
}
