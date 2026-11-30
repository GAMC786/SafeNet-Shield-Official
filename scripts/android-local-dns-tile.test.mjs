import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const manifest = read("../android/app/src/main/AndroidManifest.xml");
const strings = read("../android/app/src/main/res/values/strings.xml");
const tile = read("../android/app/src/main/java/com/safenet/dns/SafeNetLocalDnsTileService.java");
const mainActivity = read("../android/app/src/main/java/com/safenet/dns/MainActivity.java");
const appLockManager = read("../android/app/src/main/java/com/safenet/dns/AppLockManager.java");
const appLockActivity = read("../android/app/src/main/java/com/safenet/dns/AppLockActivity.java");
const localVpnCard = read("../client/src/components/LocalDnsVpnCard.tsx");
const localVpnService = read("../android/app/src/main/java/com/safenet/dns/SafeNetLocalVpnService.kt");

test("Android registers a separate Quick Settings tile for local DNS and Firewall", () => {
  assert.match(manifest, /SafeNetLocalDnsTileService/);
  assert.match(manifest, /local_dns_tile_label/);
  assert.match(manifest, /BIND_QUICK_SETTINGS_TILE/);
  assert.match(manifest, /android\.service\.quicksettings\.action\.QS_TILE/);
  assert.match(strings, /<string name="local_dns_tile_label">SafeNet DNS Firewall<\/string>/);
  assert.match(tile, /SafeNetLocalVpnService\.isRunningNow/);
  assert.match(tile, /STATE_ACTIVE/);
  assert.match(tile, /STATE_INACTIVE/);
});

test("the tile delegates start and stop to the existing Dashboard protection flow", () => {
  assert.match(tile, /ACTION_TOGGLE/);
  assert.match(mainActivity, /captureLocalDnsTileToggle/);
  assert.match(mainActivity, /__safenetHandleLocalDnsTileToggle/);
  assert.match(localVpnCard, /__safenetHandleLocalDnsTileToggle = \(\) =>/);
  assert.match(localVpnCard, /firewallConfigQuery\.refetch\(\)/);
  assert.match(localVpnCard, /SafeNetVpn\.syncFirewallConfig/);
  assert.match(localVpnCard, /localVpn\.start\(\{/);
  assert.match(localVpnCard, /dispatchLinkedProtectionEvent\(LINKED_PROTECTION_EVENTS\.ensurePrivateDns\)/);
  assert.match(localVpnCard, /dispatchLinkedProtectionEvent\(LINKED_PROTECTION_EVENTS\.openPrivateDnsSettings\)/);
  assert.match(localVpnService, /requestTileRefresh\(this\)/);
});

test("the tile respects App Lock and Android 14 activity launch requirements", () => {
  assert.match(tile, /AppLockManager\.isEnabled/);
  assert.match(tile, /EXTRA_AFTER_UNLOCK_LOCAL_DNS_TILE/);
  assert.match(appLockManager, /EXTRA_AFTER_UNLOCK_LOCAL_DNS_TILE/);
  assert.match(appLockActivity, /EXTRA_AFTER_UNLOCK_LOCAL_DNS_TILE/);
  assert.match(tile, /Build\.VERSION\.SDK_INT >= Build\.VERSION_CODES\.UPSIDE_DOWN_CAKE/);
  assert.match(tile, /startActivityAndCollapse\(pendingIntent\)/);
  assert.match(tile, /PendingIntent\.FLAG_IMMUTABLE/);
});
