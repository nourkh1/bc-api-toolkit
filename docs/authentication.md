# Authentication

Business Central online uses Microsoft Entra ID (formerly Azure AD). For integrations that run without a person signing in (scheduled jobs, middleware, back-end services), use **service-to-service** authentication: the OAuth 2.0 client credentials flow.

## 1. Register an app in Microsoft Entra ID

1. Sign in to the [Microsoft Entra admin center](https://entra.microsoft.com) and open **App registrations → New registration**.
2. Give it a clear name, choose single tenant unless you build for many customers, and register it.
3. Copy the **Application (client) ID** and the **Directory (tenant) ID** from the overview page.
4. Under **Certificates & secrets**, create a client secret and copy its **value** straight into your secret store. It is shown only once.
5. Under **API permissions → Add a permission → Dynamics 365 Business Central → Application permissions**, add **API.ReadWrite.All** (and **Automation.ReadWrite.All** if you use the automation APIs). Then select **Grant admin consent**.

## 2. Allow the app in Business Central

1. In Business Central, search for **Microsoft Entra applications** and select **New**.
2. Enter the **Client ID** from step 1 and a description that says who owns the integration.
3. Set **State** to **Enabled**.
4. Assign only the permission sets the integration needs. Applications cannot be given **SUPER**; follow least privilege.

Microsoft's full guide: [Using service-to-service authentication](https://learn.microsoft.com/dynamics365/business-central/dev-itpro/administration/automation-apis-using-s2s-authentication).

## 3. Use it

```ts
import { BcClient, ClientCredentialsAuth } from "bc-api-toolkit";

const auth = new ClientCredentialsAuth({
  tenantId: process.env.BC_TENANT_ID!,
  clientId: process.env.BC_CLIENT_ID!,
  clientSecret: process.env.BC_CLIENT_SECRET!,
});

const client = new BcClient({ auth, tenantId: process.env.BC_TENANT_ID!, environment: "sandbox" });
```

What `ClientCredentialsAuth` does for you:

- **Caches** the token and refreshes it 5 minutes before it expires (`refreshSkewSeconds`).
- **Shares one request** when many calls need a token at the same time.
- **Recovers from a 401** once: the client clears the cached token and tries again with a fresh one.
- **Keeps the secret private**: it is stored in a private field, so it never shows up in `console.log`, `JSON.stringify` or error messages.

## Bring your own token

Already using MSAL, a managed identity, or a key vault integration? Pass a function to `StaticTokenAuth`, or implement the two-method `TokenProvider` interface:

```ts
import { StaticTokenAuth, type TokenProvider } from "bc-api-toolkit";

const auth = new StaticTokenAuth(async () => {
  const result = await msalApp.acquireTokenByClientCredential({
    scopes: ["https://api.businesscentral.dynamics.com/.default"],
  });
  return result!.accessToken;
});

// or
const custom: TokenProvider = {
  getToken: async (signal) => myTokenCache.get(signal),
  invalidate: () => myTokenCache.clear(), // optional, used after a 401
};
```

## Keeping secrets safe

- Load secrets from environment variables or a secret manager. Never hard-code them or commit a `.env` file.
- Prefer a **certificate** or a **managed identity** over a client secret in production; plug them in through `StaticTokenAuth` or a custom `TokenProvider`.
- Rotate client secrets before they expire, and give each integration its own app registration so you can revoke one without breaking others.
- The client refuses to send the token to any host other than the API root's host, even if a response contains a link elsewhere.
