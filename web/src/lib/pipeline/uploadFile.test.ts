import { describe, expect, test } from '@rstest/core';
import { UploadFailed, uploadFile } from './uploadFile';

const SUPABASE_URL = 'https://project.supabase.co';
const USER = '11111111-2222-3333-4444-555555555555';

/**
 * Enough of XMLHttpRequest to drive the four endings an upload can have, and to
 * see what it was asked to send.
 */
class FakeXhr {
  static last: FakeXhr;
  method = '';
  url = '';
  headers: Record<string, string> = {};
  sent: unknown = null;
  status = 0;
  responseText = '';
  upload: { onprogress?: (e: ProgressEvent) => void; onload?: () => void } = {};
  onload?: () => void;
  onerror?: () => void;
  ontimeout?: () => void;
  onabort?: () => void;

  constructor() {
    FakeXhr.last = this;
  }
  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name.toLowerCase()] = value;
  }
  send(body: unknown) {
    this.sent = body;
  }
  abort() {
    this.onabort?.();
  }
  /** Pretends the browser reported progress. */
  progress(loaded: number, total: number) {
    this.upload.onprogress?.({ lengthComputable: true, loaded, total } as ProgressEvent);
  }
  finish(status: number, body = '') {
    this.status = status;
    this.responseText = body;
    this.upload.onload?.();
    this.onload?.();
  }
}

function start(overrides: Partial<Parameters<typeof uploadFile>[0]> = {}) {
  const file = new File([new Uint8Array(4)], 'solo.mp4', { type: 'video/mp4' });
  const seen: number[] = [];
  const promise = uploadFile({
    supabaseUrl: SUPABASE_URL,
    bucket: 'media',
    path: `${USER}/job/source.mp4`,
    file,
    accessToken: 'at-1',
    onProgress: (f) => seen.push(f),
    createRequest: () => new FakeXhr() as unknown as XMLHttpRequest,
    ...overrides,
  });
  // The promise rejects in several of these tests; nothing is unhandled while a
  // test is still to await it, but Node does not know that yet.
  promise.catch(() => {});
  return { promise, seen, xhr: FakeXhr.last, file };
}

describe('uploading the clip', () => {
  test('it posts to the object the pipeline named', async () => {
    const { promise, xhr } = start();
    xhr.finish(200);
    await promise;
    expect(xhr.method).toBe('POST');
    expect(xhr.url).toBe(`${SUPABASE_URL}/storage/v1/object/media/${USER}/job/source.mp4`);
  });

  test('it signs in as the learner, not as the pipeline', async () => {
    // The browser has a session storage already trusts. The service key never
    // comes anywhere near it.
    const { promise, xhr } = start();
    xhr.finish(200);
    await promise;
    expect(xhr.headers.authorization).toBe('Bearer at-1');
    expect(xhr.headers['content-type']).toBe('video/mp4');
  });

  test('it refuses to overwrite', async () => {
    // create_job minted a fresh job id, so this path has never been written.
    // Anything already there means a request arrived twice.
    const { promise, xhr } = start();
    xhr.finish(200);
    await promise;
    expect(xhr.headers['x-upsert']).toBe('false');
  });

  test('it sends the file itself, not a copy wrapped in a form', async () => {
    const { promise, xhr, file } = start();
    xhr.finish(200);
    await promise;
    expect(xhr.sent).toBe(file);
  });

  test('a path with a space in it is escaped', async () => {
    const { promise, xhr } = start({ path: `${USER}/job/my solo.mp4` });
    xhr.finish(200);
    await promise;
    expect(xhr.url).toContain('my%20solo.mp4');
    // The separators are still separators.
    expect(xhr.url).toContain(`/media/${USER}/job/`);
  });

  test('a base url with a trailing slash does not double up', async () => {
    const { promise, xhr } = start({ supabaseUrl: `${SUPABASE_URL}/` });
    xhr.finish(200);
    await promise;
    expect(xhr.url).toBe(`${SUPABASE_URL}/storage/v1/object/media/${USER}/job/source.mp4`);
  });
});

describe('progress', () => {
  test('it reports zero before anything leaves, so the bar appears at once', async () => {
    const { promise, seen, xhr } = start();
    expect(seen).toEqual([0]);
    xhr.finish(200);
    await promise;
  });

  test('it reports a fraction as the bytes go', async () => {
    const { promise, seen, xhr } = start();
    xhr.progress(25, 100);
    xhr.progress(50, 100);
    xhr.finish(200);
    await promise;
    expect(seen.slice(0, 3)).toEqual([0, 0.25, 0.5]);
  });

  test('it always finishes at one', async () => {
    // The last progress event can land just short, which would leave the bar
    // at 99% while the screen moves on.
    const { promise, seen, xhr } = start();
    xhr.progress(98, 100);
    xhr.finish(200);
    await promise;
    expect(seen[seen.length - 1]).toBe(1);
  });

  test('a total of zero is not divided by', async () => {
    const { promise, seen, xhr } = start();
    xhr.upload.onprogress?.({ lengthComputable: false, loaded: 0, total: 0 } as ProgressEvent);
    expect(seen).toEqual([0]);
    xhr.finish(200);
    await promise;
  });
});

describe('when it goes wrong', () => {
  test("storage's own reason comes through", async () => {
    const { promise, xhr } = start();
    xhr.finish(409, JSON.stringify({ message: 'The resource already exists' }));
    await expect(promise).rejects.toThrow('The resource already exists');
  });

  test('a refusal with no readable body still says the status', async () => {
    const { promise, xhr } = start();
    xhr.finish(413, '<html>too large</html>');
    await expect(promise).rejects.toThrow(/413/);
  });

  test('a failure carries the status for the caller to branch on', async () => {
    const { promise, xhr } = start();
    xhr.finish(403, '');
    await expect(promise).rejects.toMatchObject({ name: 'UploadFailed', status: 403 });
  });

  test('a connection that never landed is reported as such', async () => {
    const { promise, xhr } = start();
    xhr.onerror?.();
    await expect(promise).rejects.toThrow(UploadFailed);
  });

  test('a timeout says so', async () => {
    const { promise, xhr } = start();
    xhr.ontimeout?.();
    await expect(promise).rejects.toThrow(/timed out/);
  });
});

describe('cancelling', () => {
  test('aborting rejects the same way the upload screen already watches for', async () => {
    const controller = new AbortController();
    const { promise } = start({ signal: controller.signal });
    controller.abort();
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
  });

  test('a signal already aborted never opens a request', async () => {
    const controller = new AbortController();
    controller.abort();
    const before = FakeXhr.last;
    const { promise } = start({ signal: controller.signal });
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
    expect(FakeXhr.last).toBe(before);
  });
});
