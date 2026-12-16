# Web app

React + TypeScript, built with Rsbuild and tested with Rstest.

Uses pnpm 12. The exact version is pinned in `package.json` under `packageManager`; `npm install -g pnpm@12` gets you a matching one.

```sh
pnpm install
pnpm dev        # http://localhost:3000
pnpm test       # Rstest, happy-dom
pnpm check      # type check
pnpm build
```

## Sign-in and first run (DAR-21)

The screens live in `src/features/welcome/`. They only ever talk to the `AuthClient` interface in `src/lib/auth/types.ts`. Today a mock backs it (`src/lib/auth/mock.ts`), so nothing is emailed and no outside service is involved. A real magic-link provider replaces the mock in `createAuthClient()` and nowhere else.

The mock accepts any email. The only invite code it takes is `K7Q2MX`. A link works once and lasts 15 minutes, a resend retires the previous link, and `/auth/callback?token=expired` always shows the expired screen. On Check your email, the email preview's "Sign in to Tutor" button opens the link the mock would have sent.

In `pnpm dev` a "Jump to a state" bar sits under each screen, like the one on the design board. It is not in production builds.

First run saves the learner's level and left-handed choice to `localStorage` under `tutor.preferences`. Read them with `readPreferences()` from `src/lib/preferences.ts`; the fretboard should mirror when `leftHanded` is true.

Routes: `/` sign-in, `/auth/callback` where the email link lands, `/start` first run, `/library`, and `/upload`, `/sample`, `/lessons/:id`, `/lessons/:id/parts` and `/lessons/:id/processing`, which are placeholders until their tickets land.

## Library (DAR-21)

The screen lives in `src/features/library/`. It reads lessons only through the `LibraryStore` interface in `src/lib/library/types.ts`. A mock backs it for now (`src/lib/library/mock.ts`): it keeps each signed-in email's lessons in `localStorage` under `tutor.mock.library:<email>`, and the first time someone opens the Library it fills it with the design board's six sample lessons. A real lessons API replaces the mock in `createLibraryStore()` and nowhere else.

The filter rules, card order and card wording are plain functions in `src/lib/library/` (`filters.ts`, `card.ts`, `time.ts`) with their own tests.

The header is `src/features/shell/AppHeader.tsx`. The board's Today tab, streak chip and "Beta feedback" link are left out for now: add a tab to `NAV`, or pass chips in as `extras`.

The dev state bar has a jump for the full Library, for each card state on its own, and for an empty Library.
