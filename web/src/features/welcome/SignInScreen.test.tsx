import { afterEach, describe, expect, rs, test } from '@rstest/core';
import { act, fireEvent, screen } from '@testing-library/react';
import { renderApp } from '../../test/renderApp';

const typeEmail = (value: string) => fireEvent.change(screen.getByLabelText('Your email'), { target: { value } });

describe('invite landing', () => {
  test('says who invited you and asks for an email', () => {
    renderApp();
    expect(screen.getByText('Dare invited you to the beta')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Learn any guitar part from a song you love.' })).toBeTruthy();
  });

  test('explains a bad email in place, without sending', async () => {
    const { client } = renderApp();
    fireEvent.click(screen.getByRole('button', { name: 'Email me a link' }));
    expect(screen.getByText('Enter your email to get a sign-in link.')).toBeTruthy();

    typeEmail('sam@example');
    fireEvent.click(screen.getByRole('button', { name: 'Email me a link' }));
    expect(screen.getByText(/doesn’t look like an email/)).toBeTruthy();
    expect(screen.getByLabelText('Your email').getAttribute('aria-invalid')).toBe('true');
    expect(client.lastLink()).toBeNull();
  });

  test('a wrong invite code shows an inline error; the right one is accepted', async () => {
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: 'Got an invite code instead?' }));
    const code = screen.getByLabelText('Invite code');

    fireEvent.change(code, { target: { value: 'k7q2nx' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Use code' })));
    expect(screen.getByText(/That code doesn’t match an invite/)).toBeTruthy();
    expect(code.getAttribute('aria-invalid')).toBe('true');

    fireEvent.change(code, { target: { value: 'k7q' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Use code' })));
    expect(screen.getByText('Codes are 6 letters and numbers, like ABC123.')).toBeTruthy();

    fireEvent.change(code, { target: { value: 'k7q2mx' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Use code' })));
    expect(screen.getByText(/Invite accepted/)).toBeTruthy();
    expect(screen.getByText('Invite code K7Q2MX from Dare')).toBeTruthy();
  });

  test('the header switch flips to Welcome back and back again', () => {
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(screen.getByRole('heading', { name: 'Welcome back.' })).toBeTruthy();
    expect(screen.queryByText('Dare invited you to the beta')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Use my invite' }));
    expect(screen.getByText('Dare invited you to the beta')).toBeTruthy();
  });
});

describe('check your email', () => {
  afterEach(() => {
    rs.useRealTimers();
  });

  test('offers a resend only after 30 seconds, then restarts the wait', async () => {
    rs.useFakeTimers();
    const { client } = renderApp();
    typeEmail('sam@example.com');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Email me a link' })));

    expect(screen.getByRole('heading', { name: 'Check your email' })).toBeTruthy();
    expect(screen.getByText('sam@example.com')).toBeTruthy();
    const first = client.lastLink()!.href;

    const resend = () => screen.getByRole('button', { name: /^Resend/ }) as HTMLButtonElement;
    expect(resend().textContent).toBe('Resend in 0:30');
    expect(resend().disabled).toBe(true);

    await act(async () => rs.advanceTimersByTime(29_000));
    expect(resend().textContent).toBe('Resend in 0:01');
    expect(resend().disabled).toBe(true);

    await act(async () => rs.advanceTimersByTime(1_000));
    expect(resend().textContent).toBe('Resend link');
    expect(resend().disabled).toBe(false);

    await act(async () => fireEvent.click(resend()));
    expect(screen.getByText('New link sent. The old one no longer works.')).toBeTruthy();
    expect(client.lastLink()!.href).not.toBe(first);
    expect(resend().textContent).toBe('Resend in 0:30');
  });

  test('Use a different email goes back to the form with the email kept', async () => {
    renderApp();
    typeEmail('sam@example.com');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Email me a link' })));
    fireEvent.click(screen.getByRole('button', { name: 'Use a different email' }));
    expect((screen.getByLabelText('Your email') as HTMLInputElement).value).toBe('sam@example.com');
  });
});
