/**
 * Error types thrown by the toolkit.
 *
 * Every error is a subclass of {@link BcError}, so callers can catch the whole
 * family with one `instanceof` check and narrow further when they need to.
 *
 * Errors never carry access tokens, client secrets or request bodies. The URL
 * they report is the path only: query strings are dropped because OData
 * filters often contain customer data.
 */

/** Base class for every error this library throws. */
export class BcError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = new.target.name;
  }
}

/** One entry of a Business Central error response. */
export interface BcErrorDetail {
  code: string;
  message: string;
  target?: string;
}

/** Details about the failed request, safe to log. */
export interface BcRequestInfo {
  method: string;
  /** Path of the request, without the query string. */
  path: string;
}

/** The Business Central API answered with a non-success status. */
export class BcApiError extends BcError {
  /** HTTP status code. */
  readonly status: number;
  /** Error code from the response body, such as `Internal_RecordNotFound`. Empty when the body had none. */
  readonly code: string;
  /** Request id from the response headers, useful when you contact Microsoft support. */
  readonly requestId: string | undefined;
  /** Seconds to wait before retrying, when the server sent `Retry-After`. */
  readonly retryAfterSeconds: number | undefined;
  readonly request: BcRequestInfo;
  /** Nested details, when the server returned more than one error. */
  readonly details: BcErrorDetail[];

  constructor(init: {
    status: number;
    code: string;
    message: string;
    request: BcRequestInfo;
    requestId?: string | undefined;
    retryAfterSeconds?: number | undefined;
    details?: BcErrorDetail[];
  }) {
    const label = init.code ? `${init.status} ${init.code}` : `${init.status}`;
    super(`${init.request.method} ${init.request.path} failed (${label}): ${init.message}`);
    this.status = init.status;
    this.code = init.code;
    this.requestId = init.requestId;
    this.retryAfterSeconds = init.retryAfterSeconds;
    this.request = init.request;
    this.details = init.details ?? [];
  }

  /** 429: too many requests. Wait and try again. */
  get isThrottled(): boolean {
    return this.status === 429;
  }

  /** 404: the record or endpoint does not exist. */
  get isNotFound(): boolean {
    return this.status === 404;
  }

  /** 409 or 412: someone else changed the record, or the ETag you sent is stale. */
  get isConflict(): boolean {
    return this.status === 409 || this.status === 412;
  }

  /** 401 or 403: the token is missing, expired, or lacks permission. */
  get isAuthError(): boolean {
    return this.status === 401 || this.status === 403;
  }

  /** 5xx: a server-side problem. */
  get isServerError(): boolean {
    return this.status >= 500;
  }

  /** Build an error from a failed fetch response. Reads the body once. */
  static async fromResponse(response: Response, request: BcRequestInfo): Promise<BcApiError> {
    let code = "";
    let message = response.statusText || "Request failed";
    let details: BcErrorDetail[] = [];

    const text = await response.text().catch(() => "");
    if (text) {
      const parsed = parseErrorBody(text);
      if (parsed) {
        code = parsed.code;
        message = parsed.message || message;
        details = parsed.details;
      } else {
        message = truncate(text.trim(), 500);
      }
    }

    return new BcApiError({
      status: response.status,
      code,
      message,
      request,
      requestId: readRequestId(response.headers),
      retryAfterSeconds: parseRetryAfterSeconds(response.headers.get("retry-after")),
      details,
    });
  }
}

/** Getting an access token from Microsoft Entra ID failed. */
export class BcAuthError extends BcError {
  /** HTTP status of the token endpoint, or 0 when the request never got an answer. */
  readonly status: number;
  /** OAuth error code, such as `invalid_client`. */
  readonly code: string;

  constructor(init: { status: number; code: string; message: string; cause?: unknown }) {
    super(`Could not get an access token (${init.code || init.status}): ${init.message}`, {
      cause: init.cause,
    });
    this.status = init.status;
    this.code = init.code;
  }
}

/** The request took longer than the configured timeout. */
export class BcTimeoutError extends BcError {
  readonly request: BcRequestInfo;
  readonly timeoutMs: number;

  constructor(request: BcRequestInfo, timeoutMs: number) {
    super(`${request.method} ${request.path} timed out after ${timeoutMs} ms`);
    this.request = request;
    this.timeoutMs = timeoutMs;
  }
}

/** The request never reached the server, or the connection dropped. */
export class BcNetworkError extends BcError {
  readonly request: BcRequestInfo;

  constructor(request: BcRequestInfo, cause: unknown) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    super(`${request.method} ${request.path} could not reach the server: ${reason}`, { cause });
    this.request = request;
  }
}

function parseErrorBody(
  text: string,
): { code: string; message: string; details: BcErrorDetail[] } | undefined {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(body)) return undefined;
  // OData APIs wrap the error in { error: {...} }; some admin APIs return it bare.
  const err = isRecord(body.error) ? body.error : body;
  const code = typeof err.code === "string" ? err.code : "";
  const message = typeof err.message === "string" ? err.message : "";
  if (!code && !message) return undefined;

  const nested = Array.isArray(err.details) ? err.details : Array.isArray(err.clientError) ? err.clientError : [];
  const details: BcErrorDetail[] = nested.filter(isRecord).map((d) => ({
    code: typeof d.code === "string" ? d.code : "",
    message: typeof d.message === "string" ? d.message : "",
    ...(typeof d.target === "string" ? { target: d.target } : {}),
  }));
  return { code, message, details };
}

function readRequestId(headers: Headers): string | undefined {
  return (
    headers.get("request-id") ??
    headers.get("x-ms-request-id") ??
    headers.get("ms-correlation-x") ??
    headers.get("client-request-id") ??
    undefined
  );
}

/**
 * Parse a `Retry-After` header: either a number of seconds or an HTTP date.
 * Returns undefined when the header is missing or unreadable.
 */
export function parseRetryAfterSeconds(value: string | null, now: number = Date.now()): number | undefined {
  if (value === null) return undefined;
  const trimmed = value.trim();
  if (trimmed === "") return undefined;
  if (/^\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  const date = Date.parse(trimmed);
  if (Number.isNaN(date)) return undefined;
  return Math.max(0, (date - now) / 1000);
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
