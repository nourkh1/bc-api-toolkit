/**
 * Retry policy: exponential backoff with full jitter, honouring Retry-After.
 */

export interface RetryOptions {
  /** How many times to retry after the first attempt. Default 4. Set 0 to disable retries. */
  maxRetries?: number;
  /** First backoff step in milliseconds. Default 500. */
  baseDelayMs?: number;
  /** Upper bound for a single wait, including Retry-After. Default 60 000. */
  maxDelayMs?: number;
  /**
   * Retry POST and PATCH after a 5xx, timeout or network error. Default false,
   * because the server may have applied the change before the failure and a
   * retry could create a duplicate. A 429 is always retried, for every method,
   * because Business Central rejects the request before processing it.
   */
  retryNonIdempotent?: boolean;
  /** Called before each wait, for logging or metrics. */
  onRetry?: (info: RetryInfo) => void;
}

export interface RetryInfo {
  /** 1 for the first retry. */
  attempt: number;
  delayMs: number;
  method: string;
  path: string;
  /** HTTP status that triggered the retry, if any. */
  status?: number;
  /** Error that triggered the retry. */
  error: Error;
}

export interface ResolvedRetryOptions {
  maxRetries: number;
  baseDelayMs: number;
  maxDelayMs: number;
  retryNonIdempotent: boolean;
  onRetry: ((info: RetryInfo) => void) | undefined;
}

export function resolveRetryOptions(options: RetryOptions = {}): ResolvedRetryOptions {
  return {
    maxRetries: Math.max(0, options.maxRetries ?? 4),
    baseDelayMs: Math.max(0, options.baseDelayMs ?? 500),
    maxDelayMs: Math.max(0, options.maxDelayMs ?? 60_000),
    retryNonIdempotent: options.retryNonIdempotent ?? false,
    onRetry: options.onRetry,
  };
}

const IDEMPOTENT = new Set(["GET", "HEAD", "OPTIONS", "PUT", "DELETE"]);

/** Statuses worth retrying when the method is safe to repeat. */
const TRANSIENT_STATUSES = new Set([408, 500, 502, 503, 504]);

/** Decide whether a response status should be retried for this method. */
export function shouldRetryStatus(status: number, method: string, options: ResolvedRetryOptions): boolean {
  if (status === 429) return true;
  if (!TRANSIENT_STATUSES.has(status)) return false;
  return IDEMPOTENT.has(method.toUpperCase()) || options.retryNonIdempotent;
}

/** Decide whether a timeout or network error should be retried for this method. */
export function shouldRetryFailure(method: string, options: ResolvedRetryOptions): boolean {
  return IDEMPOTENT.has(method.toUpperCase()) || options.retryNonIdempotent;
}

/**
 * Wait time before retry number `attempt` (1-based).
 * Uses Retry-After when the server sent it, otherwise full jitter:
 * a random value between 0 and base * 2^(attempt-1), capped at maxDelayMs.
 */
export function computeDelayMs(
  attempt: number,
  options: ResolvedRetryOptions,
  retryAfterSeconds?: number,
  random: () => number = Math.random,
): number {
  if (retryAfterSeconds !== undefined && retryAfterSeconds >= 0) {
    return Math.min(Math.ceil(retryAfterSeconds * 1000), options.maxDelayMs);
  }
  const ceiling = Math.min(options.baseDelayMs * 2 ** (attempt - 1), options.maxDelayMs);
  return Math.floor(random() * ceiling);
}

/** Sleep that stops early, with the signal's reason, when the signal aborts. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
