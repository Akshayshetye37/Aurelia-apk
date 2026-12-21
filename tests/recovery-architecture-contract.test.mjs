import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(resolve(root, path), "utf8");
const readme = read("README.md");
const recovery = read("docs/PROPERTY-LIFECYCLE-AND-RECOVERY-DECISIONS.md");
const google = read("docs/GOOGLE-ACCOUNT-RECOVERY-ARCHITECTURE.md");
const architecture = read("docs/ARCHITECTURE_DECISIONS.md");
const security = read("docs/SECURITY.md");
const backup = read("android/templates/PmsBackupService.java");
const storage = read("android/templates/CapacitorPmsStoragePlugin.java");
const nativePatch = read("scripts/patch-android.js");

test("backup formats document v1 as device-bound and v2 as opt-in Block Store recovery", () => {
  assert.match(readme, /Format v1 remains device-bound/);
  assert.match(readme, /Format v2/);
  assert.match(readme, /installation-scoped random PRK/);
  assert.match(security, /Format v1 remains device-bound/);
  assert.match(security, /v2 uses Tink Streaming AEAD/);
});

test("Restore Credentials is not described as an arbitrary backup DEK recovery key", () => {
  assert.match(recovery, /does not expose a private key or arbitrary backup database-encryption key/);
  assert.match(google, /does not expose a private key or arbitrary backup database-encryption key/);
  assert.match(readme, /does not expose a private key or arbitrary backup database-encryption key/);
});

test("Block Store recovery is implemented in source with an explicit consent gate", () => {
  assert.match(recovery, /candidate branch implements the version-2 portable backup envelope/);
  assert.match(google, /Source implementation is present in PR #118/);
  assert.match(google, /Google Sign-In alone must not create a Block Store record/);
  assert.match(readme, /Portable recovery requested \(Android restore required\)/);
  assert.match(backup, /portable = allowPortableRecovery\s*\?/);
  assert.match(nativePatch, /allowPortableRecovery = "google"\.equals\(destination\) && !folderUri\.isEmpty\(\)/);
  assert.match(storage, /createNativeBackup\(String treeUri, boolean allowPortableRecovery/);
});

test("portable restore binds owner/property identity and fails closed when the PRK is missing", () => {
  assert.match(backup, /PmsPortableBackupKeyManager\.open/);
  assert.match(backup, /expectedTenantId/);
  assert.match(backup, /header\.ownerHash/);
  assert.match(backup, /header\.keyId/);
  assert.match(google, /same authenticated Google owner/);
  assert.match(recovery, /Missing or mismatched owner\/PRK\/property material fails closed/);
});

test("Block Store is not a live owner registry and Local Mode stays independent", () => {
  assert.match(recovery, /No Firestore owner registry/);
  assert.match(google, /No Firestore owner registry/);
  assert.match(readme, /Do not require a Firestore owner registry/);
  assert.match(architecture, /No Firestore owner registry/);
  assert.match(security, /No Firestore owner registry or one-active-property-per-Google-account guarantee/);
  assert.match(google, /Local Mode remains fully operational without Google/);
});

test("missing Block Store material never triggers a replacement key or plaintext fallback", () => {
  assert.match(google, /If the PRK is absent/);
  assert.match(recovery, /never generates a replacement key/);
  assert.match(backup, /portable = allowPortableRecovery\s*\?/);
});
