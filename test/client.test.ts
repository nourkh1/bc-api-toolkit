import { describe, expect, it } from "vitest";
import {
  BcApiError,
  BcClient,
  BcError,
  BcNetworkError,
  BcTimeoutError,
  collect,
  etagOf,
  StaticTokenAuth,
  type BcClientOptions,
  type TokenProvider,
} from "../src/index.js";
import { bcError, COMPANY, json, mockFetch, RECORD_ID, TENANT } from "./helpers.js";

const ROOT = `https://api.businesscentral.dynamics.com/v2.0/${TENANT}/production/api/v2.0`;
const noWait = { baseDelayMs: 0, maxDelayMs: 0 };

function client(fetch: typeof globalThis.fetch, extra: Partial<BcClientOptions> = {}): BcClient {
  return new BcClient({
    auth: new StaticTokenAuth("token"),
    tenantId: TENANT,
    environment: "production",
    companyId: COMPANY,
    retry: noWait,
    fetch,
    ...extra,
  });
}

describe("URLs", () => {
  it("builds the standard API v2.0 root", () => {
    expect(client(mockFetch()).rootUrl).toBe(ROOT);
  });

  it("builds a custom API root", () => {
    const custom = client(mockFetch()).withApi({ kind: "custom", publisher: "contoso", group: "app1", version: "v1.0" });
    expect(custom.rootUrl).toBe(`https://api.businesscentral.dynamics.com/v2.0/${TENANT}/production/api/contoso/app1/v1.0`);
  });

  it("accepts a full root URL for on-premises servers", () => {
    const onPrem = client(mockFetch(), { rootUrl: "https://bc.example.test:7048/BC/api/v2.0/" });
    expect(onPrem.rootUrl).toBe("https://bc.example.test:7048/BC/api/v2.0");
  });

  it("scopes entity calls to the company and sends the bearer token", async () => {
    const fetch = mockFetch(json({ value: [] }));
    await client(fetch).list("customers", { top: 5 });
    expect(fetch.calls[0]!.url).toBe(`${ROOT}/companies(${COMPANY})/customers?$top=5`);
    expect(fetch.calls[0]!.headers.authorization).toBe("Bearer token");
  });

  it("explains how to pick a company when none is set", async () => {
    const noCompany = client(mockFetch(), { companyId: undefined as unknown as string });
    await expect(noCompany.list("customers")).rejects.toThrow(/forCompany/);
  });

  it("rejects a company id that is not a GUID", () => {
    expect(() => client(mockFetch(), { companyId: "CRONUS" })).toThrow(TypeError);
  });
});

describe("companies", () => {
  it("lists companies without needing a company id", async () => {
    const fetch = mockFetch(json({ value: [{ id: COMPANY, name: "Test", displayName: "Test" }] }));
    const companies = await client(fetch, { companyId: undefined as unknown as string }).companies();
    expect(companies).toHaveLength(1);
    expect(fetch.calls[0]!.url).toBe(`${ROOT}/companies`);
  });
});

describe("paging", () => {
  it("follows @odata.nextLink across pages", async () => {
    const fetch = mockFetch(
      json({ value: [{ n: 1 }, { n: 2 }], "@odata.nextLink": `${ROOT}/companies(${COMPANY})/items?$skiptoken=abc` }),
      json({ value: [{ n: 3 }], "@odata.nextLink": `${ROOT}/companies(${COMPANY})/items?$skiptoken=def` }),
      json({ value: [{ n: 4 }] }),
    );
    const items = await collect(client(fetch).listAll<{ n: number }>("items"));
    expect(items.map((i) => i.n)).toEqual([1, 2, 3, 4]);
    expect(fetch.calls).toHaveLength(3);
    expect(fetch.calls[1]!.url).toContain("$skiptoken=abc");
  });

  it("stops at maxItems without fetching more pages", async () => {
    const fetch = mockFetch(json({ value: [{ n: 1 }, { n: 2 }, { n: 3 }], "@odata.nextLink": `${ROOT}/next` }));
    const items = await collect(client(fetch).listAll("items", undefined, { maxItems: 2 }));
    expect(items).toHaveLength(2);
    expect(fetch.calls).toHaveLength(1);
  });

  it("sends the page size as Prefer: odata.maxpagesize", async () => {
    const fetch = mockFetch(json({ value: [] }));
    await client(fetch, { maxPageSize: 500 }).list("items");
    expect(fetch.calls[0]!.headers.prefer).toBe("odata.maxpagesize=500");
  });

  it("rejects page sizes above the online limit", () => {
    expect(() => client(mockFetch(), { maxPageSize: 50_000 })).toThrow(TypeError);
  });

  it("refuses to follow a nextLink to another host, so the token stays private", async () => {
    const fetch = mockFetch(json({ value: [{ n: 1 }], "@odata.nextLink": "https://evil.example.test/steal" }));
    const iterator = client(fetch).listAll("items");
    await expect(collect(iterator)).rejects.toThrow(/another host/);
    expect(fetch.calls).toHaveLength(1);
  });

  it("returns the count when asked", async () => {
    const fetch = mockFetch(json({ value: [], "@odata.count": 42 }));
    const page = await client(fetch).list("items", { count: true });
    expect(page.count).toBe(42);
  });
});

