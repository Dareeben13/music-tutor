import ky, { HTTPError, isHTTPError, isTimeoutError, type KyInstance } from 'ky';

// The HTTP client for the pipeline's endpoints (musictutor/api.py).
//
// One place decides three things that were otherwise going to be copied into
// every call: the token goes on, a FastAPI error turns into a sentence, and a
// POST is never retried.

/** How long to wait on one call. */
const TIMEOUT_MS = 30_000;

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export type ApiOptions = {
  /** PUBLIC_API_BASE_URL: the Modal app's URL. */
  baseUrl: string;
  /** The caller's Supabase access token, refreshed if it had expired. */
  accessToken: () => Promise<string | null>;
  /** Stood in for by tests, which have no pipeline to call. */
  fetch?: typeof fetch;
};

export function createApi({ baseUrl, accessToken, fetch: fetchImpl }: ApiOptions): KyInstance {
  return ky.create({
    // The trailing slash matters. ky resolves a path against this as a URL, and
    // without one the last segment of a base that has a path gets replaced
    // rather than extended.
    baseUrl: baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`,
    // 30 seconds, not ky's 10. A cold Modal container has to start before it can
    // answer, and the first call of the day pays for that.
    timeout: TIMEOUT_MS,
    ...(fetchImpl ? { fetch: fetchImpl } : {}),
    // ky retries GET and friends, never POST, which is what we want and why the
    // methods are left alone: create_job inserts a row, so repeating one whose
    // reply was merely slow would leave a job nobody is uploading to.
    hooks: {
      beforeRequest: [
        async ({ request }) => {
          const token = await accessToken();
          // No throw here. A missing token is a signed-out caller, and the
          // endpoint's own 401 says so more clearly than a client-side guess.
          if (token) request.headers.set('Authorization', `Bearer ${token}`);
        },
      ],
      beforeError: [
        async ({ error }) => {
          // FastAPI puts the readable part in `detail`. Without this, every
          // failure arrives as "Request failed with status code 409", which
          // tells a learner nothing about an upload that has not landed yet.
          if (isHTTPError(error)) error.message = (await detailOf(error)) || error.message;
          return error;
        },
      ],
    },
  });
}

async function detailOf(error: HTTPError): Promise<string> {
  try {
    const body = (await error.response.clone().json()) as { detail?: unknown };
    if (typeof body.detail === 'string') return body.detail;
    // A 422 from pydantic answers with a list of what was wrong per field. Those
    // name our own request shape, so they are for the logs, not for a screen.
    if (Array.isArray(body.detail)) return 'The pipeline would not accept this clip.';
    return '';
  } catch {
    return '';
  }
}

/** Turns whatever ky threw into one error type, with a sentence worth showing. */
export function asApiError(error: unknown): ApiError {
  if (isHTTPError(error)) return new ApiError(error.response.status, error.message);
  if (isTimeoutError(error)) return new ApiError(0, 'The pipeline took too long to answer.');
  // A dead connection. From a browser this is a flat "Failed to fetch" whether
  // the network is down, the URL is wrong or CORS refused it, so the message
  // says only the part that is certain.
  return new ApiError(0, 'Could not reach the pipeline.');
}
