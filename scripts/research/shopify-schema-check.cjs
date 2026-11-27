// Offline validation against the publisher's versioned introspection payload.
// Usage: node --import tsx scripts/research/shopify-schema-check.cjs <schema.json> <absolute path to graphql>
const { readFileSync } = require("node:fs");
const { createHash } = require("node:crypto");
const { resolve } = require("node:path");

const [schemaPath, graphqlPath] = process.argv.slice(2);
if (!schemaPath || !graphqlPath) throw new Error("Supply an introspection JSON file and an absolute path to the graphql package");
const { buildClientSchema, NoDeprecatedCustomRule, parse, validate } = require(resolve(graphqlPath));
const { SHOPIFY_QUERIES, SHOPIFY_VERSION } = require("../../lib/research/adapters/shopify");
const bytes = readFileSync(schemaPath);
const response = JSON.parse(bytes);
if (response.errors?.length || !response.data?.__schema) throw new Error("Expected a successful Shopify introspection response");
const schema = buildClientSchema(response.data);
for (const [name, query] of Object.entries(SHOPIFY_QUERIES)) {
  const document = parse(query);
  const errors = [...validate(schema, document), ...validate(schema, document, [NoDeprecatedCustomRule])];
  if (errors.length) {
    process.exitCode = 1;
    console.error(name, errors.map((error) => error.message));
  }
}
console.log(SHOPIFY_VERSION, Object.keys(SHOPIFY_QUERIES).length, "persisted documents", createHash("sha256").update(bytes).digest("hex"));
