// Call a custom API page published by an extension:
// /api/<publisher>/<group>/<version>/companies(<id>)/<entitySet>
// node --env-file=.env examples/custom-api.mjs <publisher> <group> <version> <entitySet>
import { collect } from "bc-api-toolkit";
import { createClient } from "./_client.mjs";

const [publisher, group, version, entitySet] = process.argv.slice(2);
if (!entitySet) {
  console.error("Usage: node --env-file=.env examples/custom-api.mjs <publisher> <group> <version> <entitySet>");
  process.exit(1);
}

const client = (await createClient()).withApi({ kind: "custom", publisher, group, version });
const rows = await collect(client.listAll(entitySet, { top: 50 }, { maxItems: 50 }));
console.table(rows.slice(0, 10));
console.log(`${rows.length} rows read from ${client.rootUrl}`);
