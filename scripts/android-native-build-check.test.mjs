import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import test from "node:test";

const nativeBuildScript = await readFile(
  new URL("./check-android-native-build.sh", import.meta.url),
  "utf8",
);
const sdkSetupScript = await readFile(
  new URL("./setup-android-sdk.sh", import.meta.url),
  "utf8",
);
const localVpnBuildScript = await readFile(
  new URL("./build-local-vpn-aar.sh", import.meta.url),
  "utf8",
);
const mainWorkflow = await readFile(
  new URL("../.github/workflows/build.yml", import.meta.url),
  "utf8",
);
const apkOnlyWorkflow = await readFile(
  new URL("../.github/workflows/build-apk-only.yml", import.meta.url),
  "utf8",
);
const androidAppGradle = await readFile(
  new URL("../android/app/build.gradle", import.meta.url),
  "utf8",
);
const pluginSource = await readFile(
  new URL("../android/app/src/main/java/com/safenet/dns/SafeNetVpnPlugin.java", import.meta.url),
  "utf8",
);
const manifestSource = await readFile(
  new URL("../android/app/src/main/AndroidManifest.xml", import.meta.url),
  "utf8",
);
const appLockManagerSource = await readFile(
  new URL(
    "../android/app/src/main/java/com/safenet/dns/AppLockManager.java",
    import.meta.url,
  ),
  "utf8",
);
const androidVariablesSource = await readFile(
  new URL("../android/variables.gradle", import.meta.url),
  "utf8",
);
const dashboardSource = await readFile(
  new URL("../client/src/pages/Dashboard.tsx", import.meta.url),
  "utf8",
);
const privateDnsCardSource = await readFile(
  new URL("../client/src/components/PrivateDnsCard.tsx", import.meta.url),
  "utf8",
);
const localVpnServiceSource = await readFile(
  new URL("../android/app/src/main/java/com/safenet/dns/SafeNetLocalVpnService.kt", import.meta.url),
  "utf8",
);
const localVpnPluginSource = await readFile(
  new URL("../android/app/src/main/java/com/safenet/dns/SafeNetLocalVpnPlugin.java", import.meta.url),
  "utf8",
);
const wireGuardControllerSource = await readFile(
  new URL("../android/app/src/main/java/com/safenet/dns/SafeNetWireGuardController.java", import.meta.url),
  "utf8",
);
const wireGuardProfileInstrumentationSource = await readFile(
  new URL("../android/app/src/androidTest/java/com/safenet/dns/SafeNetWireGuardProfileInstrumentationTest.java", import.meta.url),
  "utf8",
);
const releaseSmokeSource = await readFile(
  new URL("./android-smoke-test.sh", import.meta.url),
  "utf8",
);
const installFailureParserPath = new URL(
  "./android-install-failure-parser.sh",
  import.meta.url,
);
const installFailureParser = await readFile(installFailureParserPath, "utf8");
const resolverDdnsInstrumentationSource = await readFile(
  new URL(
    "../android/app/src/androidTest/java/com/safenet/dns/SafeNetDnsDdnsInstrumentationTest.java",
    import.meta.url,
  ),
  "utf8",
);

test("Android native check is executable and supports bounded debug and release instrumentation builds", async () => {
  const scriptStats = await stat(
    new URL("./check-android-native-build.sh", import.meta.url),
  );
  assert.ok((scriptStats.mode & 0o111) !== 0);
  assert.match(nativeBuildScript, /ANDROID_SDK_ROOT/);
  assert.match(nativeBuildScript, /local\.properties/);
  assert.match(nativeBuildScript, /assembleDebug --rerun-tasks/);
  assert.match(nativeBuildScript, /:app:assembleReleaseAndroidTest/);
  assert.match(nativeBuildScript, /--release-instrumentation/);
  assert.match(nativeBuildScript, /max_diagnostics_bytes=16000/);
});

test("Local VPN binds its own gVisor and DNSCrypt AAR", () => {
  assert.match(localVpnBuildScript, /third_party\/netvalve\/netstack/);
  assert.match(localVpnBuildScript, /android\/local-vpn-bridge\/dnscrypt\.go/);
  assert.match(localVpnBuildScript, /go get -tool .*gomobile/);
  assert.match(localVpnBuildScript, /gomobile bind/);
  assert.match(localVpnBuildScript, /no_apple_tools_dir/);
  assert.match(localVpnBuildScript, /safenet-localvpn\.aar/);
  assert.doesNotMatch(localVpnBuildScript, /tailscale|libtailscale/i);
});