describe("writes", () => {
  it("creates with POST and a JSON body", async () => {
    const fetch = mockFetch(json({ id: RECORD_ID, displayName: "New" }, 201));
    const created = await client(fetch).create("customers", { displayName: "New" });
    expect(created).toMatchObject({ id: RECORD_ID });
    expect(fetch.calls[0]!.method).toBe("POST");
    expect(fetch.calls[0]!.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(fetch.calls[0]!.body!)).toEqual({ displayName: "New" });
  });

  it("updates with PATCH and If-Match from the record's ETag", async () => {
    const fetch = mockFetch(json({ id: RECORD_ID }));
    const record = { id: RECORD_ID, "@odata.etag": 'W/"JzQ0O0VnQUFBQUo3QkRFQU1BQXdBREFBTUFBd0FBQUFBQT09MTswMDsn"' };
    await client(fetch).update("customers", RECORD_ID, { displayName: "Renamed" }, { etag: etagOf(record) });
    expect(fetch.calls[0]!.method).toBe("PATCH");
    expect(fetch.calls[0]!.url).toBe(`${ROOT}/companies(${COMPANY})/customers(${RECORD_ID})`);
    expect(fetch.calls[0]!.headers["if-match"]).toBe(record["@odata.etag"]);
  });

  it("requires an ETag for update and delete", async () => {
    const c = client(mockFetch());
    await expect(c.update("customers", RECORD_ID, {}, { etag: "" })).rejects.toThrow(/etag is required/);
    await expect(c.delete("customers", RECORD_ID, undefined as never)).rejects.toThrow(/etag is required/);
  });

  it("deletes and handles 204 No Content", async () => {
    const fetch = mockFetch(new Response(null, { status: 204 }));
    await expect(client(fetch).delete("customers", RECORD_ID, { etag: "*" })).resolves.toBeUndefined();
    expect(fetch.calls[0]!.method).toBe("DELETE");
  });

  it("calls bound actions with the Microsoft.NAV prefix", async () => {
    const fetch = mockFetch(new Response(null, { status: 204 }));
    await client(fetch).action("salesInvoices", RECORD_ID, "post");
    expect(fetch.calls[0]!.url).toBe(`${ROOT}/companies(${COMPANY})/salesInvoices(${RECORD_ID})/Microsoft.NAV.post`);
  });

  it("explains a missing ETag on a record", () => {
    expect(() => etagOf({ id: RECORD_ID })).toThrow(BcError);
  });
});

describe("errors", () => {
  it("parses Business Central error bodies", async () => {
    const fetch = mockFetch(
      bcError(404, "Internal_RecordNotFound", "The Customer does not exist.", { "request-id": "req-123" }),
    );
    const err = await client(fetch).get("customers", RECORD_ID).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BcApiError);
    const apiError = err as BcApiError;
    expect(apiError.status).toBe(404);
    expect(apiError.code).toBe("Internal_RecordNotFound");
    expect(apiError.isNotFound).toBe(true);
    expect(apiError.requestId).toBe("req-123");
    expect(apiError.message).toContain("The Customer does not exist.");
  });

  it("flags concurrency conflicts", async () => {
    const fetch = mockFetch(bcError(412, "Request_EntityChanged", "Another user has already changed the record."));
    const err = (await client(fetch)
      .update("customers", RECORD_ID, {}, { etag: 'W/"old"' })
      .catch((e: unknown) => e)) as BcApiError;
    expect(err.isConflict).toBe(true);
  });

  it("does not put the query string or the token in error messages", async () => {
    const fetch = mockFetch(bcError(400, "BadRequest_InvalidToken", "Bad filter"));
    const err = (await client(fetch, { auth: new StaticTokenAuth("super-secret-token") })
      .list("customers", { filter: "email eq 'someone@example.test'" })
      .catch((e: unknown) => e)) as BcApiError;
    expect(err.message).not.toContain("someone@example.test");
    expect(err.message).not.toContain("super-secret-token");
    expect(err.request.path).toBe(`/v2.0/${TENANT}/production/api/v2.0/companies(${COMPANY})/customers`);
  });

  it("handles non-JSON error bodies", async () => {
    const fetch = mockFetch(new Response("<html>Bad gateway</html>", { status: 400 }));
    const err = (await client(fetch).list("items").catch((e: unknown) => e)) as BcApiError;
    expect(err.status).toBe(400);
    expect(err.message).toContain("Bad gateway");
  });
});

