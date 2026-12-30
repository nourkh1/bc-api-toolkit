// Read an item, then update it using its ETag, so a change made by someone
// else in the meantime is not silently overwritten.
// node --env-file=.env examples/safe-update.mjs <item number>
import { BcApiError, etagOf, filter } from "bc-api-toolkit";
import { createClient } from "./_client.mjs";

const number = process.argv[2];
if (!number) {
  console.error("Usage: node --env-file=.env examples/safe-update.mjs <item number>");
  process.exit(1);
}

const client = await createClient();
const { value } = await client.list("items", { filter: filter`number eq ${number}`, top: 1 });
const item = value[0];
if (!item) {
  console.error(`No item ${number}`);
  process.exit(1);
}

try {
  const updated = await client.update(
    "items",
    item.id,
    { displayName: `${item.displayName} (checked)` },
    { etag: etagOf(item) },
  );
  console.log(`Updated: ${updated.displayName}`);
} catch (error) {
  if (error instanceof BcApiError && error.isConflict) {
    console.error("Someone changed this item after we read it. Read it again and retry.");
  } else {
    throw error;
  }
}
