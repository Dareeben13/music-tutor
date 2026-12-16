import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import type { AuthClient, Session } from './types';

type AuthValue = {
  client: AuthClient;
  session: Session | null;
  /** Re-read the session after a sign-in, sign-out or first-run change. */
  refresh: () => void;
};

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ client, children }: { client: AuthClient; children: ReactNode }) {
  const [session, setSession] = useState(() => client.getSession());
  const refresh = useCallback(() => setSession(client.getSession()), [client]);
  const value = useMemo(() => ({ client, session, refresh }), [client, session, refresh]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const v = useContext(AuthContext);
  if (!v) throw new Error('useAuth needs an <AuthProvider> above it');
  return v;
}
