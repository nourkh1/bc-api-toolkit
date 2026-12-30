# Errors and retries

## Error types

Every error extends `BcError`, so you can catch the whole family at once.

| Class | When | Useful fields |
|---|---|---|
| `BcApiError` | Business Central answered with an error status | `status`, `code`, `message`, `requestId`, `retryAfterSeconds`, `details`, `isThrottled`, `isNotFound`, `isConflict`, `isAuthError`, `isServerError` |
| `BcAuthError` | Microsoft Entra ID refused to issue a token | `status`, `code` (for example `invalid_client`) |
| `BcTimeoutError` | No answer within `timeoutMs` (default 60 s) | `timeoutMs`, `request` |
| `BcNetworkError` | The request never reached the server | `cause`, `request` |

```ts
import { BcApiError, BcAuthError } from "bc-api-toolkit";

try {
  await client.update("customers", id, changes, { etag: etagOf(customer) });
} catch (error) {
  if (error instanceof BcApiError && error.isConflict) {
    // Someone changed the record after you read it: read it again and reapply.
  } else if (error instanceof BcApiError && error.isNotFound) {
    // The record was deleted.
  } else if (error instanceof BcAuthError) {
    // Check the app registration, the secret, and admin consent.
  } else {
    throw error;
  }
}
```

Error messages include the HTTP method, the path, the status, Business Central's error code and its message. They **never** include the access token or the query string, because OData filters often contain customer data. Keep `requestId` when you open a support case with Microsoft.

## Retries

The client retries automatically with exponential backoff and full jitter, and honours `Retry-After` when the server sends it.

| Situation | GET, PUT, DELETE | POST, PATCH |
|---|---|---|
| 429 Too Many Requests | Retried | Retried (the request was rejected before processing) |
| 408, 500, 502, 503, 504 | Retried | Not retried by default |
| Timeout or network error | Retried | Not retried by default |
| 401 Unauthorized | One retry with a fresh token | One retry with a fresh token |
| Other 4xx | Not retried | Not retried |

POST and PATCH are not retried after a server error or timeout because the change may already have been saved, and repeating it could create a duplicate. If your calls are safe to repeat, set `retryNonIdempotent: true`.

```ts
const client = new BcClient({
  // ...
  retry: {
    maxRetries: 5,       // default 4
    baseDelayMs: 1000,   // default 500
    maxDelayMs: 60_000,  // default 60 000
    retryNonIdempotent: false,
    onRetry: ({ attempt, delayMs, status, path }) =>
      logger.warn({ attempt, delayMs, status, path }, "Retrying Business Central request"),
  },
});
```

## Rate limits

Business Central online limits OData requests per user (for service-to-service apps, per app): a rate limit over a 5-minute window, a small number of concurrent requests, and a queue. When you exceed them you get `429`, or `503` when a queued request waits too long. Current numbers: [Operational limits for Business Central online](https://learn.microsoft.com/dynamics365/business-central/dev-itpro/administration/operational-limits-online).

To stay inside them:

- Use larger pages (`maxPageSize`) instead of many small requests.
- Ask only for the fields you need with `select`.
- Run a few requests in parallel at most; the retry logic absorbs occasional throttling, not a flood.

## Timeouts and cancellation

Every request has a timeout (`timeoutMs`, default 60 000). Pass an `AbortSignal` to cancel; cancellation stops immediately and is never retried.

```ts
const controller = new AbortController();
setTimeout(() => controller.abort(), 10_000);
await client.list("items", undefined, { signal: controller.signal });
```
