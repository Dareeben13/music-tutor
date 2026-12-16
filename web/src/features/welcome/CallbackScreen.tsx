import { useEffect, useRef, useState } from 'react';
import type { SignInResult } from '../../lib/auth/types';
import { homeFor } from '../../app/routes';
import { useAuth } from '../../lib/auth/context';
import { useRouter } from '../../lib/router';
import { SignInScreen } from './SignInScreen';
import { FretboardStage } from './FretboardPreview';
import { WelcomeLayout } from './WelcomeLayout';

// Where the email link lands. A good link signs in and moves on: new testers
// to first run, returning ones to the Library. A used or old link shows
// "That link has expired" with a way to get a new one.

export function CallbackScreen() {
  const { client, refresh } = useAuth();
  const { navigate } = useRouter();
  const [expiredFor, setExpiredFor] = useState<string | null | undefined>(undefined);
  // A link works once, so finish sign-in once per visit, even when React runs
  // the effect twice in development.
  const attempt = useRef<Promise<SignInResult> | null>(null);

  useEffect(() => {
    let live = true;
    attempt.current ??= client.completeSignIn(new URL(window.location.href));
    void attempt.current.then((r) => {
      if (!live) return;
      if (r.status === 'signed-in') {
        refresh();
        navigate(homeFor(r.session), { replace: true });
      } else {
        setExpiredFor(r.email);
      }
    });
    return () => {
      live = false;
    };
  }, [client, refresh, navigate]);

  if (expiredFor !== undefined) {
    return <SignInScreen initial={{ step: 'expired', email: expiredFor ?? '' }} />;
  }

  return (
    <WelcomeLayout
      stageLabel="Fretboard preview"
      stage={
        <FretboardStage
          eyebrow="How lessons look"
          title="No sheet music. Just see where each finger goes."
          leftHanded={false}
          showPlay={false}
        />
      }
    >
      <h1 className="display">Signing you in…</h1>
    </WelcomeLayout>
  );
}
