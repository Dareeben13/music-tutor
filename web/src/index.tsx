import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { createAuthClient } from './lib/auth';
import { AuthProvider } from './lib/auth/context';
import { createLibraryStore } from './lib/library';
import { LibraryProvider } from './lib/library/context';
import { RouterProvider } from './lib/router';
import './styles/tokens.css';
import './styles/app.css';
import './styles/library.css';

const rootEl = document.getElementById('root');
if (rootEl) {
  const auth = createAuthClient();
  createRoot(rootEl).render(
    <StrictMode>
      <RouterProvider>
        <AuthProvider client={auth}>
          <LibraryProvider store={createLibraryStore(auth)}>
            <App devTools={import.meta.env.DEV} />
          </LibraryProvider>
        </AuthProvider>
      </RouterProvider>
    </StrictMode>,
  );
}
