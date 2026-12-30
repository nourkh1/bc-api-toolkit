import { describe, expect, it } from "vitest";
import { parseRetryAfterSeconds } from "../src/index.js";
import { computeDelayMs, resolveRetryOptions, shouldRetryFailure, shouldRetryStatus, sleep } from "../src/retry.js";

const defaults = resolveRetryOptions();

describe("computeDelayMs", () => {
  it("uses Retry-After when present, capped at maxDelayMs", () => {
    expect(computeDelayMs(1, defaults, 2)).toBe(2000);
    expect(computeDelayMs(1, resolveRetryOptions({ maxDelayMs: 1000 }), 30)).toBe(1000);
  });

  it("grows exponentially with full jitter", () => {
    const top = () => 0.9999;
    expect(computeDelayMs(1, defaults, undefined, top)).toBe(499);
    expect(computeDelayMs(3, defaults, undefined, top)).toBe(1999);
    expect(computeDelayMs(3, defaults, undefined, () => 0)).toBe(0);
  });

  it("never exceeds maxDelayMs", () => {
    expect(computeDelayMs(30, resolveRetryOptions({ maxDelayMs: 5000 }), undefined, () => 0.9999)).toBeLessThan(5000);
  });
});

describe("shouldRetryStatus", () => {
  it("always retries 429, for every method", () => {
    expect(shouldRetryStatus(429, "POST", defaults)).toBe(true);
    expect(shouldRetryStatus(429, "PATCH", defaults)).toBe(true);
  });

  it("retries transient 5xx only for idempotent methods by default", () => {
    expect(shouldRetryStatus(503, "GET", defaults)).toBe(true);
    expect(shouldRetryStatus(503, "DELETE", defaults)).toBe(true);
    expect(shouldRetryStatus(503, "POST", defaults)).toBe(false);
    expect(shouldRetryStatus(503, "POST", resolveRetryOptions({ retryNonIdempotent: true }))).toBe(true);
  });

  it("does not retry client errors", () => {
    for (const status of [400, 401, 403, 404, 409, 412]) {
      expect(shouldRetryStatus(status, "GET", defaults)).toBe(false);
    }
  });

  it("retries network failures only for idempotent methods by default", () => {
    expect(shouldRetryFailure("GET", defaults)).toBe(true);
    expect(shouldRetryFailure("POST", defaults)).toBe(false);
  });
});

describe("parseRetryAfterSeconds", () => {
  it("reads seconds and HTTP dates", () => {
    const now = Date.parse("2026-01-01T00:00:00Z");
    expect(parseRetryAfterSeconds("7")).toBe(7);
    expect(parseRetryAfterSeconds("Thu, 01 Jan 2026 00:00:30 GMT", now)).toBe(30);
    expect(parseRetryAfterSeconds("Wed, 31 Dec 2025 00:00:00 GMT", now)).toBe(0);
  });

  it("ignores missing or unreadable values", () => {
    expect(parseRetryAfterSeconds(null)).toBeUndefined();
    expect(parseRetryAfterSeconds("")).toBeUndefined();
    expect(parseRetryAfterSeconds("soon")).toBeUndefined();
  });
});

describe("sleep", () => {
  it("rejects when aborted", async () => {
    const controller = new AbortController();
    const pending = sleep(10_000, controller.signal);
    controller.abort(new Error("stop"));
    await expect(pending).rejects.toThrow("stop");
  });
});
