# Examples

Each example talks to a real Business Central environment. Use a **sandbox** environment while you try them.

1. Set up an app registration as described in [docs/authentication.md](../docs/authentication.md).
2. Copy `.env.example` to `.env` in the repository root and fill it in. `.env` is ignored by git.
3. Build once so the examples can import the package: `npm install && npm run build`.
4. Run an example with Node 20.6 or later:

```sh
node --env-file=.env examples/list-companies.mjs
node --env-file=.env examples/list-customers.mjs
node --env-file=.env examples/safe-update.mjs 1896-S
node --env-file=.env examples/export-jsonl.mjs items items.jsonl
node --env-file=.env examples/custom-api.mjs contoso app1 v1.0 projects
```

| Example | Shows |
|---|---|
| `list-companies.mjs` | Authentication and the simplest call |
| `list-customers.mjs` | Safe filters, field selection and streaming across pages |
| `safe-update.mjs` | Optimistic concurrency with ETags and handling a conflict |
| `export-jsonl.mjs` | Exporting a large entity page by page |
| `custom-api.mjs` | Calling a custom API page from an extension |

`safe-update.mjs` changes data. Only run it against a sandbox.
