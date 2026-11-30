import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const schema = readFileSync(new URL("../shared/schema.ts", import.meta.url), "utf8");
const config = readFileSync(new URL("../drizzle.config.ts", import.meta.url), "utf8");
const configuredTables = config.match(/tablesFilter:\s*\[([\s\S]*?)\]/)?.[1] ?? "";
const tableNames = [...schema.matchAll(/pgTable\("([^"]+)"/g)].map((match) => match[1]);

test("Drizzle push filter includes every table declared by the app schema", () => {
  for (const tableName of tableNames) {
    assert.match(configuredTables, new RegExp(`"${tableName}"`), `${tableName} is missing from drizzle.config.ts`);
  }
});
