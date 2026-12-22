import { Suspense, lazy, useEffect } from 'react';
import { CallbackScreen } from '../features/welcome/CallbackScreen';
import { FirstRunScreen } from '../features/welcome/FirstRunScreen';
import { SignInScreen } from '../features/welcome/SignInScreen';
import { LessonScreen } from '../features/lesson/LessonScreen';
import { LibraryScreen } from '../features/library/LibraryScreen';
import { PlaceholderScreen } from '../features/placeholder/PlaceholderScreen';
import { PickerScreen } from '../features/picker/PickerScreen';
import { ProcessingScreen } from '../features/processing/ProcessingScreen';
import { UploadScreen } from '../features/upload/UploadScreen';
import { useAuth } from '../lib/auth/context';
import { useRouter } from '../lib/router';
import type { DevState } from './DevStateBar';
import { resolveRoute } from './routes';

export function Routes() {
  const { session } = useAuth();
  const { location, navigate } = useRouter();
  const resolved = resolveRoute(location.path, session);
  const redirect = 'redirect' in resolved ? resolved.redirect : null;

  useEffect(() => {
    if (redirect) navigate(redirect, { replace: true });
  }, [redirect, navigate]);

  if (!('screen' in resolved)) return null;
  const dev = (location.state ?? {}) as DevState;
  // Keyed on the navigation so a jump to the same path starts the screen fresh.
  const key = location.key;

  switch (resolved.screen) {
    case 'sign-in':
      return <SignInScreen key={key} initial={dev.signIn} />;
    case 'callback':
      return <CallbackScreen key={key} />;
    case 'first-run':
      return <FirstRunScreen key={key} initialStep={dev.firstRun} />;
    case 'library':
      return <LibraryScreen key={key} devState={dev.library} />;
    case 'upload':
      return <UploadScreen key={key} devState={dev.upload} />;
    case 'processing':
      return <ProcessingScreen key={key} lessonId={resolved.lessonId!} />;
    case 'parts':
      return <PickerScreen key={key} lessonId={resolved.lessonId!} />;
    case 'lesson':
      return <LessonScreen key={key} lessonId={resolved.lessonId!} />;
    case 'sample':
      return <PlaceholderScreen key={key} screen={resolved.screen} lessonId={resolved.lessonId} />;
    case 'not-found':
      return <PlaceholderNotFound />;
  }
}

function PlaceholderNotFound() {
  const { navigate } = useRouter();
  return (
    <main className="placeholder">
      <div className="placeholder__card">
        <h1 className="display display--sm">Nothing here</h1>
        <button type="button" className="button button--primary button--xl press" onClick={() => navigate('/')}>
          Go to the start
        </button>
      </div>
    </main>
  );
}

// Loaded only in development, so production builds leave it out entirely.
const DevStateBar = import.meta.env.DEV
  ? lazy(() => import('./DevStateBar').then((m) => ({ default: m.DevStateBar })))
  : () => null;

export function App({ devTools = false }: { devTools?: boolean }) {
  return (
    <>
      <Routes />
      {devTools && (
        <Suspense fallback={null}>
          <DevStateBar />
        </Suspense>
      )}
    </>
  );
}
