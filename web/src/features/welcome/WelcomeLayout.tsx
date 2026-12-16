import type { ReactNode } from 'react';

export function Logo() {
  return (
    <div className="logo">
      <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
        <circle cx="5" cy="5" r="5" fill="var(--finger-1)" />
        <circle cx="17" cy="5" r="5" fill="var(--finger-2)" />
        <circle cx="5" cy="17" r="5" fill="var(--finger-3)" />
        <circle cx="17" cy="17" r="5" fill="var(--finger-4)" />
      </svg>
      <span className="logo__name">Tutor</span>
      <span className="pill pill--quiet">Private beta</span>
    </div>
  );
}

type Props = {
  /** Right side of the header: the mode switch or first-run progress. */
  headerEnd?: ReactNode;
  /** Left column: the screen's words and form. */
  children: ReactNode;
  /** Right column: the fretboard or email preview. */
  stage: ReactNode;
  stageLabel: string;
};

export function WelcomeLayout({ headerEnd, children, stage, stageLabel }: Props) {
  return (
    <div className="welcome">
      <header className="welcome__header">
        <Logo />
        <div className="welcome__header-end">{headerEnd}</div>
      </header>
      <main className="welcome__main">
        <section className="welcome__copy" aria-live="polite">
          {children}
        </section>
        <section className="welcome__stage" aria-label={stageLabel}>
          {stage}
        </section>
      </main>
    </div>
  );
}

export function FirstRunProgress({ step }: { step: 1 | 2 }) {
  return (
    <div className="progress" aria-label={`First run, step ${step} of 2`}>
      <span className="num">Step {step} of 2</span>
      <span className="progress__bars" aria-hidden="true">
        {[1, 2].map((k) => (
          <span key={k} className={`progress__bar spring${k === step ? ' is-current' : ''}${k <= step ? ' is-done' : ''}`} />
        ))}
      </span>
    </div>
  );
}
