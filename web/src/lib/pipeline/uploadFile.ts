// Putting the clip in the bucket, with a progress bar.
//
// The one place in the app that does not use ky, and the reason is the progress
// bar. ky can report upload progress, but its own documentation says the handler
// "requires request stream support and, in Chromium-based browsers, an HTTP/2 or
// HTTP/3 connection", and that it "is silently ignored in unsupported
// environments". Safari and Firefox have no request streams, and on an iPhone
// every browser is Safari underneath.
//
// That is the worst possible place to lose it. Half of what this product is for
// is a solo somebody found on their phone, so a phone upload of up to 500 MB is
// the normal case, not the edge: a bar that sits at zero for four minutes reads
// as broken, and the learner closes the tab. Silently ignored means we would not
// find out from an error either.
//
// XMLHttpRequest has reported upload progress in every browser for twenty years,
// so the bytes go through it and everything else goes through ky.
//
// The bytes go straight to storage rather than through the pipeline, so they
// are paid for once. What authorises them is a signed URL that create_job
// minted, not the learner's session: storage checks an Authorization header
// only once it has read the whole body, which for a long upload is minutes
// after the header was written, and a token that expires in between takes the
// upload down with it. A signed URL is good for two hours and is tied to the
// one path create_job chose, so the policies in
// supabase/migrations/0001_jobs.sql still decide where it may land.

export type UploadProgress = (fraction: number) => void;

export class UploadFailed extends Error {
  readonly status: number;
  constructor(status: number, detail: string) {
    super(detail);
    this.name = 'UploadFailed';
    this.status = status;
  }
}

export type UploadArgs = {
  /** The signed URL create_job handed back. The browser never builds one. */
  url: string;
  file: File;
  onProgress?: UploadProgress;
  signal?: AbortSignal;
  /** Stood in for by tests, which have no storage to upload to. */
  createRequest?: () => XMLHttpRequest;
};

/**
 * Uploads one file to Supabase storage. Resolves when the bytes have landed.
 *
 * Rejects with an AbortError when `signal` fires, which is the same shape the
 * upload screen already watches for, and with UploadFailed otherwise.
 */
export function uploadFile({
  url,
  file,
  onProgress,
  signal,
  createRequest = () => new XMLHttpRequest(),
}: UploadArgs): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());

    const xhr = createRequest();

    const onAbort = () => xhr.abort();
    const done = () => signal?.removeEventListener('abort', onAbort);

    // PUT, and the signed route rather than the plain object one. No
    // Authorization header: the token in the query string is the permission,
    // and sending a stale bearer alongside it is how storage ends up refusing
    // an upload it would otherwise have taken.
    xhr.open('PUT', url, true);
    // Storage stores this and hands it back on download, so the browser knows
    // what it is playing later. A blank type is better than a guessed one.
    if (file.type) xhr.setRequestHeader('Content-Type', file.type);

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onProgress?.(Math.min(1, e.loaded / e.total));
    };
    // The last onprogress can land just short of the end, which leaves the bar
    // at 99% while the screen moves on. Finish it.
    xhr.upload.onload = () => onProgress?.(1);

    xhr.onload = () => {
      done();
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      reject(new UploadFailed(xhr.status, detailOf(xhr) || `Storage refused the upload (${xhr.status}).`));
    };
    xhr.onerror = () => {
      done();
      // No status and no body: the request never reached storage. Nearly always
      // the connection, occasionally CORS on a misconfigured project.
      reject(new UploadFailed(0, 'The upload could not reach storage.'));
    };
    xhr.ontimeout = () => {
      done();
      reject(new UploadFailed(0, 'The upload timed out.'));
    };
    xhr.onabort = () => {
      done();
      reject(abortError());
    };

    signal?.addEventListener('abort', onAbort, { once: true });
    onProgress?.(0);
    xhr.send(file);
  });
}

function abortError(): DOMException {
  return new DOMException('Upload cancelled', 'AbortError');
}

/** Storage answers errors as JSON. Anything else is not worth showing. */
function detailOf(xhr: XMLHttpRequest): string {
  try {
    const body = JSON.parse(xhr.responseText) as { message?: string; error?: string };
    return body.message ?? body.error ?? '';
  } catch {
    return '';
  }
}
