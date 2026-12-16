import { describe, expect, test } from '@rstest/core';
import { memoryStorage } from '../../test/memoryStorage';
import { EXPIRED_TOKEN, MOCK_INVITE_CODE, MockAuthClient } from './mock';
import { LINK_LIFETIME_MS } from './types';

function setup() {
  let now = 1_000_000;
  const client = new MockAuthClient({ storage: memoryStorage(), now: () => now });
  return { client, tick: (ms: number) => (now += ms) };
}

describe('MockAuthClient', () => {
  test('any email gets a link, and the link signs in once', async () => {
    const { client } = setup();
    await client.sendMagicLink('  sam@example.com ');
    const link = client.lastLink()!;

    const first = await client.completeSignIn(link);
    expect(first).toEqual({ status: 'signed-in', session: { email: 'sam@example.com', onboarded: false } });
    expect(client.getSession()?.email).toBe('sam@example.com');

    const again = await client.completeSignIn(link);
    expect(again.status).toBe('expired');
  });

  test('a resend retires the old link', async () => {
    const { client } = setup();
    await client.sendMagicLink('sam@example.com');
    const old = client.lastLink()!;
    await client.sendMagicLink('sam@example.com');

    expect(await client.completeSignIn(old)).toEqual({ status: 'expired', email: 'sam@example.com' });
    expect((await client.completeSignIn(client.lastLink()!)).status).toBe('signed-in');
  });

  test('a link older than 15 minutes has expired', async () => {
    const { client, tick } = setup();
    await client.sendMagicLink('sam@example.com');
    tick(LINK_LIFETIME_MS + 1);
    expect((await client.completeSignIn(client.lastLink()!)).status).toBe('expired');
  });

  test('the "expired" token always reads as expired', async () => {
    const { client } = setup();
    expect(await client.completeSignIn(client.linkFor(EXPIRED_TOKEN))).toEqual({ status: 'expired', email: null });
  });

  test('only the mock invite code is accepted', async () => {
    const { client } = setup();
    expect(await client.redeemInviteCode(MOCK_INVITE_CODE.toLowerCase())).toEqual({ ok: true, code: MOCK_INVITE_CODE });
    expect(await client.redeemInviteCode('K7Q2NX')).toEqual({ ok: false, reason: 'unknown' });
    expect(await client.redeemInviteCode('K7Q')).toEqual({ ok: false, reason: 'format' });
  });

  test('someone who finished first run comes back onboarded', async () => {
    const { client } = setup();
    await client.sendMagicLink('sam@example.com');
    await client.completeSignIn(client.lastLink()!);
    await client.finishOnboarding();
    await client.signOut();
    expect(client.getSession()).toBeNull();

    await client.sendMagicLink('sam@example.com');
    const r = await client.completeSignIn(client.lastLink()!);
    expect(r).toEqual({ status: 'signed-in', session: { email: 'sam@example.com', onboarded: true } });
  });
});
