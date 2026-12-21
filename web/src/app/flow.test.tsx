import { describe, expect, test } from '@rstest/core';
import { act, fireEvent, screen } from '@testing-library/react';
import { readPreferences } from '../lib/preferences';
import { renderApp } from '../test/renderApp';

async function sendLink(email = 'sam@example.com') {
  fireEvent.change(screen.getByLabelText('Your email'), { target: { value: email } });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /Email me a link|Send link/ })));
}

async function openEmailLink() {
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Sign in to Tutor' })));
}

describe('sign-in to first run', () => {
  test('a new tester goes invite → email → level → ready, and the choices are stored', async () => {
    renderApp('/');
    await sendLink();
    await openEmailLink();

    expect(window.location.pathname).toBe('/start');
    expect(screen.getByRole('heading', { name: 'How do you play right now?' })).toBeTruthy();
    expect(screen.getByText('Step 1 of 2')).toBeTruthy();

    fireEvent.click(screen.getByRole('radio', { name: /Intermediate/ }));
    expect(screen.getByRole('radio', { name: /Intermediate/ }).getAttribute('aria-checked')).toBe('true');
    const lefty = screen.getByRole('switch', { name: /I play left-handed/ });
    fireEvent.click(lefty);
    expect(lefty.getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('img', { name: /flipped for left-handed players/ })).toBeTruthy();

    // The fretboard reads this later.
    expect(readPreferences()).toEqual({ level: 'intermediate', leftHanded: true });

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Continue' })));
    expect(screen.getByRole('heading', { name: 'Now bring a song you love.' })).toBeTruthy();
    expect(screen.getByText('All set · Intermediate · left-handed')).toBeTruthy();
    expect(screen.getByText('Step 2 of 2')).toBeTruthy();

    fireEvent.click(screen.getByRole('link', { name: 'Try a sample song first' }));
    expect(window.location.pathname).toBe('/sample');
  });

  test('Upload your first clip goes to upload', async () => {
    renderApp('/');
    await sendLink();
    await openEmailLink();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Continue' })));
    fireEvent.click(screen.getByRole('link', { name: 'Upload your first clip' }));
    expect(window.location.pathname).toBe('/upload');
    expect(screen.getByRole('heading', { name: 'What do you want to learn next?' })).toBeTruthy();
  });

  test('a returning tester signs in from Welcome back and lands in the Library', async () => {
    const { client, unmount } = renderApp('/');
    await sendLink();
    await openEmailLink();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Continue' })));
    unmount();
    await client.signOut();

    renderApp('/', client);
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(screen.getByRole('heading', { name: 'Welcome back.' })).toBeTruthy();
    await sendLink();
    expect(screen.getByText('Welcome back')).toBeTruthy(); // email preview heading
    await openEmailLink();

    expect(window.location.pathname).toBe('/library');
    expect(screen.getByRole('heading', { name: 'Your lessons' })).toBeTruthy();
  });

  test('an old link shows Link expired, and a new link can be sent from there', async () => {
    const { client, unmount } = renderApp('/');
    await sendLink();
    const old = client.lastLink()!;
    await client.sendMagicLink('sam@example.com'); // a resend retires the first link
    unmount();

    renderApp(old.pathname + old.search, client);
    expect(await screen.findByRole('heading', { name: 'That link has expired' })).toBeTruthy();
    expect(screen.getByText('Sending to sam@example.com')).toBeTruthy();

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Email me a new link' })));
    expect(screen.getByRole('heading', { name: 'Check your email' })).toBeTruthy();
  });

  test('signed-out visits to the Library go to sign-in', async () => {
    renderApp('/library');
    expect(await screen.findByRole('heading', { name: 'Learn any guitar part from a song you love.' })).toBeTruthy();
    expect(window.location.pathname).toBe('/');
  });
});
