import { render } from '@testing-library/react';
import { App } from '../app/App';
import { MockAuthClient } from '../lib/auth/mock';
import { AuthProvider } from '../lib/auth/context';
import { RouterProvider } from '../lib/router';
import { MockLibraryStore } from '../lib/library/mock';
import { LibraryProvider } from '../lib/library/context';

export function renderApp(
  path = '/',
  client = new MockAuthClient({ storage: window.localStorage }),
  library = new MockLibraryStore({ storage: window.localStorage, auth: client }),
) {
  window.history.replaceState(null, '', path);
  const utils = render(
    <RouterProvider>
      <AuthProvider client={client}>
        <LibraryProvider store={library}>
          <App />
        </LibraryProvider>
      </AuthProvider>
    </RouterProvider>,
  );
  return { ...utils, client, library };
}