test("release-capable workflows compile native sources before packaging", () => {
  for (const [name, workflow] of [
    ["main Android workflow", mainWorkflow],
    ["APK-only workflow", apkOnlyWorkflow],
  ]) {
    const setupIndex = workflow.indexOf(
      "Install and verify Android toolchain from Gradle pins",
    );
    const compileIndex = workflow.indexOf(
      "Compile Android native sources before APK packaging",
    );
    const packageIndex = workflow.indexOf(
      "Build signed release APK",
      compileIndex,
    );
    assert.notEqual(setupIndex, -1, `${name} is missing pinned SDK setup`);
    assert.notEqual(compileIndex, -1, `${name} is missing native compile gate`);
    assert.notEqual(packageIndex, -1, `${name} is missing release packaging`);
    assert.ok(setupIndex < compileIndex && compileIndex < packageIndex);
  }
  const releaseCompileIndex = mainWorkflow.indexOf(
    "Compile release instrumentation target before signing",
  );
  const releasePackageIndex = mainWorkflow.indexOf(
    "Build release instrumentation APK",
    releaseCompileIndex,
  );
  assert.notEqual(releaseCompileIndex, -1, "main Android workflow is missing release instrumentation preflight");
  assert.notEqual(releasePackageIndex, -1, "main Android workflow is missing signed instrumentation packaging");
  assert.ok(releaseCompileIndex < releasePackageIndex);
});

test("Android release workflows prepare the private WireGuard Go runtime", () => {
  for (const [name, workflow] of [
    ["main Android workflow", mainWorkflow],
    ["APK-only workflow", apkOnlyWorkflow],
  ]) {
    assert.match(workflow, /go-version-file:\s*third_party\/netvalve\/netstack\/go\.mod/);
    assert.match(workflow, /go-version:\s*'1\.26\.5'/);
    assert.match(workflow, /prepare-wireguard-sdns\.sh/);
    assert.match(workflow, /WIREGUARD_GO_ROOT=/);
    assert.ok(name);
  }
  assert.match(androidAppGradle, /prepareWireGuardEngine/);
  assert.match(androidAppGradle, /wireguard-go-16k\.patch/);
});

test("hosted Android SDK setup publishes bounded infrastructure evidence", () => {
  assert.match(sdkSetupScript, /ANDROID_SDK_SETUP_OUTPUT_DIR/);
  assert.match(sdkSetupScript, /ANDROID_SDK_SETUP_FAILURE/);
  assert.match(mainWorkflow, /tail -c 16000 "\$RUNNER_TEMP\/android-sdk-setup\.log"/);
  assert.match(mainWorkflow, /name: Upload Android SDK setup evidence/);
});

test("the native plugin keeps Private DNS and shared features", () => {
  for (const method of [
    "getProtectionStatus",
    "getPrivateDnsStatus",
    "setPrivateDnsHostname",
    "openPrivateDnsSettings",
    "syncFirewallConfig",
    "getApkScanStatus",
    "getAiShieldStatus",
    "getCallScreeningStatus",
    "getTetherStatus",
  ]) {
    assert.match(pluginSource, new RegExp(`void ${method}\\(`));
  }
  assert.doesNotMatch(pluginSource, /SafeNetDnsVpnService/);
  assert.match(localVpnPluginSource, /SafeNetWireGuardController\.start/);
  assert.match(localVpnPluginSource, /saveProfile/);
  assert.match(wireGuardControllerSource, /requireFullTunnelRoutes/);
});

test("the Android manifest declares only the WireGuard VPN service", () => {
  assert.match(
    manifestSource,
    /android:name="com\.wireguard\.android\.backend\.GoBackend\$VpnService"/,
  );
  assert.match(manifestSource, /android\.permission\.BIND_VPN_SERVICE/);
  assert.match(manifestSource, /android\.permission\.FOREGROUND_SERVICE_SYSTEM_EXEMPTED/);
  assert.doesNotMatch(manifestSource, /android:name="\.SafeNetLocalVpnService"/);
  assert.doesNotMatch(manifestSource, /SafeNetDnsVpnService/);
  assert.match(androidVariablesSource, /minSdkVersion\s*=\s*26/);
  assert.doesNotMatch(manifestSource, /SafeNetVpnTileService/);
});

