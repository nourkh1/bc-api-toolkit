/**
 * The Business Central API client.
 */

import type { TokenProvider } from "./auth.js";
import { BcApiError, BcError, BcNetworkError, BcTimeoutError, type BcRequestInfo } from "./errors.js";
import { buildQuery, formatKey, literal, type ODataQuery } from "./odata.js";
import {
  computeDelayMs,
  resolveRetryOptions,
  shouldRetryFailure,
  shouldRetryStatus,
  sleep,
  type ResolvedRetryOptions,
  type RetryOptions,
} from "./retry.js";

/** Business Central online. */
export const DEFAULT_BASE_URL = "https://api.businesscentral.dynamics.com";

/** Which API to call: Microsoft's standard API, or a custom API page from an extension. */
export type ApiRoute =
  | { kind: "standard"; version?: string }
  | { kind: "custom"; publisher: string; group: string; version: string };

export interface BcClientOptions {
  /** Supplies bearer tokens. See {@link ClientCredentialsAuth}. */
  auth: TokenProvider;
  /** Entra ID tenant (directory) ID or domain. */
  tenantId: string;
  /** Environment name, for example `production` or `sandbox`. */
  environment: string;
  /** Company to scope entity calls to. Set it here or later with {@link BcClient.forCompany}. */
  companyId?: string;
  /** Standard API v2.0 by default. */
  api?: ApiRoute;
  /** Defaults to {@link DEFAULT_BASE_URL}. */
  baseUrl?: string;
  /**
   * Full API root, overriding baseUrl, tenantId, environment and api.
   * Use it for on-premises servers, for example `https://bc.example.com:7048/BC/api/v2.0`.
   */
  rootUrl?: string;
  /** Per-request timeout in milliseconds. Default 60 000. */
  timeoutMs?: number;
  /** Retry behaviour for throttling and transient failures. */
  retry?: RetryOptions;
  /** Page size to ask for (sent as `Prefer: odata.maxpagesize`). Business Central online allows up to 20 000. */
  maxPageSize?: number;
  /** Extra headers sent on every request, for example a custom `User-Agent`. Never put secrets here. */
  headers?: Record<string, string>;
  /** Custom fetch, for proxies or tests. Defaults to the global fetch. */
  fetch?: typeof fetch;
}

export interface RequestOptions {
  query?: ODataQuery;
  body?: unknown;
  headers?: Record<string, string>;
  /** Sent as `If-Match`. Required by Business Central for PATCH and DELETE. */
  ifMatch?: string;
  signal?: AbortSignal;
}

export interface BcResponse<T> {
  status: number;
  data: T;
  headers: Headers;
}

/** One page of a collection. */
export interface Page<T> {
  value: T[];
  /** Absolute URL of the next page, when there is one. */
  nextLink?: string;
  /** Total count, when requested with `count: true`. */
  count?: number;
}

export interface PagingOptions {
  /** Page size for this call, overriding the client's `maxPageSize`. */
  maxPageSize?: number;
  /** Stop after this many records. */
  maxItems?: number;
  signal?: AbortSignal;
}

export interface WriteOptions {
  /**
   * ETag of the record you read, from `@odata.etag`. Business Central rejects
   * the change with 412 if someone changed the record since. Pass `"*"` only
   * when you deliberately want to overwrite regardless.
   */
  etag: string;
  signal?: AbortSignal;
}

/** A record as Business Central returns it, with its ETag. */
export interface BcRecord {
  "@odata.etag"?: string;
  [field: string]: unknown;
}

/** A company, as returned by `companies`. */
export interface Company extends BcRecord {
  id: string;
  name: string;
  displayName: string;
  systemVersion?: string;
  businessProfileId?: string;
}

/** Read the ETag of a record, for {@link BcClient.update} and {@link BcClient.delete}. */
export function etagOf(record: BcRecord): string {
  const etag = record["@odata.etag"];
  if (typeof etag !== "string" || etag === "") {
    throw new BcError("This record has no @odata.etag. Read it from the API before updating or deleting it.");
  }
  return etag;
}

