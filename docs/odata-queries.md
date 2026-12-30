# Writing OData queries safely

## The `filter` tag

Never build a `$filter` by pasting values into a string: a name such as `O'Brien` breaks the request, and user input can change its meaning. Use the `filter` tagged template, which quotes and escapes every value:

```ts
import { filter } from "bc-api-toolkit";

const name = "O'Brien Ltd";
filter`displayName eq ${name} and balanceDue gt ${1000}`;
// displayName eq 'O''Brien Ltd' and balanceDue gt 1000
```

| Value | Written as |
|---|---|
| string | `'text'`, with `'` doubled |
| GUID string | bare, lower case |
| number | as-is (must be finite) |
| boolean | `true` / `false` |
| `Date` | UTC timestamp, `2026-01-31T09:30:00Z` |
| `null` | `null` |
| `raw("…")` | inserted unchanged: only for text you control |

For a date without a time, use `literal.date(...)` inside `raw`, for example ``filter`postingDate ge ${raw(literal.date(start))}` ``.

## Query options

```ts
await client.list("salesOrders", {
  filter: filter`status eq ${"Open"}`,
  select: ["id", "number", "customerName", "totalAmountIncludingTax"],
  expand: "salesOrderLines",
  orderBy: "orderDate desc",
  top: 50,
  count: true,
});
```

## Keys

`get`, `update`, `delete` and `action` take the record key. GUIDs and numbers are used as they are; any other string is quoted and escaped, which suits custom APIs keyed on a code.

## Custom APIs

Extensions can publish their own API pages at `/api/<publisher>/<group>/<version>`. Switch to them with `withApi`:

```ts
const projects = client.withApi({ kind: "custom", publisher: "contoso", group: "projects", version: "v1.0" });
for await (const p of projects.listAll("projectTasks")) console.log(p);
```

## Anything else

`client.request(method, path, options)` sends any request relative to the API root, with the same authentication, retries and error handling. Use it for endpoints the helpers don't cover yet.
