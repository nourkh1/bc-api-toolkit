// List the companies in an environment.
// node --env-file=.env examples/list-companies.mjs
import { BcClient, ClientCredentialsAuth } from "bc-api-toolkit";

const client = new BcClient({
  auth: new ClientCredentialsAuth({
    tenantId: process.env.BC_TENANT_ID,
    clientId: process.env.BC_CLIENT_ID,
    clientSecret: process.env.BC_CLIENT_SECRET,
  }),
  tenantId: process.env.BC_TENANT_ID,
  environment: process.env.BC_ENVIRONMENT,
});

for (const company of await client.companies()) {
  console.log(`${company.id}  ${company.displayName || company.name}`);
}
