import { render } from '@testing-library/react';
import { App } from '../app/App';
import { MockAuthClient } from '../lib/auth/mock';
import { AuthProvider } from '../lib/auth/context';
import { RouterProvider } from '../lib/router';
import { MockLibraryStore } from '../lib/library/mock';
import { LibraryProvider } from '../lib/library/context';
import { MockPipelineClient } from '../lib/pipeline/mock';
import { PipelineProvider } from '../lib/pipeline/context';
import type { Durations } from '../lib/pipeline/machine';

/** Short stages and a manual clock: tests call pipeline.tick() to move jobs along. */
export const TEST_DURATIONS: Durations = { extract: 1_000, separate: 4_000, transcribe: 2_000, arrange: 1_000 };

export function renderApp(
  path = '/',
  client = new MockAuthClient({ storage: window.localStorage }),
  library = new MockLibraryStore({ storage: window.localStorage, auth: client }),
  pipeline = new MockPipelineClient({ storage: window.localStorage, auth: client, library, durations: TEST_DURATIONS, uploadMs: () => 20, autoTick: false }),
) {
  window.history.replaceState(null, '', path);
  const utils = render(
    <RouterProvider>
      <AuthProvider client={client}>
        <LibraryProvider store={library}>
          <PipelineProvider client={pipeline}>
            <App />
          </PipelineProvider>
        </LibraryProvider>
      </AuthProvider>
    </RouterProvider>,
  );
  return { ...utils, client, library, pipeline };
}
