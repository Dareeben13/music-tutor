import { describe, expect, test } from '@rstest/core';
import { HTTPError } from 'ky';
import { ApiError, asApiError, createApi } from './api';

type Seen = { url: string; headers: Headers; body: string | null };

/** A fetch that answers with one fixed response and records what it was asked. */
function stub(response: Response) {
  const seen: Seen[] = [];
  const impl: typeof fetch = async (input, init) => {
    const request = new Request(input as RequestInfo, init);
    seen.push({ url: request.url, headers: request.headers, body: await request.text() });
    return response.clone();
  };
  return { impl, seen };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('calling the pipeline', () => {
  test('the access token rides on every call', async () => {
    const { impl, seen } = stub(json(200, { ok: true }));
    const api = createApi({ baseUrl: 'https://ws--music-tutor-api.modal.run', accessToken: async () => 'at-1', fetch: impl });
    await api.post('create_job', { json: { filename: 'a.mp4' } }).json();
    expect(seen[0].headers.get('authorization')).toBe('Bearer at-1');
  });

  test('a signed-out caller still calls, and lets the endpoint answer', async () => {
    // A 401 from the pipeline is clearer than a guess made here, and it is the
    // same answer whether the token is missing or merely no longer valid.
    const { impl, seen } = stub(json(401, { detail: 'A valid Supabase access token is required.' }));
    const api = createApi({ baseUrl: 'https://x.modal.run', accessToken: async () => null, fetch: impl });
    await expect(api.post('create_job', { json: {} }).json()).rejects.toThrow();
    expect(seen[0].headers.get('authorization')).toBeNull();
  });

  test('the path lands under the base url', async () => {
    const { impl, seen } = stub(json(200, {}));
    const api = createApi({ baseUrl: 'https://x.modal.run', accessToken: async () => 't', fetch: impl });
    await api.post('start_job', { json: {} }).json();
    expect(seen[0].url).toBe('https://x.modal.run/start_job');
  });

  test('a base url with a path keeps it', async () => {
    // Without the trailing slash this client adds, URL resolution would drop
    // the last segment and post to the wrong place.
    const { impl, seen } = stub(json(200, {}));
    const api = createApi({ baseUrl: 'https://x.modal.run/api', accessToken: async () => 't', fetch: impl });
    await api.post('start_job', { json: {} }).json();
    expect(seen[0].url).toBe('https://x.modal.run/api/start_job');
  });

  test("FastAPI's reason becomes the error's message", async () => {
    const { impl } = stub(json(409, { detail: 'The upload has not arrived yet.' }));
    const api = createApi({ baseUrl: 'https://x.modal.run', accessToken: async () => 't', fetch: impl });
    await expect(api.post('start_job', { json: {} }).json()).rejects.toThrow('The upload has not arrived yet.');
  });

  test("pydantic's field list is not shown to anybody", async () => {
    // A 422 names our own request shape. That belongs in the logs.
    const { impl } = stub(json(422, { detail: [{ loc: ['body', 'size_bytes'], msg: 'less than or equal to' }] }));
    const api = createApi({ baseUrl: 'https://x.modal.run', accessToken: async () => 't', fetch: impl });
    await expect(api.post('create_job', { json: {} }).json()).rejects.toThrow('The pipeline would not accept this clip.');
  });

  test('an answer that is not json leaves the error as it was', async () => {
    const { impl } = stub(new Response('<html>502</html>', { status: 502 }));
    const api = createApi({ baseUrl: 'https://x.modal.run', accessToken: async () => 't', fetch: impl });
    await expect(api.post('start_job', { json: {} }).json()).rejects.toThrow(/502/);
  });
});

describe('asApiError', () => {
  test('an http failure keeps its status', async () => {
    const response = json(409, { detail: 'Already extracting.' });
    const error = new HTTPError(response, new Request('https://x.modal.run/start_job'), {} as never);
    const api = asApiError(error);
    expect(api).toBeInstanceOf(ApiError);
    expect(api.status).toBe(409);
  });

  test('a connection that never landed says only what is certain', async () => {
    // From a browser a dead connection, a wrong URL and a CORS refusal are all
    // one flat "Failed to fetch", so the message does not guess between them.
    const api = asApiError(new TypeError('Failed to fetch'));
    expect(api.status).toBe(0);
    expect(api.message).toBe('Could not reach the pipeline.');
  });
});
