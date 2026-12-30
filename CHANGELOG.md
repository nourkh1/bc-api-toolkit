# Changelog

All notable changes are listed here. This project follows [Semantic Versioning](https://semver.org/).

## [0.1.0] - 2026-12-30

### Added

- `BcClient` for the Business Central API v2.0, custom API pages and on-premises roots.
- `ClientCredentialsAuth` (OAuth 2.0 client credentials) with caching, early refresh and shared in-flight requests; `StaticTokenAuth` for tokens from other sources.
- Paging helpers: `list`, `nextPage`, `pages`, `listAll` and `collect`.
- Retries with exponential backoff, full jitter and `Retry-After`; safe defaults for non-idempotent requests; one token refresh after a 401.
- Typed errors: `BcApiError`, `BcAuthError`, `BcTimeoutError`, `BcNetworkError`.
- OData helpers: `filter` tagged template, `literal`, `raw`, `buildQuery`, `formatKey`.
- ETag-protected `update` and `delete`, and bound `action` calls.
- Documentation, examples and an offline test suite.
