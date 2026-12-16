import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { createAuthClient } from './lib/auth';
import { AuthProvider } from './lib/auth/context';
import { RouterProvider } from './lib/router';
import './styles/tokens.css';
import './styles/app.css';

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <RouterProvider>
        <AuthProvider client={createAuthClient()}>
          <App devTools={import.meta.env.DEV} />
        </AuthProvider>
      </RouterProvider>
    </StrictMode>,
  );
}