/**
 * Client for the Business Central API.
 *
 * Handles authentication, retries with backoff on throttling (429) and
 * transient failures, timeouts, server-driven paging and error parsing.
 * Instances are immutable: `forCompany` and `withApi` return new clients
 * that share the same token cache.
 */
export class BcClient {
  readonly rootUrl: string;
  readonly companyId: string | undefined;
  readonly #options: BcClientOptions;
  readonly #retry: ResolvedRetryOptions;
  readonly #fetch: typeof fetch;
  readonly #origin: string;

  constructor(options: BcClientOptions) {
    if (!options.auth) throw new TypeError("auth is required");
    if (!options.rootUrl) {
      requireSegment(options.tenantId, "tenantId");
      requireSegment(options.environment, "environment");
    }
    if (options.companyId !== undefined) literal.guid(options.companyId);
    if (options.maxPageSize !== undefined) assertPageSize(options.maxPageSize);

    this.#options = options;
    this.rootUrl = (options.rootUrl ?? defaultRoot(options)).replace(/\/+$/, "");
    this.companyId = options.companyId;
    this.#retry = resolveRetryOptions(options.retry);
    this.#fetch = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.#origin = new URL(this.rootUrl).origin;
  }

  /** A client scoped to one company. Entity calls then go to `companies(<id>)/<entity>`. */
  forCompany(companyId: string): BcClient {
    return new BcClient({ ...this.#options, companyId });
  }

  /** A client for another API route, such as a custom API published by an extension. */
  withApi(api: ApiRoute): BcClient {
    const { rootUrl: _ignored, ...rest } = this.#options;
    return new BcClient({ ...rest, api });
  }

  /** List the companies in the environment. */
  async companies(signal?: AbortSignal): Promise<Company[]> {
    const res = await this.request<{ value: Company[] }>("GET", "companies", signal ? { signal } : {});
    return res.data.value;
  }

  /** Read one page of a collection. */
  async list<T = BcRecord>(entity: string, query?: ODataQuery, options: PagingOptions = {}): Promise<Page<T>> {
    const res = await this.request<ODataCollection<T>>("GET", this.#entityPath(entity), {
      ...(query ? { query } : {}),
      headers: this.#pageHeaders(options.maxPageSize),
      ...(options.signal ? { signal: options.signal } : {}),
    });
    return toPage(res.data);
  }

  /** Read the page at a `nextLink` returned by {@link list}. */
  async nextPage<T = BcRecord>(nextLink: string, options: PagingOptions = {}): Promise<Page<T>> {
    const res = await this.request<ODataCollection<T>>("GET", nextLink, {
      headers: this.#pageHeaders(options.maxPageSize),
      ...(options.signal ? { signal: options.signal } : {}),
    });
    return toPage(res.data);
  }

  /** Iterate over every page, following `@odata.nextLink` until the last one. */
  async *pages<T = BcRecord>(entity: string, query?: ODataQuery, options: PagingOptions = {}): AsyncGenerator<T[]> {
    let page = await this.list<T>(entity, query, options);
    let seen = 0;
    for (;;) {
      let value = page.value;
      if (options.maxItems !== undefined) value = value.slice(0, Math.max(0, options.maxItems - seen));
      seen += value.length;
      if (value.length > 0) yield value;
      if (!page.nextLink || (options.maxItems !== undefined && seen >= options.maxItems)) return;
      page = await this.nextPage<T>(page.nextLink, options);
    }
  }

  /** Iterate over every record of a collection, one at a time, across all pages. */
  async *listAll<T = BcRecord>(entity: string, query?: ODataQuery, options: PagingOptions = {}): AsyncGenerator<T> {
    for await (const page of this.pages<T>(entity, query, options)) {
      yield* page;
    }
  }

  /** Read one record by its key (usually its `id` GUID). */
  async get<T = BcRecord>(
    entity: string,
    key: string | number,
    query?: Pick<ODataQuery, "select" | "expand">,
    signal?: AbortSignal,
  ): Promise<T> {
    const res = await this.request<T>("GET", `${this.#entityPath(entity)}(${formatKey(key)})`, {
      ...(query ? { query } : {}),
      ...(signal ? { signal } : {}),
    });
    return res.data;
  }

  /** Create a record. Not retried after a 5xx unless `retry.retryNonIdempotent` is set. */
  async create<T = BcRecord>(entity: string, body: object, signal?: AbortSignal): Promise<T> {
    const res = await this.request<T>("POST", this.#entityPath(entity), { body, ...(signal ? { signal } : {}) });
    return res.data;
  }

  /** Update a record. Requires the ETag you read, to avoid overwriting someone else's change. */
  async update<T = BcRecord>(entity: string, key: string | number, body: object, options: WriteOptions): Promise<T> {
    requireEtag(options);
    const res = await this.request<T>("PATCH", `${this.#entityPath(entity)}(${formatKey(key)})`, {
      body,
      ifMatch: options.etag,
      ...(options.signal ? { signal: options.signal } : {}),
    });
    return res.data;
  }

  /** Delete a record. Requires the ETag you read. */
  async delete(entity: string, key: string | number, options: WriteOptions): Promise<void> {
    requireEtag(options);
    await this.request<undefined>("DELETE", `${this.#entityPath(entity)}(${formatKey(key)})`, {
      ifMatch: options.etag,
      ...(options.signal ? { signal: options.signal } : {}),
    });
  }

  /**
   * Call a bound action, such as `salesInvoices(<id>)/Microsoft.NAV.post`.
   * Actions change data, so they are only retried on 429.
   */
  async action(entity: string, key: string | number, actionName: string, signal?: AbortSignal): Promise<void> {
    const name = actionName.includes(".") ? actionName : `Microsoft.NAV.${actionName}`;
    await this.request<undefined>("POST", `${this.#entityPath(entity)}(${formatKey(key)})/${name}`, {
      ...(signal ? { signal } : {}),
    });
  }

  /**
   * Send any request. `path` is relative to the API root (for example
   * `companies(<id>)/items`), or an absolute URL on the same host, such as a
   * `nextLink`. Absolute URLs on any other host are refused, so a token is
   * never sent anywhere else.
   */
  async request<T>(method: string, path: string, options: RequestOptions = {}): Promise<BcResponse<T>> {
    const verb = method.toUpperCase();
    const url = this.#resolveUrl(path) + buildQuery(options.query);
    const info: BcRequestInfo = { method: verb, path: new URL(url).pathname };
    const timeoutMs = this.#options.timeoutMs ?? 60_000;
    let refreshedAfter401 = false;

    for (let attempt = 0; ; attempt++) {
      options.signal?.throwIfAborted();
      const token = await this.#options.auth.getToken(options.signal);
      options.signal?.throwIfAborted();
      const headers: Record<string, string> = {
        accept: "application/json",
        ...this.#options.headers,
        ...options.headers,
        authorization: `Bearer ${token}`,
      };
      if (options.body !== undefined) headers["content-type"] = "application/json";
      if (options.ifMatch !== undefined) headers["if-match"] = options.ifMatch;

      const timeout = AbortSignal.timeout(timeoutMs);
      const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;

      let response: Response;
      try {
        response = await this.#fetch(url, {
          method: verb,
          headers,
          ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
          signal,
        });
      } catch (cause) {
        if (options.signal?.aborted) throw options.signal.reason;
        const error = timeout.aborted ? new BcTimeoutError(info, timeoutMs) : new BcNetworkError(info, cause);
        if (attempt < this.#retry.maxRetries && shouldRetryFailure(verb, this.#retry)) {
          await this.#wait(attempt + 1, info, error, undefined, undefined, options.signal);
          continue;
        }
        throw error;
      }

      if (response.ok) {
        return { status: response.status, data: await readBody<T>(response), headers: response.headers };
      }

      if (response.status === 401 && !refreshedAfter401 && this.#options.auth.invalidate) {
        refreshedAfter401 = true;
        this.#options.auth.invalidate();
        await response.body?.cancel().catch(() => undefined);
        attempt--; // a token refresh does not count as a retry
        continue;
      }

      const error = await BcApiError.fromResponse(response, info);
      if (attempt < this.#retry.maxRetries && shouldRetryStatus(response.status, verb, this.#retry)) {
        await this.#wait(attempt + 1, info, error, response.status, error.retryAfterSeconds, options.signal);
        continue;
      }
      throw error;
    }
  }

