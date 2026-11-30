import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const manifest = readFileSync(
  new URL("../android/app/src/main/AndroidManifest.xml", import.meta.url),
  "utf8",
);
const controller = readFileSync(
  new URL("../android/app/src/main/java/com/safenet/dns/SafeNetPrivateDnsController.java", import.meta.url),
  "utf8",
);
const protectionStatus = readFileSync(
  new URL("../android/app/src/main/java/com/safenet/dns/SafeNetProtectionStatus.java", import.meta.url),
  "utf8",
);
const localDnsTile = readFileSync(
  new URL("../android/app/src/main/java/com/safenet/dns/SafeNetLocalDnsTileService.java", import.meta.url),
  "utf8",
);
const vpnPlugin = readFileSync(
  new URL("../android/app/src/main/java/com/safenet/dns/SafeNetVpnPlugin.java", import.meta.url),
  "utf8",
);
const appLockManager = readFileSync(
  new URL("../android/app/src/main/java/com/safenet/dns/AppLockManager.java", import.meta.url),
  "utf8",
);
const lockActivity = readFileSync(
  new URL("../android/app/src/main/java/com/safenet/dns/LockLockActivity.java", import.meta.url),
  "utf8",
);

test("Android exposes the DNS Firewall tile but not a separate Private DNS tile", () => {
  assert.match(manifest, /WRITE_SECURE_SETTINGS/);
  assert.doesNotMatch(manifest, /SafeNetPrivateDnsTileService/);
  assert.match(manifest, /SafeNetLocalDnsTileService/);
  assert.match(manifest, /BIND_QUICK_SETTINGS_TILE/);
  assert.match(manifest, /android\.service\.quicksettings\.action\.QS_TILE/);
  assert.doesNotMatch(manifest, /private_dns_tile_label/);
  assert.match(localDnsTile, /local_dns_tile_label/);
});

test("the linked Private DNS control still verifies status and supports Android Settings", () => {
  assert.match(protectionStatus, /static boolean isPrivateDnsActive/);
  assert.match(appLockManager, /EXTRA_AFTER_UNLOCK_PRIVATE_DNS/);
  assert.match(lockActivity, /EXTRA_AFTER_UNLOCK_PRIVATE_DNS/);
  assert.match(lockActivity, /android\.settings\.PRIVATE_DNS_SETTINGS/);
  assert.match(vpnPlugin, /SafeNetPrivateDnsController\.rememberExpectedHostname/);
});

test("one-tap control is guarded by explicit privileged access and verification", () => {
  assert.match(controller, /WRITE_SECURE_SETTINGS/);
  assert.match(controller, /PERMISSION_REQUIRED/);
  assert.match(controller, /PRIVATE_DNS_MODE/);
  assert.match(controller, /PRIVATE_DNS_SPECIFIER/);
  assert.match(controller, /VERIFICATION_FAILED/);
  assert.match(controller, /rememberExpectedHostname/);
  assert.match(controller, /applyExpectedHostname/);
  assert.match(lockActivity, /SafeNetPrivateDnsController\.applyExpectedHostname/);
});