describe("retries", () => {
  it("retries 429 using Retry-After, then succeeds", async () => {
    const retries: number[] = [];
    const fetch = mockFetch(
      bcError(429, "Application_TooManyRequests", "Too many requests", { "retry-after": "0" }),
      json({ value: [{ n: 1 }] }),
    );
    const page = await client(fetch, {
      retry: { ...noWait, onRetry: (info) => retries.push(info.status ?? 0) },
    }).list("items");
    expect(page.value).toHaveLength(1);
    expect(retries).toEqual([429]);
  });

  it("retries 429 even for POST, because the request was not processed", async () => {
    const fetch = mockFetch(bcError(429, "TooMany", "slow down"), json({ id: RECORD_ID }, 201));
    await client(fetch).create("customers", { displayName: "x" });
    expect(fetch.calls).toHaveLength(2);
  });

  it("does not retry POST after a 503, to avoid duplicates", async () => {
    const fetch = mockFetch(bcError(503, "ServiceUnavailable", "busy"));
    const err = (await client(fetch).create("customers", {}).catch((e: unknown) => e)) as BcApiError;
    expect(err.status).toBe(503);
    expect(fetch.calls).toHaveLength(1);
  });

  it("retries GET after a 503 and a network error", async () => {
    const fetch = mockFetch(bcError(503, "ServiceUnavailable", "busy"), new TypeError("socket hang up"), json({ value: [] }));
    await client(fetch).list("items");
    expect(fetch.calls).toHaveLength(3);
  });

  it("gives up after maxRetries and throws the last error", async () => {
    const fetch = mockFetch(bcError(503, "A", "1"), bcError(503, "B", "2"), bcError(503, "C", "3"));
    const err = (await client(fetch, { retry: { ...noWait, maxRetries: 2 } })
      .list("items")
      .catch((e: unknown) => e)) as BcApiError;
    expect(err.code).toBe("C");
    expect(fetch.calls).toHaveLength(3);
  });

  it("wraps network failures in BcNetworkError when retries run out", async () => {
    const fetch = mockFetch(new TypeError("fetch failed"));
    const err = await client(fetch, { retry: { maxRetries: 0 } }).list("items").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BcNetworkError);
  });

  it("refreshes the token once after a 401", async () => {
    let issued = 0;
    let invalidated = 0;
    const auth: TokenProvider = {
      getToken: async () => `token-${++issued}`,
      invalidate: () => {
        invalidated++;
      },
    };
    const fetch = mockFetch(bcError(401, "Unauthorized", "expired"), json({ value: [] }));
    await client(fetch, { auth }).list("items");
    expect(invalidated).toBe(1);
    expect(fetch.calls[1]!.headers.authorization).toBe("Bearer token-2");
  });

  it("throws on a second 401 instead of looping", async () => {
    const auth: TokenProvider = { getToken: async () => "t", invalidate: () => undefined };
    const fetch = mockFetch(bcError(401, "Unauthorized", "no"), bcError(401, "Unauthorized", "still no"));
    const err = (await client(fetch, { auth }).list("items").catch((e: unknown) => e)) as BcApiError;
    expect(err.isAuthError).toBe(true);
    expect(fetch.calls).toHaveLength(2);
  });
});

describe("timeouts and cancellation", () => {
  const hang = (call: { url: string }, signal?: AbortSignal) =>
    new Promise<Response>((_, reject) => {
      if (signal?.aborted) {
        reject(signal.reason);
        return;
      }
      signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
      void call;
    });

  function hangingFetch(): typeof fetch {
    return ((_input: RequestInfo | URL, init?: RequestInit) => hang({ url: "" }, init?.signal ?? undefined)) as typeof fetch;
  }

  it("throws BcTimeoutError when the server does not answer in time", async () => {
    const err = await client(hangingFetch(), { timeoutMs: 20, retry: { maxRetries: 0 } })
      .list("items")
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BcTimeoutError);
  });

  it("stops immediately when the caller aborts, without retrying", async () => {
    const controller = new AbortController();
    const pending = client(hangingFetch(), { timeoutMs: 10_000 }).list("items", undefined, { signal: controller.signal });
    controller.abort(new Error("cancelled by caller"));
    await expect(pending).rejects.toThrow("cancelled by caller");
  });
});