  async #wait(
    attempt: number,
    info: BcRequestInfo,
    error: Error,
    status: number | undefined,
    retryAfterSeconds: number | undefined,
    signal: AbortSignal | undefined,
  ): Promise<void> {
    const delayMs = computeDelayMs(attempt, this.#retry, retryAfterSeconds);
    this.#retry.onRetry?.({
      attempt,
      delayMs,
      method: info.method,
      path: info.path,
      error,
      ...(status !== undefined ? { status } : {}),
    });
    await sleep(delayMs, signal);
  }

  #entityPath(entity: string): string {
    const name = entity.replace(/^\/+|\/+$/g, "");
    if (name === "") throw new TypeError("entity is required");
    if (name === "companies" || name.startsWith("companies(")) return name;
    if (!this.companyId) {
      throw new BcError(
        `No company selected for "${name}". Call client.forCompany(id) first; client.companies() lists them.`,
      );
    }
    return `companies(${this.companyId})/${name}`;
  }

  #pageHeaders(maxPageSize: number | undefined): Record<string, string> {
    const size = maxPageSize ?? this.#options.maxPageSize;
    if (size === undefined) return {};
    assertPageSize(size);
    return { prefer: `odata.maxpagesize=${size}` };
  }

  #resolveUrl(path: string): string {
    if (/^https?:\/\//i.test(path)) {
      const url = new URL(path);
      if (url.origin !== this.#origin) {
        throw new BcError(`Refusing to send the access token to another host: ${url.origin}`);
      }
      return url.toString();
    }
    return `${this.rootUrl}/${path.replace(/^\/+/, "")}`;
  }
}

