import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const manifest = read("../android/app/src/main/AndroidManifest.xml");
const mainActivity = read("../android/app/src/main/java/com/safenet/dns/MainActivity.java");
const dashboard = read("../client/src/pages/Dashboard.tsx");
const card = read("../client/src/components/PrivateDnsCard.tsx");
const privateDnsEula = read("../client/src/components/PrivateDnsEulaDialog.tsx");
const dnsSettings = read("../client/src/pages/DnsSettings.tsx");
const service = read("../android/app/src/main/java/com/safenet/dns/SafeNetLocalVpnService.kt");
const localVpnCard = read("../client/src/components/LocalDnsVpnCard.tsx");
const dnsFirewall = read("../android/app/src/main/java/com/safenet/dns/DnsFirewall.java");
const plugin = read("../android/app/src/main/java/com/safenet/dns/SafeNetLocalVpnPlugin.java");
const tunnelController = read("../android/app/src/main/java/com/safenet/dns/SafeNetWireGuardController.java");
const profileStore = read("../android/app/src/main/java/com/safenet/dns/WireGuardProfileStore.java");
const goBackend = read("../third_party/wireguard-android/tunnel/src/main/java/com/wireguard/android/backend/GoBackend.java");
const goResolver = read("../android/windscribe-sdns/resolver.go");
const firewallPage = read("../client/src/pages/Firewall.tsx");
const dnscryptBridge = read("../android/local-vpn-bridge/dnscrypt.go");
const privateDnsHook = read("../client/src/hooks/use-private-dns.ts");
const dnsResolvers = read("../shared/dns-resolvers.ts");
const vpnUiInstrumentation = read("../android/app/src/androidTest/java/com/safenet/dns/SafeNetVpnUiInstrumentationTest.java");
const androidSmokeTest = read("../scripts/android-smoke-test.sh");

test("SafeNet declares its local DNS and Firewall service as the VPN service", () => {
  assert.match(manifest, /android:name="\.SafeNetLocalVpnService"/);
  assert.match(manifest, /android:permission="android\.permission\.BIND_VPN_SERVICE"/);
  assert.match(manifest, /android\.net\.VpnService/);
  assert.doesNotMatch(manifest, /com\.wireguard\.android\.backend\.GoBackend\$VpnService/);
  assert.doesNotMatch(manifest, /SafeNetWindscribe|SafeNetDnsVpnService/);
  assert.doesNotMatch(mainActivity, /SafeNetWindscribe/);
});

test("Dashboard uses built-in SafeNet Private DNS with a Radix switch", () => {
  assert.match(dashboard, /<PrivateDnsCard\b/);
  assert.match(dashboard, /localVpnConnected=\{localVpn\.connected\}/);
  assert.match(dashboard, /onStopLocalVpn=\{localVpn\.stop\}/);
  assert.match(card, /SafeNet Private DNS \(VPN Compatibility Mode\)/);
  assert.match(card, /The switches are linked/);
  assert.match(card, /Android DNS-over-TLS may bypass SafeNet domain filtering/);
  assert.match(card, /<Switch/);
  assert.match(card, /checked=\{privateDnsActive\}/);
  assert.match(card, /onCheckedChange=\{handleToggle\}/);
  assert.match(card, /Selected DNS server:/);
  assert.match(card, /switch-private-dns-protection/);
});

test("SafeNet Private DNS requires EULA acceptance before configuration", () => {
  assert.match(card, /acceptedEulaVersion !== SAFE_NET_PRIVATE_DNS_EULA_VERSION/);
  assert.match(card, /setEulaOpen\(true\)/);
  assert.match(card, /setAcceptedEulaVersion\(SAFE_NET_PRIVATE_DNS_EULA_VERSION\)/);
  assert.match(card, /onAccept=\{acceptEula\}/);
  assert.match(privateDnsEula, /data-testid="button-private-dns-eula-accept"/);
  assert.match(privateDnsEula, /SafeNet Private DNS \(VPN Compatibility Mode\) EULA/);
  assert.match(privateDnsEula, /authorize SafeNet to use the Android Private DNS settings/);
});

test("DNS resolver management no longer depends on the optional Private DNS wrapper", () => {
  assert.doesNotMatch(dnsSettings, /SafeNet Private DNS|Open Private DNS|switch-safe-net-private-dns/);
  assert.match(card, /Open Android Private DNS settings/);
});

