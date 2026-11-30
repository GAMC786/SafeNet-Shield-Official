import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const dnsSettings = readFileSync(
  new URL("../client/src/pages/DnsSettings.tsx", import.meta.url),
  "utf8",
);

test("Popular Resolvers omit standard AdGuard but retain family presets", () => {
  const presetList = dnsSettings.match(
    /const resolverPresets = \[([\s\S]*?)\] as const;/,
  )?.[1];

  assert.ok(presetList, "Popular Resolvers preset list should be defined");
  assert.doesNotMatch(presetList, /DNS_ADGUARD_RESOLVER_PRESETS/);
  assert.match(presetList, /DNS_FAMILY_RESOLVER_PRESETS/);
});