interface ODataCollection<T> {
  value: T[];
  "@odata.nextLink"?: string;
  "@odata.count"?: number;
}

function toPage<T>(data: ODataCollection<T>): Page<T> {
  const page: Page<T> = { value: Array.isArray(data?.value) ? data.value : [] };
  if (typeof data?.["@odata.nextLink"] === "string") page.nextLink = data["@odata.nextLink"];
  if (typeof data?.["@odata.count"] === "number") page.count = data["@odata.count"];
  return page;
}

async function readBody<T>(response: Response): Promise<T> {
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  if (text === "") return undefined as T;
  const type = response.headers.get("content-type") ?? "";
  if (type.includes("json")) return JSON.parse(text) as T;
  return text as T;
}

function defaultRoot(options: BcClientOptions): string {
  const base = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  const api = options.api ?? { kind: "standard" };
  const apiPath =
    api.kind === "standard"
      ? `api/${api.version ?? "v2.0"}`
      : `api/${seg(api.publisher, "publisher")}/${seg(api.group, "group")}/${seg(api.version, "version")}`;
  return `${base}/v2.0/${seg(options.tenantId, "tenantId")}/${seg(options.environment, "environment")}/${apiPath}`;
}

function seg(value: string, name: string): string {
  requireSegment(value, name);
  return encodeURIComponent(value);
}

function requireSegment(value: unknown, name: string): void {
  if (typeof value !== "string" || value.trim() === "") throw new TypeError(`${name} is required`);
}

function requireEtag(options: WriteOptions | undefined): void {
  if (!options || typeof options.etag !== "string" || options.etag === "") {
    throw new TypeError('etag is required: pass etagOf(record), or "*" to overwrite deliberately');
  }
}

function assertPageSize(size: number): void {
  if (!Number.isInteger(size) || size < 1 || size > 20_000) {
    throw new TypeError("maxPageSize must be an integer from 1 to 20000");
  }
}
