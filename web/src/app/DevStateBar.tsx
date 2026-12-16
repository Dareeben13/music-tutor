import { EXPIRED_TOKEN, MOCK_INVITE_CODE, isMock } from '../lib/auth';
import { useAuth } from '../lib/auth/context';
import { isMockLibrary, type LessonStatus } from '../lib/library';
import { useLibraryStore } from '../lib/library/context';
import { useRouter } from '../lib/router';
import type { SignInState } from '../features/welcome/signInFlow';
import type { FirstRunStep } from '../features/welcome/FirstRunScreen';
import { CALLBACK_PATH } from '../lib/auth/types';
import { isMockPipeline, BAND_MIX, FOUR_PARTS_MIX } from '../lib/pipeline';
import { usePipeline } from '../lib/pipeline/context';
import type { Target } from '../lib/pipeline/machine';
import type { UploadDevState } from '../features/upload/UploadScreen';
import { PATHS, partsPath, processingPath } from './routes';
import { useScreenState, type ScreenState } from './screenState';

// Development only: jump straight to any sign-in or first-run state, like the
// "Jump to a state" bar on the design board. Needs the mock auth client.

export type DevState = {
  signIn?: Partial<SignInState>;
  firstRun?: FirstRunStep;
  library?: ScreenState;
  upload?: UploadDevState;
};

const MB = 1024 * 1024;
/** Every dev jump reuses one clip, so the Library doesn't fill up with them. */
const DEV_CLIP = 'dev-clip';

const SAMPLE_EMAIL = 'sam@example.com';

export function DevStateBar() {
  const { client, refresh } = useAuth();
  const { navigate } = useRouter();
  const library = useLibraryStore();
  const pipeline = usePipeline();
  const current = useScreenState();
  if (!isMock(client)) return null;

  const signedOut = async (path: string, state?: DevState) => {
    await client.signOut();
    refresh();
    navigate(path, { state });
  };

  const signedIn = (onboarded: boolean, path: string, state?: DevState) => {
    client.devSignIn(SAMPLE_EMAIL, onboarded);
    refresh();
    navigate(path, { state });
  };

  const jumps: [string, () => void, ScreenState][] = [
    ['Invite', () => void signedOut(PATHS.signIn, { signIn: {} }), 'invite'],
    [
      'Wrong code',
      () =>
        void signedOut(PATHS.signIn, {
          signIn: { email: SAMPLE_EMAIL, codeOpen: true, code: 'K7Q2NX', codeStatus: 'unknown' },
        }),
      'wrong-code',
    ],
    [
      'Check email',
      () => {
        void client.signOut().then(async () => {
          await client.sendMagicLink(SAMPLE_EMAIL);
          refresh();
          navigate(PATHS.signIn, { state: { signIn: { step: 'sent', email: SAMPLE_EMAIL, sendCount: 1 } } });
        });
      },
      'check-email',
    ],
    [
      'Link expired',
      () => {
        // Send first so the expired screen knows whose link it was.
        void client.sendMagicLink(SAMPLE_EMAIL).then(() => signedOut(`${CALLBACK_PATH}?token=${EXPIRED_TOKEN}`));
      },
      'link-expired',
    ],
    ['Your level', () => signedIn(false, PATHS.firstRun, { firstRun: 'level' }), 'level'],
    ['Ready to upload', () => signedIn(false, PATHS.firstRun, { firstRun: 'ready' }), 'ready'],
    ['Welcome back', () => void signedOut(PATHS.signIn, { signIn: { mode: 'return', email: SAMPLE_EMAIL } }), 'welcome-back'],
    ['Library', () => libraryWith(null, 'library'), 'library'],
    ['In progress cards', () => libraryWith(['in-progress'], 'library-in-progress'), 'library-in-progress'],
    ['Cleared cards', () => libraryWith(['cleared'], 'library-cleared'), 'library-cleared'],
    ['Pick a part card', () => libraryWith(['ready'], 'library-pick'), 'library-pick'],
    ['Processing card', () => libraryWith(['processing'], 'library-processing'), 'library-processing'],
    ['Empty library', () => libraryWith([], 'library-empty'), 'library-empty'],
    ['Upload', () => signedIn(true, PATHS.upload), 'upload'],
    [
      'File rejected',
      () => signedIn(true, PATHS.upload, { upload: { kind: 'rejected', problem: 'type', file: { name: 'gig_recording.flac', size: 38 * MB, type: '' } } }),
      'upload-rejected',
    ],
    [
      'Uploading',
      () => signedIn(true, PATHS.upload, { upload: { kind: 'uploading', file: { name: 'ig_solo_screenrec.mp4', size: 12.4 * MB, type: 'video/mp4' }, fraction: 0.38 } }),
      'uploading',
    ],
    ['Getting the audio', () => job({ stage: 'extract', percent: 60 }), 'processing-extract'],
    ['Splitting', () => job({ stage: 'separate', percent: 38 }), 'processing-separate'],
    ['Split, pick a part', () => job({ stage: 'pick' }), 'processing-pick'],
    ['Writing notes', () => job({ stage: 'transcribe', percent: 45 }), 'processing-transcribe'],
    ['Building lesson', () => job({ stage: 'arrange', percent: 60 }), 'processing-arrange'],
    ['Lesson ready', () => job({ stage: 'done' }), 'processing-ready'],
    ['Failed stage', () => job({ stage: 'separate', percent: 41, failed: true }), 'processing-failed'],
    ['Picker', () => job({ stage: 'pick' }, 'parts', FOUR_PARTS_MIX), 'picker'],
    ['Picker, silent part', () => job({ stage: 'pick' }, 'parts', BAND_MIX), 'picker-quiet'],
  ];

  // A clip frozen at one state, opened on Processing or the picker. Try again
  // and Start learning set it running from there.
  function job(target: Target, screen: 'processing' | 'parts' = 'processing', mix = BAND_MIX) {
    if (!isMock(client) || !isMockPipeline(pipeline)) return;
    client.devSignIn(SAMPLE_EMAIL, true);
    refresh();
    pipeline.devCreate(target, { id: DEV_CLIP, mix });
    navigate(screen === 'parts' ? partsPath(DEV_CLIP) : processingPath(DEV_CLIP));
  }

  // Fills the sample tester's Library with the board's lessons, or only those
  // in the given states, then opens it.
  function libraryWith(only: LessonStatus[] | null, state: ScreenState) {
    if (!isMock(client)) return;
    client.devSignIn(SAMPLE_EMAIL, true);
    if (isMockLibrary(library)) {
      const samples = library.devSamples();
      library.devReplace(only ? samples.filter((l) => only.includes(l.status)) : samples);
    }
    refresh();
    navigate(PATHS.library, { state: { library: state } });
  }

  return (
    <nav className="dev-bar" aria-label="Development: jump to a state">
      <span className="dev-bar__label">Jump to a state</span>
      {jumps.map(([label, go, state]) => (
        <button key={label} type="button" aria-current={state === current ? 'step' : undefined} onClick={go}>
          {label}
        </button>
      ))}
      <span className="dev-bar__hint">Mock invite code: {MOCK_INVITE_CODE}</span>
    </nav>
  );
}
