import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import { BcAuthError, ClientCredentialsAuth, StaticTokenAuth } from "../src/index.js";
import { json, mockFetch, TENANT } from "./helpers.js";

const SECRET = "test-secret-value-not-real";

function auth(fetch: typeof globalThis.fetch, extra: Partial<ConstructorParameters<typeof ClientCredentialsAuth>[0]> = {}) {
  return new ClientCredentialsAuth({ tenantId: TENANT, clientId: "client-id", clientSecret: SECRET, fetch, ...extra });
}

describe("ClientCredentialsAuth", () => {
  it("requests a token with the client credentials grant and the Business Central scope", async () => {
    const fetch = mockFetch(json({ access_token: "token-1", expires_in: 3600 }));
    const token = await auth(fetch).getToken();

    expect(token).toBe("token-1");
    const call = fetch.calls[0]!;
    expect(call.url).toBe(`https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/token`);
    expect(call.method).toBe("POST");
    const form = new URLSearchParams(call.body);
    expect(form.get("grant_type")).toBe("client_credentials");
    expect(form.get("scope")).toBe("https://api.businesscentral.dynamics.com/.default");
    expect(form.get("client_secret")).toBe(SECRET);
  });

  it("caches the token until it is close to expiry", async () => {
    const fetch = mockFetch(json({ access_token: "token-1", expires_in: 3600 }));
    const provider = auth(fetch);
    await provider.getToken();
    await provider.getToken();
    expect(fetch.calls).toHaveLength(1);
  });

  it("refreshes a token that is inside the refresh window", async () => {
    const fetch = mockFetch(
      json({ access_token: "short", expires_in: 60 }),
      json({ access_token: "fresh", expires_in: 3600 }),
    );
    const provider = auth(fetch, { refreshSkewSeconds: 120 });
    expect(await provider.getToken()).toBe("short");
    expect(await provider.getToken()).toBe("fresh");
  });

  it("shares one request between concurrent callers", async () => {
    const fetch = mockFetch(json({ access_token: "token-1", expires_in: 3600 }));
    const provider = auth(fetch);
    const tokens = await Promise.all([provider.getToken(), provider.getToken(), provider.getToken()]);
    expect(tokens).toEqual(["token-1", "token-1", "token-1"]);
    expect(fetch.calls).toHaveLength(1);
  });

  it("fetches a new token after invalidate()", async () => {
    const fetch = mockFetch(json({ access_token: "a", expires_in: 3600 }), json({ access_token: "b", expires_in: 3600 }));
    const provider = auth(fetch);
    await provider.getToken();
    provider.invalidate();
    expect(await provider.getToken()).toBe("b");
  });

  it("throws BcAuthError with the OAuth error code and the first line of the description", async () => {
    const fetch = mockFetch(
      json(
        {
          error: "invalid_client",
          error_description: "AADSTS7000215: Invalid client secret provided.\r\nTrace ID: x\r\nTimestamp: y",
        },
        401,
      ),
    );
    const err = await auth(fetch).getToken().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BcAuthError);
    expect((err as BcAuthError).code).toBe("invalid_client");
    expect((err as BcAuthError).message).toContain("Invalid client secret provided.");
    expect((err as BcAuthError).message).not.toContain("Trace ID");
  });

  it("wraps network failures", async () => {
    const fetch = mockFetch(new TypeError("fetch failed"));
    const err = await auth(fetch).getToken().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BcAuthError);
    expect((err as BcAuthError).code).toBe("network_error");
  });

  it("never exposes the client secret when logged or serialised", () => {
    const provider = auth(mockFetch());
    expect(JSON.stringify(provider)).not.toContain(SECRET);
    expect(inspect(provider, { depth: 5, showHidden: true })).not.toContain(SECRET);
    expect(String(provider)).not.toContain(SECRET);
  });

  it("supports another authority host for sovereign clouds", async () => {
    const fetch = mockFetch(json({ access_token: "t", expires_in: 3600 }));
    await auth(fetch, { authorityHost: "https://login.example.test/" }).getToken();
    expect(fetch.calls[0]!.url).toBe(`https://login.example.test/${TENANT}/oauth2/v2.0/token`);
  });

  it("rejects missing settings", () => {
    expect(() => new ClientCredentialsAuth({ tenantId: TENANT, clientId: "id", clientSecret: "" })).toThrow(
      "clientSecret is required",
    );
  });
});

describe("StaticTokenAuth", () => {
  it("returns a fixed token", async () => {
    expect(await new StaticTokenAuth("abc").getToken()).toBe("abc");
  });

  it("calls a token function each time", async () => {
    let n = 0;
    const provider = new StaticTokenAuth(async () => `t${++n}`);
    expect(await provider.getToken()).toBe("t1");
    expect(await provider.getToken()).toBe("t2");
  });

  it("does not serialise the token", () => {
    expect(JSON.stringify(new StaticTokenAuth("secret-token"))).not.toContain("secret-token");
  });
});
