// Stream every customer with a balance, across all pages, without loading them all into memory.
// node --env-file=.env examples/list-customers.mjs
import { filter } from "bc-api-toolkit";
import { createClient } from "./_client.mjs";

const client = await createClient();

let count = 0;
for await (const customer of client.listAll(
  "customers",
  {
    filter: filter`balanceDue gt ${0}`,
    select: ["number", "displayName", "balanceDue", "currencyCode"],
    orderBy: "balanceDue desc",
  },
  { maxPageSize: 1000 },
)) {
  count++;
  console.log(`${customer.number}\t${customer.displayName}\t${customer.balanceDue} ${customer.currencyCode || ""}`);
}
console.log(`${count} customers with a balance`);
