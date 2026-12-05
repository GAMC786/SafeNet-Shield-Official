import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const projectFile = (relativePath: string) =>
  readFileSync(path.resolve(process.cwd(), relativePath), "utf8");

const pluginSource = projectFile(
  "android/app/src/main/java/com/safenet/dns/SafeNetAuthStoragePlugin.java",
);
const fullBackupRules = projectFile("android/app/src/main/res/xml/backup_rules.xml");
const extractionRules = projectFile("android/app/src/main/res/xml/data_extraction_rules.xml");

test("Android auth storage clears and retries only its encrypted session file", () => {
  assert.match(pluginSource, /withRecoverablePreferences/);
  assert.match(pluginSource, /getSharedPreferences\(PREFS_NAME, Context\.MODE_PRIVATE\)[\s\S]*?edit\(\)[\s\S]*?clear\(\)[\s\S]*?commit\(\)/);
  assert.match(pluginSource, /operation\.run\(getSecurePreferences\(\)\)[\s\S]*?return operation\.run\(getSecurePreferences\(\)\)/);
  assert.match(pluginSource, /EncryptedSharedPreferences\.create/);
  assert.doesNotMatch(pluginSource, /getDefaultSharedPreferences/);
});

test("Android does not restore encrypted authentication preferences to another device", () => {
  const exclusion = /domain="sharedpref" path="safenet_auth_secure\.xml"/;
  assert.match(fullBackupRules, exclusion);
  assert.match(extractionRules, exclusion);
});
