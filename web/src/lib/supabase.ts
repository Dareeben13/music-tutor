import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// One Supabase client for the browser, made on first use rather than at import,
// so a test that pulls in anything downstream of this file does not need
// PUBLIC_SUPABASE_URL set.

let client: SupabaseClient | null = null;

export function supabaseConfigured(): boolean {
  return Boolean(import.meta.env.PUBLIC_SUPABASE_URL && import.meta.env.PUBLIC_SUPABASE_ANON_KEY);
}

export function getSupabase(): SupabaseClient {
  if (client) return client;
  const url = import.meta.env.PUBLIC_SUPABASE_URL;
  const anonKey = import.meta.env.PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    throw new Error(
      'Missing PUBLIC_SUPABASE_URL or PUBLIC_SUPABASE_ANON_KEY. Copy .env.example to web/.env.local and fill it in.',
    );
  }
  client = createClient(url, anonKey, {
    auth: {
      // Implicit, not PKCE. PKCE keeps a verifier in the browser that asked for
      // the link, so the link only works in that browser. The Check your email
      // screen says "Tap it on this device or your phone", and people do open
      // the email on a phone. Implicit puts the tokens in the link's fragment
      // instead, which works anywhere. A fragment is never sent to a server,
      // and we strip it from the address bar the moment we have the session.
      flowType: 'implicit',
      // We read the fragment ourselves in SupabaseAuthClient.completeSignIn.
      // Left on, the SDK would also try, and race the callback screen for a
      // link that works once, which is how "that link has expired" starts
      // showing on links that were fine.
      detectSessionInUrl: false,
    },
  });
  return client;
}
