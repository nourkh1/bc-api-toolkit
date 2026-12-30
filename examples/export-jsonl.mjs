// Export a whole entity to a JSON Lines file, page by page, with throttling handled.
// node --env-file=.env examples/export-jsonl.mjs <entitySet> <output file>
import { createWriteStream } from "node:fs";
import { once } from "node:events";
import { createClient } from "./_client.mjs";

const [entitySet = "items", output = `${entitySet}.jsonl`] = process.argv.slice(2);
const client = await createClient();
const file = createWriteStream(output);

let rows = 0;
for await (const page of client.pages(entitySet, undefined, { maxPageSize: 5000 })) {
  for (const row of page) {
    if (!file.write(`${JSON.stringify(row)}\n`)) await once(file, "drain");
  }
  rows += page.length;
  console.log(`${rows} rows written`);
}
file.end();
await once(file, "finish");
console.log(`Done: ${output}`);
