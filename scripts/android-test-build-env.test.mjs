import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const buildScript = await readFile(
  new URL("./build-android.sh", import.meta.url),
  "utf8",
);
const gradle = await readFile(
  new URL("../android/app/build.gradle", import.meta.url),
  "utf8",
);
const apkOnlyWorkflow = await readFile(
  new URL("../.github/workflows/build-apk-only.yml", import.meta.url),
  "utf8",
);
const nativeBuildCheck = await readFile(
  new URL("./check-android-native-build.sh", import.meta.url),
  "utf8",
);
const mainWorkflow = await readFile(
  new URL("../.github/workflows/build.yml", import.meta.url),
  "utf8",
);

test("test Android builds explicitly select the development Auth0 environment", () => {
  assert.match(buildScript, /MOBILE_TEST_BUILD/);
  assert.match(buildScript, /"authEnvironment": "\$auth_environment"/);
  assert.match(gradle, /testInstall && authEnvironment != "development"/);
  assert.match(nativeBuildCheck, /assembleReleaseAndroidTest[\s\S]*?-PtestInstall=true/);
});

test("production Android builds reject development-auth assets", () => {
  assert.match(
    gradle,
    /!testInstall && authEnvironment != "production"/,
  );
  assert.match(apkOnlyWorkflow, /"authEnvironment": "production"/);
});

test("release instrumentation compilation uses development assets then restores production assets", () => {
  const testAssetsIndex = mainWorkflow.indexOf(
    "Build development-auth assets for instrumentation compilation",
  );
  const instrumentationIndex = mainWorkflow.indexOf(
    "Compile release instrumentation target before signing",
  );
  const restoreAssetsIndex = mainWorkflow.indexOf(
    "Restore production assets after instrumentation compilation",
  );
  const signedTestAssetsIndex = mainWorkflow.indexOf(
    "Build development-auth assets for signed instrumentation",
  );
  const signedInstrumentationIndex = mainWorkflow.indexOf(
    "Build release instrumentation APK",
  );
  const restoreSignedAssetsIndex = mainWorkflow.indexOf(
    "Restore production assets after signed instrumentation",
  );
  const debugApkIndex = mainWorkflow.indexOf("Build debug APK");
  const releaseApkIndex = mainWorkflow.indexOf("Upload signed release APK");
  const productionReleaseRebuildIndex = mainWorkflow.indexOf(
    "Rebuild signed release APK with production assets",
  );

  assert.notEqual(testAssetsIndex, -1);
  assert.notEqual(instrumentationIndex, -1);
  assert.notEqual(restoreAssetsIndex, -1);
  assert.notEqual(signedTestAssetsIndex, -1);
  assert.notEqual(signedInstrumentationIndex, -1);
  assert.notEqual(restoreSignedAssetsIndex, -1);
  assert.notEqual(productionReleaseRebuildIndex, -1);
  assert.ok(testAssetsIndex < instrumentationIndex);
  assert.ok(instrumentationIndex < restoreAssetsIndex);
  assert.ok(restoreAssetsIndex < debugApkIndex);
  assert.ok(restoreAssetsIndex < releaseApkIndex);
  assert.ok(signedTestAssetsIndex < signedInstrumentationIndex);
  assert.ok(signedInstrumentationIndex < restoreSignedAssetsIndex);
  assert.ok(restoreSignedAssetsIndex < productionReleaseRebuildIndex);
  assert.ok(productionReleaseRebuildIndex < releaseApkIndex);
  assert.match(
    mainWorkflow.slice(testAssetsIndex, instrumentationIndex),
    /MOBILE_TEST_BUILD:\s*['"]true['"]/,
  );
  assert.doesNotMatch(
    mainWorkflow.slice(restoreAssetsIndex, debugApkIndex),
    /MOBILE_TEST_BUILD:\s*['"]true['"]/,
  );
  assert.match(
    mainWorkflow.slice(signedTestAssetsIndex, signedInstrumentationIndex),
    /MOBILE_TEST_BUILD:\s*['"]true['"]/,
  );
  assert.doesNotMatch(
    mainWorkflow.slice(restoreSignedAssetsIndex, productionReleaseRebuildIndex),
    /MOBILE_TEST_BUILD:\s*['"]true['"]/,
  );
  assert.match(
    mainWorkflow.slice(productionReleaseRebuildIndex, releaseApkIndex),
    /ANDROID_KEYSTORE_FILE:\s*\$\{\{\s*runner\.temp\s*\}\}\/safenet-release\.keystore/,
  );
});

test("debug-signed instrumentation builds keep the app separate from the test package", () => {
  assert.match(
    gradle,
    /applicationIdSuffix project\.findProperty\("appLockTestBuildType"\) == "debug"\s*\?\s*"\.debugtest"\s*:\s*"\.test"/,
  );
  assert.match(
    gradle,
    /testBuildType project\.findProperty\("appLockTestBuildType"\) == "debug"\s*\?\s*"debug"\s*:\s*"release"/,
  );
});
