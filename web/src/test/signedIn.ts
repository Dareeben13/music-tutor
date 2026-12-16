import { MockAuthClient } from '../lib/auth/mock';

export function signedIn(email = 'sam@example.com') {
  const client = new MockAuthClient({ storage: window.localStorage });
  client.devSignIn(email, true);
  return client;
}
