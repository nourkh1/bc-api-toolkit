# Paging through large collections

Business Central returns large collections in pages. Each page ends with an `@odata.nextLink`; you request that link to get the next page. The toolkit follows it for you.

## Pick the right method

| Method | Returns | Use when |
|---|---|---|
| `list(entity, query)` | One `Page` (`value`, `nextLink`, `count`) | You want one page, or you page manually |
| `nextPage(nextLink)` | The next `Page` | Manual paging, for example to resume later |
| `pages(entity, query)` | Async iterator of arrays | Processing in batches (bulk inserts, file writes) |
| `listAll(entity, query)` | Async iterator of records | Processing record by record |
| `collect(iterator)` | Array | Small collections you want in memory |

```ts
import { collect, filter } from "bc-api-toolkit";

// Record by record, across every page, with constant memory use:
for await (const item of client.listAll("items", { filter: filter`inventory gt ${0}` })) {
  await handle(item);
}

// In batches of up to 5 000:
for await (const batch of client.pages("generalLedgerEntries", undefined, { maxPageSize: 5000 })) {
  await warehouse.insertMany(batch);
}

// Only the first 100 records, without fetching further pages:
const first100 = await collect(client.listAll("customers", undefined, { maxItems: 100 }));
```

## Page size

The client sends `Prefer: odata.maxpagesize=<n>` when you set `maxPageSize` (on the client, or per call). Business Central online accepts up to 20 000; on-premises servers are limited by their `ODataServicesMaxPageSize` setting. Smaller pages are kinder to the server and less likely to time out; larger pages mean fewer requests against the rate limit. A few thousand is a good starting point for exports.

## Why not `$skip`?

`$top` and `$skip` work, but server-driven paging (`nextLink`) is more efficient for large tables and does not skip or repeat records when data changes between requests. Use `$top` to cap a result, and let `listAll` handle the rest.

## Safety

The client only follows a `nextLink` on the same host as the API root. A link pointing anywhere else is refused, so your access token is never sent to another server.
