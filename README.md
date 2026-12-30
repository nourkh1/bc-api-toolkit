# bc-api-toolkit

[![CI](https://github.com/nourkh1/bc-api-toolkit/actions/workflows/ci.yml/badge.svg)](https://github.com/nourkh1/bc-api-toolkit/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A small, dependency-free TypeScript toolkit for the **Microsoft Dynamics 365 Business Central** API.
It takes care of the parts every integration has to get right: authentication, paging, throttling, retries, errors and safe OData queries.

```ts
import { BcClient, ClientCredentialsAuth, filter } from "bc-api-toolkit";

const client = new BcClient({
  auth: new ClientCredentialsAuth({
    tenantId: process.env.BC_TENANT_ID!,
    clientId: process.env.BC_CLIENT_ID!,
    clientSecret: process.env.BC_CLIENT_SECRET!,
  }),
  tenantId: process.env.BC_TENANT_ID!,
  environment: "sandbox",
});

const [company] = await client.companies();
const bc = client.forCompany(company!.id);

for await (const customer of bc.listAll("customers", { filter: filter`balanceDue gt ${0}` })) {
  console.log(customer.displayName, customer.balanceDue);
}
```

## Features

- **Authentication**: OAuth 2.0 client credentials (service-to-service) with token caching, early refresh, shared in-flight requests and automatic recovery from a 401. Or bring your own token from MSAL, a managed identity or anything else.
- **Paging**: follows `@odata.nextLink` for you, record by record or page by page, with constant memory use and a page-size control.
- **Throttling and retries**: exponential backoff with jitter, honours `Retry-After`, retries 429 for every method and never repeats a POST or PATCH that might already have been saved.
- **Clear errors**: typed errors with the status, Business Central's error code, its message and the request id, plus helpers such as `isThrottled`, `isNotFound` and `isConflict`.
- **Safe queries**: a `filter` tagged template that quotes and escapes every value, so names like `O'Brien` and untrusted input can't break or change a query.
- **Safe updates**: updates and deletes require the record's ETag, so you never silently overwrite someone else's change.
- **Standard and custom APIs**: API v2.0 by default; switch to a custom API page from an extension, or point at an on-premises server.
- **Careful with secrets**: the client secret never appears in logs, errors or `JSON.stringify`; error messages leave out query strings; the token is never sent to another host.
- **Small**: no runtime dependencies. Node.js 20 or later, ESM, full TypeScript types.

## Install

```sh
npm install bc-api-toolkit
```

> Not yet on npm? Install from GitHub: `npm install github:nourkh1/bc-api-toolkit`.

## Setup

You need an app registration in Microsoft Entra ID with the **API.ReadWrite.All** application permission for Dynamics 365 Business Central, and the same app enabled on the **Microsoft Entra applications** page in Business Central. Step by step: [docs/authentication.md](docs/authentication.md).

## Usage

### Read

```ts
const page = await bc.list("items", { select: ["number", "displayName", "unitPrice"], top: 20 });
const item = await bc.get("items", page.value[0]!.id as string);
const everything = bc.listAll("items", undefined, { maxPageSize: 2000 }); // async iterator
```

### Write

```ts
import { etagOf } from "bc-api-toolkit";

const created = await bc.create("customers", { displayName: "Example Trading LLC" });
const updated = await bc.update("customers", created.id as string, { phoneNumber: "+000 0000 0000" }, { etag: etagOf(created) });
await bc.delete("customers", updated.id as string, { etag: etagOf(updated) });
```

### Actions

```ts
await bc.action("salesInvoices", invoiceId, "post"); // calls Microsoft.NAV.post
```

### Custom APIs and on-premises

```ts
const custom = bc.withApi({ kind: "custom", publisher: "contoso", group: "app1", version: "v1.0" });

const onPrem = new BcClient({ auth, tenantId: "", environment: "", rootUrl: "https://bc.example.com:7048/BC/api/v2.0" });
```

### Errors

```ts
import { BcApiError } from "bc-api-toolkit";

try {
  await bc.get("customers", id);
} catch (error) {
  if (error instanceof BcApiError && error.isNotFound) return null;
  throw error;
}
```

### Options

| Option | Default | Meaning |
|---|---|---|
| `auth` | required | A `TokenProvider`, usually `ClientCredentialsAuth` |
| `tenantId`, `environment` | required | Your Entra tenant and Business Central environment name |
| `companyId` | none | Company for entity calls; or use `forCompany(id)` |
| `api` | standard v2.0 | `{ kind: "custom", publisher, group, version }` for custom APIs |
| `rootUrl` | none | Full API root, for on-premises servers |
| `timeoutMs` | 60 000 | Per-request timeout |
| `maxPageSize` | server default | Page size sent as `Prefer: odata.maxpagesize` (max 20 000 online) |
| `retry` | 4 retries | `maxRetries`, `baseDelayMs`, `maxDelayMs`, `retryNonIdempotent`, `onRetry` |
| `headers` | none | Extra headers on every request; never put secrets here |
| `fetch` | global `fetch` | Custom fetch, for proxies and tests |

## Documentation

- [Authentication](docs/authentication.md)
- [Paging through large collections](docs/pagination.md)
- [Errors and retries](docs/errors-and-retries.md)
- [Writing OData queries safely](docs/odata-queries.md)
- [Examples](examples/README.md)

## Development

```sh
npm install
npm run check   # typecheck, tests and build
```

Tests run entirely offline against a scripted `fetch`; no Business Central tenant or credentials are needed. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Roadmap

- `$batch` requests
- Delta sync helpers based on `lastModifiedDateTime`
- Webhook subscription helpers
- Optional concurrency limiter for parallel workloads

Ideas and pull requests are welcome.

## Disclaimer

This is an independent open-source project. It is not affiliated with, endorsed by or supported by Microsoft. Microsoft, Dynamics 365 and Business Central are trademarks of the Microsoft group of companies.

## License

[MIT](LICENSE)
