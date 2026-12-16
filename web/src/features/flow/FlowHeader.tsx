import { PATHS } from '../../app/routes';
import { Link } from '../../lib/router';

// The header on Processing and the part picker: back to the Library, and the
// four steps from upload to learning, as on both boards.

const STEPS = ['Upload', 'Split', 'Pick a part', 'Learn'];

/** `current` is the step being worked on, 0 to 3; steps before it are done. */
export function FlowHeader({ current }: { current: 0 | 1 | 2 | 3 }) {
  return (
    <header className="app-header flow-header glass">
      <Link to={PATHS.library} className="back-link">
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
          <path d="M11 3.5L5.5 9l5.5 5.5" />
        </svg>
        Library
      </Link>
      <div className="app-header__spacer" />
      <ol className="flow-steps" aria-label="Steps">
        {STEPS.map((label, i) => {
          const state = i < current ? 'done' : i === current ? 'now' : 'todo';
          return (
            <li key={label} className={`flow-steps__step is-${state}`} aria-current={state === 'now' ? 'step' : undefined}>
              <span className="flow-steps__dot">
                {state === 'done' ? (
                  <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M2.5 6.5l2.3 2.3L9.5 3.5" />
                  </svg>
                ) : (
                  <span className="num" aria-hidden="true">
                    {i + 1}
                  </span>
                )}
              </span>
              {label}
              {state === 'done' && <span className="visually-hidden">, done</span>}
            </li>
          );
        })}
      </ol>
      <div className="app-header__spacer" />
      <div className="flow-header__balance" aria-hidden="true" />
    </header>
  );
}
