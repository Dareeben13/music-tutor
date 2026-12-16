export * from './types';
export { MockPipelineClient, BAND_MIX, FOUR_PARTS_MIX } from './mock';

import type { AuthClient } from '../auth/types';
import type { MockLibraryStore } from '../library/mock';
import { probeDuration } from '../upload/probeDuration';
import { MockPipelineClient } from './mock';
import type { PipelineClient } from './types';

/**
 * The pipeline the upload, processing and picker screens use. Only the mock
 * exists until the pipeline's endpoints do; swap it here and nowhere else.
 */
export function createPipelineClient(auth: AuthClient, library: MockLibraryStore): PipelineClient {
  return new MockPipelineClient({ storage: window.localStorage, auth, library, probeDuration });
}

export function isMockPipeline(client: PipelineClient): client is MockPipelineClient {
  return client instanceof MockPipelineClient;
}
