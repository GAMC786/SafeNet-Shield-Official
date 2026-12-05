import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const androidSource = (relativePath: string) =>
  readFileSync(path.resolve(process.cwd(), relativePath), "utf8");

const managerSource = androidSource(
  "android/app/src/main/java/com/safenet/dns/TetherShareManager.java",
);
const pluginSource = androidSource(
  "android/app/src/main/java/com/safenet/dns/SafeNetVpnPlugin.java",
);
const serviceSource = androidSource(
  "android/app/src/main/java/com/safenet/dns/TetherShareService.java",
);

test("Internet Share reports pending startup before Android runs the service callback", () => {
  assert.match(
    managerSource,
    /prepareServiceStart\(String requestedMode\)[\s\S]*?starting = true;[\s\S]*?pendingServiceStartGeneration = generation;/,
  );
  assert.match(
    pluginSource,
    /prepareServiceStart\(mode\)[\s\S]*?EXTRA_START_GENERATION, startGeneration/,
  );
  assert.match(
    serviceSource,
    /getIntExtra\(TetherShareManager\.EXTRA_START_GENERATION, 0\)[\s\S]*?manager\.start\(mode, startGeneration\)/,
  );
});

test("an explicit stop clears stale warnings without erasing service failures on teardown", () => {
  assert.match(
    pluginSource,
    /stopTetherShare\(PluginCall call\)[\s\S]*?manager\.stop\(\);[\s\S]*?manager\.clearLastError\(\);/,
  );
  assert.match(
    managerSource,
    /clearLastError\(\)[\s\S]*?lastError = null;/,
  );
  assert.match(
    serviceSource,
    /onDestroy\(\)[\s\S]*?TetherShareManager\.get\(this\)\.stop\(\);/,
  );
});
