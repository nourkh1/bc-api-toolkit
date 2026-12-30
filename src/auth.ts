/**
 * Authentication for the Business Central API.
 *
 * The client only needs a {@link TokenProvider}: anything that can hand back a
 * bearer token. Two are built in:
 *
 * - {@link ClientCredentialsAuth}: service-to-service (OAuth 2.0 client
 *   credentials) against Microsoft Entra ID, with caching and refresh.
 * - {@link StaticTokenAuth}: a token you already have, or a function that
 *   returns one (for example from MSAL or a managed identity).
 */

import { BcAuthError } from "./errors.js";

/** Anything that can supply a bearer token for the Business Central API. */
export interface TokenProvider {
  /** Return a valid access token. Called before every request; cache inside. */
  getToken(signal?: AbortSignal): Promise<string>;
  /**
   * Optional: forget any cached token. The client calls this once after a 401
   * so a revoked or expired token is replaced before giving up.
   */
  invalidate?(): void;
}

/** The scope for the Business Central API. */
export const BUSINESS_CENTRAL_SCOPE = "https://api.businesscentral.dynamics.com/.default";

/** Microsoft Entra ID authority for the public cloud. */
export const DEFAULT_AUTHORITY_HOST = "https://login.microsoftonline.com";

export interface ClientCredentialsOptions {
  /** Directory (tenant) ID or verified domain of the Entra ID tenant. */
  tenantId: string;
  /** Application (client) ID of the app registration. */
  clientId: string;
  /** Client secret of the app registration. Load it from a secret store or environment variable. */
  clientSecret: string;
  /** Defaults to the Business Central scope. */
  scope?: string;
  /** Defaults to https://login.microsoftonline.com. Change it for sovereign clouds. */
  authorityHost?: string;
  /** Refresh this many seconds before the token expires. Default 300. */
  refreshSkewSeconds?: number;
  /** Custom fetch, for proxies or tests. Defaults to the global fetch. */
  fetch?: typeof fetch;
}

interface CachedToken {
  token: string;
  /** Epoch milliseconds. */
  expiresAt: number;
}

/**
 * OAuth 2.0 client credentials flow (service-to-service).
 *
 * Tokens are cached until shortly before they expire, and concurrent callers
 * share one in-flight request instead of each fetching a token.
 *
 * The client secret is kept in a private field, so it does not appear in
 * `console.log`, `JSON.stringify` or error messages.
 */
export class ClientCredentialsAuth implements TokenProvider {
  readonly tenantId: string;
  readonly clientId: string;
  readonly scope: string;
  readonly #clientSecret: string;
  readonly #tokenUrl: string;
  readonly #skewMs: number;
  readonly #fetch: typeof fetch;
  #cached: CachedToken | undefined;
  #pending: Promise<CachedToken> | undefined;

  constructor(options: ClientCredentialsOptions) {
    requireValue(options.tenantId, "tenantId");
    requireValue(options.clientId, "clientId");
    requireValue(options.clientSecret, "clientSecret");
    this.tenantId = options.tenantId;
    this.clientId = options.clientId;
    this.scope = options.scope ?? BUSINESS_CENTRAL_SCOPE;
    this.#clientSecret = options.clientSecret;
    const host = (options.authorityHost ?? DEFAULT_AUTHORITY_HOST).replace(/\/+$/, "");
    this.#tokenUrl = `${host}/${encodeURIComponent(options.tenantId)}/oauth2/v2.0/token`;
    this.#skewMs = (options.refreshSkewSeconds ?? 300) * 1000;
    this.#fetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  }

  async getToken(signal?: AbortSignal): Promise<string> {
    const cached = this.#cached;
    if (cached && Date.now() < cached.expiresAt - this.#skewMs) return cached.token;

    if (!this.#pending) {
      this.#pending = this.#requestToken(signal).finally(() => {
        this.#pending = undefined;
      });
    }
    const fresh = await this.#pending;
    this.#cached = fresh;
    return fresh.token;
  }

  invalidate(): void {
    this.#cached = undefined;
  }

  toJSON(): Record<string, string> {
    return { tenantId: this.tenantId, clientId: this.clientId, scope: this.scope };
  }

  async #requestToken(signal?: AbortSignal): Promise<CachedToken> {
    const body = new URLSearchParams({
      grant_type: "client_credentials",
      client_id: this.clientId,
      client_secret: this.#clientSecret,
      scope: this.scope,
    });

    let response: Response;
    try {
      response = await this.#fetch(this.#tokenUrl, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
        body,
        ...(signal ? { signal } : {}),
      });
    } catch (cause) {
      throw new BcAuthError({
        status: 0,
        code: "network_error",
        message: cause instanceof Error ? cause.message : "The token endpoint could not be reached",
        cause,
      });
    }

    const text = await response.text();
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      // Leave json empty; handled below.
    }

    if (!response.ok) {
      const code = typeof json.error === "string" ? json.error : "";
      const description =
        typeof json.error_description === "string"
          ? firstLine(json.error_description)
          : response.statusText || "Token request failed";
      throw new BcAuthError({ status: response.status, code, message: description });
    }

    const token = json.access_token;
    if (typeof token !== "string" || token === "") {
      throw new BcAuthError({
        status: response.status,
        code: "invalid_response",
        message: "The token endpoint returned no access_token",
      });
    }
    const expiresIn = Number(json.expires_in ?? 3600);
    return { token, expiresAt: Date.now() + (Number.isFinite(expiresIn) ? expiresIn : 3600) * 1000 };
  }
}

/**
 * Use a token you already have, or a function that returns one.
 *
 * @example
 * new StaticTokenAuth(process.env.BC_TOKEN!)
 * new StaticTokenAuth(async () => (await msal.acquireTokenByClientCredential(req))!.accessToken)
 */
export class StaticTokenAuth implements TokenProvider {
  readonly #source: string | ((signal?: AbortSignal) => Promise<string>);

  constructor(source: string | ((signal?: AbortSignal) => Promise<string>)) {
    if (typeof source === "string") requireValue(source, "token");
    this.#source = source;
  }

  async getToken(signal?: AbortSignal): Promise<string> {
    return typeof this.#source === "string" ? this.#source : this.#source(signal);
  }

  toJSON(): Record<string, string> {
    return { type: "StaticTokenAuth" };
  }
}

function requireValue(value: unknown, name: string): void {
  if (typeof value !== "string" || value.trim() === "") {
    throw new TypeError(`${name} is required`);
  }
}

/** Entra ID descriptions include a trace id and timestamp on later lines; keep the readable first line. */
function firstLine(text: string): string {
  const line = text.split(/\r?\n/)[0] ?? text;
  return line.trim();
}
