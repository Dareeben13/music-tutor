import { useEffect, useRef, useState, type ReactNode } from 'react';
import { PATHS } from '../../app/routes';
import { useAuth } from '../../lib/auth/context';
import { Link, useRouter } from '../../lib/router';

// The signed-in header from the Library board: logo, main navigation, and the
// account button. The board also shows a Today tab, a streak chip and a "Beta
// feedback" link. Those wait on decisions about habit features and on DAR-22:
// add a tab to NAV, and put chips in `extras`.

export type NavItem = { label: string; to: string };

export const NAV: NavItem[] = [
  // Home is the upload screen (the "Home and upload" board, DAR-6).
  { label: 'Home', to: PATHS.upload },
  { label: 'Library', to: PATHS.library },
];

export function AppHeader({ extras }: { extras?: ReactNode }) {
  const { location } = useRouter();
  return (
    <header className="app-header glass">
      <AppLogo />
      <nav className="tabs" aria-label="Main">
        {NAV.map((item) => {
          const current = location.path.replace(/\/+$/, '') === item.to;
          return (
            <Link key={item.to} to={item.to} className="tabs__tab press" aria-current={current ? 'page' : undefined}>
              {item.label}
            </Link>
          );
        })}
      </nav>
      <div className="app-header__spacer" />
      {extras}
      <AccountMenu />
    </header>
  );
}

function AppLogo() {
  return (
    <div className="logo">
      <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
        <circle cx="5" cy="5" r="5" fill="var(--finger-1)" />
        <circle cx="17" cy="5" r="5" fill="var(--finger-2)" />
        <circle cx="5" cy="17" r="5" fill="var(--finger-3)" />
        <circle cx="17" cy="17" r="5" fill="var(--finger-4)" />
      </svg>
      <span className="logo__name">Tutor</span>
    </div>
  );
}

function AccountMenu() {
  const { client, session, refresh } = useAuth();
  const { navigate } = useRouter();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const email = session?.email ?? '';

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const signOut = async () => {
    await client.signOut();
    refresh();
    navigate(PATHS.signIn);
  };

  return (
    <div className="account" ref={ref}>
      <button
        type="button"
        className="account__button"
        aria-label="Your account"
        aria-expanded={open}
        aria-controls="account-menu"
        onClick={() => setOpen((o) => !o)}
      >
        {email.charAt(0).toUpperCase() || '?'}
      </button>
      {open && (
        <div id="account-menu" className="account__menu" role="group" aria-label="Your account">
          <p className="account__email">{email}</p>
          <button type="button" className="button button--secondary" onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}
