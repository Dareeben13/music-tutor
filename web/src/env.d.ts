/// <reference types="@rsbuild/core/types" />

interface ImportMetaEnv {
  readonly PUBLIC_SUPABASE_URL: string;
  readonly PUBLIC_SUPABASE_ANON_KEY: string;
  readonly PUBLIC_API_BASE_URL: string;
  /** The beta invite code the sign-in screen accepts. A speed bump, not a gate. */
  readonly PUBLIC_INVITE_CODE: string;
  /** Development only: force the mock sign-in client, even with a project set. */
  readonly PUBLIC_AUTH_MOCK: string;
}