test("local VPN routes phone traffic through SafeNet DNS and Firewall without a peer", () => {
  assert.match(service, /\.addRoute\("0\.0\.0\.0", 0\)/);
  assert.match(service, /\.addRoute\("::", 0\)/);
  assert.match(service, /Bridge\.newTunnel/);
  assert.match(service, /evaluateNetworkAccessRule\(srcIp, dstIp, "tcp"/);
  assert.match(service, /evaluateNetworkAccessRule\(srcIp, dstIp, "udp"/);
  assert.match(goResolver, /StampProtoTypePlain/);
  assert.match(goResolver, /StampProtoTypeTLS/);
  assert.match(goResolver, /StampProtoTypeDoH/);
  assert.ok(privateDnsHook.includes("tls|dot"));
  assert.match(plugin, /VpnService\.prepare/);
  assert.match(plugin, /SafeNetLocalVpnService\.ACTION_START/);
  assert.match(goResolver, /upstream\.AddressToUpstream/);
  assert.match(dnsResolvers, /primaryAddress: "dns\.adguard-dns\.com"/);
  assert.match(service, /"dot" -> dotQuery/);
});

test("Dashboard VPN syncs the current firewall policy before starting device-wide routes", () => {
  const policyRefresh = localVpnCard.indexOf("firewallConfigQuery.refetch()");
  const policySync = localVpnCard.indexOf("SafeNetVpn.syncFirewallConfig");
  const vpnStart = localVpnCard.indexOf("localVpn.start({");

  assert.ok(policyRefresh >= 0);
  assert.ok(policySync > policyRefresh);
  assert.ok(vpnStart > policySync);
  assert.match(localVpnCard, /Could not load the latest firewall rules/);
});

test("Android consent cancellation stays off and is retried in release smoke", () => {
  assert.match(
    plugin,
    /Android VPN permission was canceled\. SafeNet protection remains off; try again to enable it\./
  );
  assert.match(
    vpnUiInstrumentation,
    /localVpnConsentBackCancellationLeavesToggleOffAndRetryable/
  );
  assert.match(vpnUiInstrumentation, /VpnService\.prepare\(context\)/);
  assert.match(vpnUiInstrumentation, /pressBackFromVpnPermissionDialog\(\)/);
  assert.match(vpnUiInstrumentation, /grantVpnPermissionDialog\(\)/);
  assert.match(
    androidSmokeTest,
    /SafeNetUiInstrumentationTest#localVpnConsentBackCancellationLeavesToggleOffAndRetryable/
  );
});

test("Android process death restarts the sticky VPN service in device smoke", () => {
  const recoveryStart = vpnUiInstrumentation.indexOf(
    "public void localVpnRetriesFromUiAfterSavedResolverRecoveryFailure()"
  );
  const reclaimStart = vpnUiInstrumentation.indexOf(
    "String originalPid = appProcessId();",
    recoveryStart
  );
  const reopenStart = vpnUiInstrumentation.indexOf("relaunchActivity();", reclaimStart);
  const reclaimFlow = vpnUiInstrumentation.slice(reclaimStart, reopenStart);

  assert.ok(recoveryStart >= 0);
  assert.ok(reclaimStart > recoveryStart);
  assert.ok(reopenStart > reclaimStart);
  assert.match(reclaimFlow, /device\.pressHome\(\)/);
  assert.match(reclaimFlow, /am kill /);
  assert.match(reclaimFlow, /waitForStickyVpnServiceProcess\(originalPid\)/);
  assert.match(reclaimFlow, /device\.getCurrentPackageName\(\)/);
  assert.doesNotMatch(reclaimFlow, /am force-stop|startForegroundService/);
  assert.match(vpnUiInstrumentation, /private String waitForStickyVpnServiceProcess/);
  assert.match(
    androidSmokeTest,
    /SafeNetUiInstrumentationTest#localVpnRetriesFromUiAfterSavedResolverRecoveryFailure/
  );
  assert.match(
    vpnUiInstrumentation,
    /public void localVpnRetriesFromUiAfterSavedResolverRecoveryFailure\(\)/
  );
  assert.match(
    vpnUiInstrumentation,
    /prior resolver error must remain visible before native retry/
  );
  assert.match(
    vpnUiInstrumentation,
    /old recovery error must clear only after native protection starts/
  );
});

test("Firewall directs phone DNS activation to the Dashboard and retains supported rule limits", () => {
  const newRuleButton = firewallPage.indexOf("> New Rule");
  assert.ok(newRuleButton >= 0);
  assert.doesNotMatch(firewallPage, /button-use-firewall-rules-on-phone|Use on Phone/);
  assert.match(firewallPage, /Enable SafeNet DNS and Firewall on the Dashboard/);
  assert.match(localVpnCard, /SafeNetVpn\.syncFirewallConfig/);
  assert.match(localVpnCard, /localVpn\.start\(/);
  assert.match(service, /evaluateNetworkAccessRule\(srcIp, dstIp, "tcp"/);
  assert.match(service, /evaluateNetworkAccessRule\(srcIp, dstIp, "udp"/);
  assert.match(dnsFirewall, /service\.equals\("http"\).*port == 80/s);
  assert.match(dnsFirewall, /service\.equals\("https"\).*port == 443/s);
  assert.match(firewallPage, /SafeNet does not inspect encrypted content/);
});
