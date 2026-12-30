// Shared setup for the examples. Reads settings from environment variables;
// run with: node --env-file=.env examples/<name>.mjs
import { BcClient, ClientCredentialsAuth } from "bc-api-toolkit";

export async function createClient() {
  const required = ["BC_TENANT_ID", "BC_CLIENT_ID", "BC_CLIENT_SECRET", "BC_ENVIRONMENT"];
  const missing = required.filter((name) => !process.env[name]);
  if (missing.length) {
    console.error(`Missing settings: ${missing.join(", ")}. Copy .env.example to .env and fill it in.`);
    process.exit(1);
  }

  const auth = new ClientCredentialsAuth({
    tenantId: process.env.BC_TENANT_ID,
    clientId: process.env.BC_CLIENT_ID,
    clientSecret: process.env.BC_CLIENT_SECRET,
  });

  const client = new BcClient({
    auth,
    tenantId: process.env.BC_TENANT_ID,
    environment: process.env.BC_ENVIRONMENT,
    retry: {
      onRetry: ({ attempt, delayMs, status, path }) =>
        console.warn(`Retry ${attempt} for ${path} in ${delayMs} ms (status ${status ?? "network"})`),
    },
  });

  let companyId = process.env.BC_COMPANY_ID;
  if (!companyId) {
    const [first] = await client.companies();
    if (!first) throw new Error("This environment has no companies.");
    companyId = first.id;
    console.log(`Using company "${first.displayName || first.name}"`);
  }
  return client.forCompany(companyId);
}
