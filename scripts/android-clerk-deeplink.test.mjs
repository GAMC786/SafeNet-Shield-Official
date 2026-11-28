import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const manifestPath = new URL(
  "../android/app/src/main/AndroidManifest.xml",
  import.meta.url,
);
const appSourcePath = new URL("../client/src/App.tsx", import.meta.url);
const manifest = await readFile(manifestPath, "utf8");
const appSource = await readFile(appSourcePath, "utf8");

test("Android manifest no longer exposes the Auth0 callback", () => {
  assert.doesNotMatch(manifest, /android:host="auth"\s+android:path="\/callback"/);
  assert.match(manifest, /android:name="\.MainActivity"[\s\S]*?android:exported="true"/);
});

test("Android sign-in uses Credential Manager and exchanges Google ID tokens with SafeNet", () => {
  assert.match(appSource, /getNativeGoogleIdToken\(googleClientId\)/);
  assert.match(appSource, /api\/google-auth\/session/);
  assert.match(appSource, /setNativeAuthValue\("safenet_session_token"/);
  assert.match(appSource, /from "\.\/lib\/google-sign-in"/);
  assert.match(appSource, /Continue with Google/);
});
