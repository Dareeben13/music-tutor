import { useState } from 'react';
import { PATHS } from '../../app/routes';
import { useReportScreenState } from '../../app/screenState';
import { useAuth } from '../../lib/auth/context';
import { LEVELS, levelName } from '../../lib/levels';
import { readPreferences, writePreferences, type Level, type Preferences } from '../../lib/preferences';
import { Link } from '../../lib/router';
import { FretboardStage } from './FretboardPreview';
import { FirstRunProgress, WelcomeLayout } from './WelcomeLayout';

export type FirstRunStep = 'level' | 'ready';

const FIRST_PHRASE: Record<Level, string> = {
  beginner:
    'Put your first finger on the 5th fret of the thickest string. Pluck it, then reach your little finger to the 8th fret. Start at 46 bpm.',
  intermediate: 'A minor pentatonic, box 1 at the 5th fret. Alternate pick it, two notes per string. Start at 60 bpm.',
};

const HOW_IT_GOES = [
  { title: 'Drop in a clip', sub: 'A video or song, 30 seconds to 5 minutes' },
  { title: 'We split out the guitar', sub: 'About 5 minutes. We’ll email you when it’s ready' },
  { title: 'Pick a part and play along', sub: 'Phrase by phrase, at your speed' },
];

export function FirstRunScreen({ initialStep = 'level' }: { initialStep?: FirstRunStep }) {
  const { client, refresh } = useAuth();
  const [step, setStep] = useState<FirstRunStep>(initialStep);
  const [prefs, setPrefs] = useState<Preferences>(() => readPreferences());
  useReportScreenState(step);

  // Saved on every change, so the choice survives a reload mid-way.
  const update = (next: Preferences) => {
    setPrefs(next);
    writePreferences(next);
  };

  const finishLevel = async () => {
    writePreferences(prefs);
    try {
      await client.finishOnboarding();
    } catch (e) {
      // The level is saved and the session already counts as onboarded, so the
      // only cost of a failed write is being asked again on the next sign-in.
      // Not worth stopping somebody on a screen they have finished.
      console.warn('[auth] Could not record first run as done', e);
    }
    refresh();
    setStep('ready');
  };

  const stage =
    step === 'level' ? (
      <FretboardStage
        eyebrow={prefs.leftHanded ? 'Left-handed view' : 'Your first lesson, written for you'}
        title={
          prefs.level === 'beginner'
            ? 'Slow, plain words, every finger named.'
            : 'Closer to full speed, with the real technique names.'
        }
        leftHanded={prefs.leftHanded}
        showPlay={false}
      >
        <div className="phrase-preview step-in" key={prefs.level + String(prefs.leftHanded)}>
          <span className="phrase-preview__icon" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="var(--text)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 2.5h7.5L13 5v8.5H3z" />
              <path d="M5.5 7h5M5.5 9.5h5M5.5 12h3" />
            </svg>
          </span>
          <div>
            <div className="phrase-preview__head">{levelName(prefs.level)} · how your first phrase will read</div>
            <div className="phrase-preview__text">“{FIRST_PHRASE[prefs.level]}”</div>
          </div>
        </div>
      </FretboardStage>
    ) : (
      <FretboardStage
        eyebrow="Your fretboard"
        title="This is how your song will look."
        foot="Splitting a song takes about 5 minutes. We’ll email you when your lesson is ready, so you can leave the page."
        leftHanded={prefs.leftHanded}
      />
    );

  return (
    <WelcomeLayout
      headerEnd={<FirstRunProgress step={step === 'level' ? 1 : 2} />}
      stage={stage}
      stageLabel="Fretboard preview"
    >
      {step === 'level' ? (
        <div className="step-in" key="level">
          <div className="kicker">You’re in</div>
          <h1 className="display display--sm">How do you play right now?</h1>
          <p className="lede lede--sm">We write every lesson for your level. You can change it later on any lesson.</p>
          <div role="radiogroup" aria-label="Your level" className="level-options">
            {LEVELS.map((l) => {
              const on = l.id === prefs.level;
              return (
                <button
                  key={l.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  className={`level-option spring${on ? ' is-on' : ''}`}
                  onClick={() => update({ ...prefs, level: l.id })}
                >
                  <LevelBadge bars={l.bars} on={on} />
                  <span className="level-option__text">
                    <span className="level-option__name">{l.name}</span>
                    <span className="level-option__who">{l.who}</span>
                    <span className="level-option__gets">{l.gets}</span>
                  </span>
                  <span className="level-option__dot spring" aria-hidden="true">
                    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="var(--bg)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M2 5.2l2 2 4-4.4" />
                    </svg>
                  </span>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={prefs.leftHanded}
            className={`switch-row${prefs.leftHanded ? ' is-on' : ''}`}
            onClick={() => update({ ...prefs, leftHanded: !prefs.leftHanded })}
          >
            <span className="switch-row__text">
              <span className="switch-row__label">I play left-handed</span>
              <span className="switch-row__hint">Flips the fretboard so it matches your guitar</span>
            </span>
            <span className="switch spring" aria-hidden="true">
              <span className="switch__knob spring" />
            </span>
          </button>
          <button type="button" className="button button--primary button--xl continue press" onClick={() => void finishLevel()}>
            Continue
          </button>
        </div>
      ) : (
        <div className="step-in" key="ready">
          <div className="kicker">
            All set · {levelName(prefs.level)}
            {prefs.leftHanded ? ' · left-handed' : ''}
          </div>
          <h1 className="display display--sm">Now bring a song you love.</h1>
          <p className="lede lede--sm">Any video or recording with guitar in it. Here’s what happens next.</p>
          <ol className="how-steps">
            {HOW_IT_GOES.map((h, i) => (
              <li key={h.title}>
                <span className="how-steps__n num" style={{ background: `var(--finger-${i + 1})` }}>
                  {i + 1}
                </span>
                <span>
                  <span className="how-steps__title">{h.title}</span>
                  <span className="how-steps__sub">{h.sub}</span>
                </span>
              </li>
            ))}
          </ol>
          <div className="actions">
            <Link to={PATHS.upload} className="button button--primary button--xl press">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 16V5M7 10l5-5 5 5M5 19h14" />
              </svg>
              Upload your first clip
            </Link>
            <Link to={PATHS.sample} className="button button--ghost button--xl">
              Try a sample song first
            </Link>
          </div>
          <p className="faint small after-actions">
            You stay signed in on this browser. On a new device, ask for a new link and your lessons are there.
          </p>
        </div>
      )}
    </WelcomeLayout>
  );
}

function LevelBadge({ bars, on }: { bars: 1 | 2; on: boolean }) {
  return (
    <svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true" className="level-option__badge">
      <circle cx="20" cy="20" r="20" fill={on ? 'var(--surface2)' : 'var(--surface)'} />
      {[0, 1, 2].map((k) => (
        <rect
          key={k}
          x={11 + k * 7.5}
          y={25 - (k + 1) * 4}
          width="5"
          height={5 + (k + 1) * 4}
          rx="2.5"
          fill={k < bars ? `var(--finger-${bars === 1 ? 1 : 2})` : 'var(--track)'}
        />
      ))}
    </svg>
  );
}
