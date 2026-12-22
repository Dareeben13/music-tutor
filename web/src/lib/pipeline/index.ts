export * from './types';
export { MockPipelineClient, BAND_MIX, FOUR_PARTS_MIX } from './mock';
export { LivePipelineClient } from './live';

import { createApi } from '../api';
import type { AuthClient } from '../auth/types';
import type { MockLibraryStore } from '../library/mock';
import { getSupabase, supabaseConfigured } from '../supabase';
import { probeDuration } from '../upload/probeDuration';
import { LivePipelineClient } from './live';
import { MockPipelineClient } from './mock';
import type { PipelineClient } from './types';

/**
 * The pipeline the upload, processing and picker screens use.
 *
 * The real one needs both halves configured: a Supabase project to read rows
 * and store files, and an API URL for the two endpoints that hold the service
 * key. With either missing there is nothing to talk to, so development falls
 * back to the mock and a production build refuses to start.
 */
export function createPipelineClient(auth: AuthClient, library: MockLibraryStore): PipelineClient {
  const baseUrl = import.meta.env.PUBLIC_API_BASE_URL;

  if (supabaseConfigured() && baseUrl) {
    return new LivePipelineClient({
      api: createApi({ baseUrl, accessToken: () => auth.accessToken() }),
      supabase: getSupabase(),
      supabaseUrl: import.meta.env.PUBLIC_SUPABASE_URL,
      auth,
      library,
      probeDuration,
    });
  }

  if (!import.meta.env.DEV) {
    throw new Error(
      'No pipeline configured. Set PUBLIC_SUPABASE_URL, PUBLIC_SUPABASE_ANON_KEY and PUBLIC_API_BASE_URL before building for production.',
    );
  }

  console.warn(
    `[pipeline] Using the mock pipeline: ${baseUrl ? 'no Supabase project configured' : 'PUBLIC_API_BASE_URL is unset'}. Uploads stay in this browser.`,
  );
  return new MockPipelineClient({ storage: window.localStorage, auth, library, probeDuration });
}

export function isMockPipeline(client: PipelineClient): client is MockPipelineClient {
  return client instanceof MockPipelineClient;
}
