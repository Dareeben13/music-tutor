import { render } from '@testing-library/react';
import { App } from '../app/App';
import { MockAuthClient } from '../lib/auth/mock';
import { AuthProvider } from '../lib/auth/context';
import { RouterProvider } from '../lib/router';

export function renderApp(path = '/', client = new MockAuthClient({ storage: window.localStorage })) {
  window.history.replaceState(null, '', path);
  const utils = render(
    <RouterProvider>
      <AuthProvider client={client}>
        <App />
      </AuthProvider>
    </RouterProvider>,
  );
  return { ...utils, client };
}
