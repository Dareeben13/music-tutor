import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { createAuthClient } from './lib/auth';
import { AuthProvider } from './lib/auth/context';
import { createLibraryStore } from './lib/library';
import { LibraryProvider } from './lib/library/context';
import { createPipelineClient } from './lib/pipeline';
import { PipelineProvider } from './lib/pipeline/context';
import { RouterProvider } from './lib/router';
import { queryClientOptions } from './lib/queryClient';
import './styles/tokens.css';
import './styles/app.css';
import './styles/library.css';
import './styles/flow.css';
import './styles/lesson.css';

// Wait for the stored session before the first render. resolveRoute decides
// where a path goes from the session, so rendering early sends a signed-in
// person to the sign-in screen for a frame and then back again.

const rootEl = document.getElementById('root');
if (rootEl) {
  const auth = createAuthClient();
  const library = createLibraryStore(auth);
  const pipeline = createPipelineClient(auth, library);
  const queries = new QueryClient(queryClientOptions);
  void auth.ready().then(() => {
    createRoot(rootEl).render(
      <StrictMode>
        <QueryClientProvider client={queries}>
          <RouterProvider>
            <AuthProvider client={auth}>
              <LibraryProvider store={library}>
                <PipelineProvider client={pipeline}>
                  <App devTools={import.meta.env.DEV} />
                </PipelineProvider>
              </LibraryProvider>
            </AuthProvider>
          </RouterProvider>
        </QueryClientProvider>
      </StrictMode>,
    );
  });
}
