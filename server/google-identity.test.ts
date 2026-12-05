import assert from "node:assert/strict";
import test from "node:test";

import { createPublicMobileAuthConfig } from "./mobile-auth-config";
import { getConfiguredGoogleClientIds } from "./google-identity";

test("the token verifier accepts the web client ID served to Android", () => {
  const environment = { GOOGLE_WEB_CLIENT_ID: "web-client-id" };
  const publicConfig = createPublicMobileAuthConfig(environment, "https://api.example.test");
  assert.equal(publicConfig?.googleClientId, "web-client-id");
  assert.deepEqual(
    getConfiguredGoogleClientIds(environment),
    ["web-client-id"],
  );
});

test("the token verifier accepts configured client sources without duplicate audiences", () => {
  assert.deepEqual(
    getConfiguredGoogleClientIds({
      GOOGLE_CLIENT_IDS: "android-client-id, web-client-id",
      GOOGLE_WEB_CLIENT_ID: "web-client-id",
      GOOGLE_CLIENT_ID: "legacy-client-id",
      VITE_GOOGLE_CLIENT_ID: "build-client-id",
    }),
    ["android-client-id", "web-client-id", "legacy-client-id", "build-client-id"],
  );
});

test("the token verifier removes empty configured client IDs", () => {
  assert.deepEqual(
    getConfiguredGoogleClientIds({
      GOOGLE_CLIENT_IDS: " ,android-client-id,,",
      GOOGLE_WEB_CLIENT_ID: " ",
    }),
    ["android-client-id"],
  );
});
