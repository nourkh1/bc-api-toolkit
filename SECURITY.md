# Security policy

## Supported versions

Security fixes are released for the latest minor version.

## Reporting a vulnerability

Please **do not** open a public issue for security problems.

Report it privately through GitHub: open the repository's **Security** tab and select **Report a vulnerability**. Include what you found, how to reproduce it, and the impact you expect.

You can expect an acknowledgement within 5 working days and a plan for a fix after the report is confirmed. We will credit you in the release notes unless you prefer otherwise.

## Scope

Examples of issues we care about:

- Access tokens or client secrets leaking into logs, errors or requests to other hosts.
- OData query injection through the query helpers.
- Requests sent to a host other than the configured API root.

Problems in Business Central itself should be reported to Microsoft through the [Microsoft Security Response Center](https://msrc.microsoft.com/).