test("WireGuard instrumentation proves safe profile storage and fail-closed validation", () => {
  assert.match(wireGuardProfileInstrumentationSource, /missingPeerFailsClosedWithoutStartingVpn/);
  assert.match(wireGuardProfileInstrumentationSource, /profileIsEncryptedAndFullRoutesAreRequired/);
  assert.match(wireGuardProfileInstrumentationSource, /invalidProfileErrorsDoNotEchoPrivateInput/);
});

test("App Lock treats removed packages as no longer suspended", () => {
  assert.match(
    appLockManagerSource,
    /private static boolean isPackageSuspendedSafely\([\s\S]*?catch \(PackageManager\.NameNotFoundException ignored\) \{\s*return false;/,
  );
  assert.equal(
    [...appLockManagerSource.matchAll(/manager\.isPackageSuspended\(/g)].length,
    1,
    "the exception-handling helper should own direct DevicePolicyManager checks",
  );
});

test("the dashboard exposes SafeNet Private DNS while retaining native VPN build coverage", () => {
  assert.match(dashboardSource, /<PrivateDnsCard\s*\/>/);
  assert.match(privateDnsCardSource, /SafeNet Private DNS/);
  assert.match(privateDnsCardSource, /Android&apos;s built-in encrypted DNS setting/);
  assert.match(privateDnsCardSource, /<Switch/);
  assert.match(privateDnsCardSource, /checked=\{privateDns\.status\?\.running === true\}/);
  assert.match(privateDnsCardSource, /onCheckedChange=\{handleToggle\}/);
  assert.match(privateDnsCardSource, /useDnsServers/);
  assert.match(privateDnsCardSource, /Selected DNS server:/);
  assert.match(privateDnsCardSource, /Android protects this system setting/);
  assert.match(wireGuardControllerSource, /Tunnel\.State\.UP/);
  assert.match(wireGuardControllerSource, /resolverEnvelope/);
  assert.match(wireGuardControllerSource, /requireFullTunnelRoutes/);
  assert.match(localVpnPluginSource, /@CapacitorPlugin\(name = "SafeNetLocalVpn"\)/);
  assert.match(localVpnPluginSource, /WIREGUARD_ENGINE_UNAVAILABLE/);
  assert.doesNotMatch(dashboardSource, /WindscribeVpnCard/);
});

test("the signed smoke lane proves DNS, DDNS, Internet Share, and Private DNS package state", () => {
  assert.match(
    releaseSmokeSource,
    /SafeNetDnsDdnsInstrumentationTest/,
    "the signed smoke lane must run the resolver/DDNS/package instrumentation",
  );
  assert.match(resolverDdnsInstrumentationSource, /dnsResolverCreateEditAndActivateFlow/);
  assert.match(resolverDdnsInstrumentationSource, /ddnsManagementFlow/);
  assert.match(resolverDdnsInstrumentationSource, /signedPackageIncludesWireGuardAndPrivateDnsSurface/);
  assert.match(
    resolverDdnsInstrumentationSource,
    /physicalDnsFilteringBlocksSelectedDomainAndAllowsAnother/,
  );
  assert.match(resolverDdnsInstrumentationSource, /PRIVATE_DNS_DEVICE result=PASS/);
  assert.match(releaseSmokeSource, /DNS_RESOLVER_UI result=PASS create=PASS edit=PASS activate=PASS/);
  assert.match(releaseSmokeSource, /DDNS_UI result=PASS create=PASS edit=PASS toggle=PASS delete=PASS/);
  assert.match(releaseSmokeSource, /PRIVATE_DNS_PACKAGE_SURFACE result=PASS vpn_service=WIREGUARD permission=PRESENT other=ABSENT/);
  assert.match(releaseSmokeSource, /INTERNET_SHARE_START result=PASS/);
  assert.match(releaseSmokeSource, /INTERNET_SHARE_STOP result=PASS/);
  assert.match(releaseSmokeSource, /--dns-filtering-validation/);
  assert.match(releaseSmokeSource, /dns_filtering_status/);
  assert.match(releaseSmokeSource, /dns_filtering=%s/);
  assert.match(mainWorkflow, /DNS filtering device proof/);
});

test("signed APK install failures preserve sanitized package-manager evidence", () => {
  const fixture =
    "adb: failed to install /home/runner/work/safe-net/android/app-release.apk: " +
    "Failure [INSTALL_FAILED_INSUFFICIENT_STORAGE: token=do-not-publish]";
  const result = spawnSync(
    "bash",
    [
      "-c",
      [
        "source \"$1\"",
        "printf 'category=%s\\n' \"$(classify_android_install_failure \"$2\" 1)\"",
        "printf 'outcome=%s\\n' \"$(sanitize_android_install_outcome \"$2\")\"",
      ].join("\n"),
      "android-install-failure-test",
      installFailureParserPath.pathname,
      fixture,
    ],
    { encoding: "utf8" },
  );

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^category=INSTALL_FAILED_INSUFFICIENT_STORAGE$/m);
  assert.match(result.stdout, /Failure \[INSTALL_FAILED_INSUFFICIENT_STORAGE:/);
  assert.doesNotMatch(result.stdout, /\/home\/runner\/work/);
  assert.doesNotMatch(result.stdout, /do-not-publish/);
  assert.doesNotMatch(result.stdout, /logcat/);
  assert.match(releaseSmokeSource, /failure_category=ANDROID_INSTALL_FAILURE/);
  assert.match(releaseSmokeSource, /instrumentation_apk_attempted=/);
  assert.match(releaseSmokeSource, /install-device-diagnostics\.txt/);
  assert.match(mainWorkflow, /ANDROID_INSTALL_FAILURE/);
  assert.match(installFailureParser, /4096/);
  assert.match(mainWorkflow, /install_failure_category=/);
  assert.match(mainWorkflow, /install-device-diagnostics\.txt/);
  assert.match(mainWorkflow, /Android install diagnostics:/);
});

test("release summaries expose native compile outcomes", () => {
  assert.match(mainWorkflow, /android_native_compile_outcome:/);
  assert.match(mainWorkflow, /android_native_instrumentation_compile_outcome:/);
  assert.match(mainWorkflow, /Native Android compile:/);
  assert.match(mainWorkflow, /Native release instrumentation compile:/);
  assert.match(apkOnlyWorkflow, /NATIVE_COMPILE_OUTCOME:/);
  assert.match(apkOnlyWorkflow, /Native Android compile:/);
});

test("APK-only dispatch keeps the release unpublished unless explicitly enabled", () => {
  assert.match(apkOnlyWorkflow, /permissions:\n  contents: write/);
  assert.match(
    apkOnlyWorkflow,
    /workflow_dispatch:\n\s+inputs:\n\s+publish_release:\n\s+description: Publish a formal GitHub Release after the device check\n\s+required: false\n\s+type: boolean\n\s+default: false/,
  );
  assert.match(
    apkOnlyWorkflow,
    /Upload APK only[\s\S]*name: SafeNet-Android-APK-v\$\{\{ steps\.app_version\.outputs\.version \}\}[\s\S]*Create or update formal GitHub Release/,
  );
  assert.match(
    apkOnlyWorkflow,
    /Create or update formal GitHub Release[\s\S]*if: github\.event_name == 'push' \|\| \(github\.event_name == 'workflow_dispatch' && inputs\.publish_release\)[\s\S]*uses: softprops\/action-gh-release@v2/,
  );
  assert.match(
    apkOnlyWorkflow,
    /tag_name: \$\{\{ steps\.app_version\.outputs\.release_tag \}\}/,
  );
  assert.match(
    apkOnlyWorkflow,
    /SafeNet-Android-APK-\$\{RELEASE_TAG\}\.apk/,
  );
  assert.match(
    apkOnlyWorkflow,
    /Verify formal GitHub Release assets[\s\S]*gh api "repos\/\$GITHUB_REPOSITORY\/releases\/tags\/\$RELEASE_TAG"/,
  );
  assert.match(
    apkOnlyWorkflow,
    /sha256sum --check "\$CHECKSUM_ASSET"/,
  );
  assert.match(
    apkOnlyWorkflow,
    /versionCode='\$ANDROID_VERSION_CODE' versionName='\$ANDROID_VERSION_NAME'/,
  );
  assert.match(
    apkOnlyWorkflow,
    /Formal GitHub Release:\*\*.*\$release_publish_outcome/,
  );
});
