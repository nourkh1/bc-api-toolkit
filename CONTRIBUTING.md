# Contributing

Thanks for helping improve bc-api-toolkit.

## Getting started

```sh
git clone https://github.com/nourkh1/bc-api-toolkit.git
cd bc-api-toolkit
npm install
npm run check
```

You need Node.js 20 or later. The tests run offline against a scripted `fetch`, so you don't need a Business Central tenant.

## Pull requests

1. Open an issue first for larger changes, so we can agree on the approach.
2. Keep the library free of runtime dependencies.
3. Add or update tests for every behaviour change, and update the docs and `CHANGELOG.md`.
4. Make sure `npm run check` passes.
5. Keep pull requests focused: one change per pull request.

## Never commit secrets or customer data

- Don't commit `.env` files, tenant IDs, client IDs, secrets, tokens, or real company, customer or vendor data, including in tests, examples, issues and screenshots.
- Use placeholder GUIDs such as `00000000-0000-0000-0000-000000000001` and the `example.test` domain in tests.
- If you accidentally push a secret, rotate it immediately in Microsoft Entra ID; removing it from git history is not enough.

## Reporting bugs

Use the bug report template. Include the toolkit version, Node.js version, what you expected and what happened, and the `status`, `code` and `requestId` from the error. Remove anything that identifies a tenant or a customer.

## Code of conduct

By taking part you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).
