import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(resolve(root, path), "utf8");
const portableKeys = read("android/templates/PmsPortableBackupKeyManager.java");
const backup = read("android/templates/PmsBackupService.java");
const restore = read("android/templates/PmsBackupRestoreManager.java");
const repository = read("android/templates/LocalPmsRepository.java");
const generator = read("scripts/patch-android.js");
const plugin = read("android/templates/CapacitorPmsStoragePlugin.java");
const docs = read("docs/PORTABLE-BACKUP-RECOVERY.md");

test("portable recovery stores an installation-scoped random PRK in E2EE-enabled Google Block Store", () => {
  assert.match(portableKeys, /Blockstore\.getClient/);
  assert.match(portableKeys, /isEndToEndEncryptionAvailable/);
  assert.match(portableKeys, /Block Store\/E2EE is unsupported/);
  assert.match(portableKeys, /catch \(Exception blockStoreUnavailable\)/);
  assert.match(portableKeys, /setShouldBackupToCloud\(true\)/);
  assert.match(portableKeys, /BlockstoreClient\.MAX_SIZE/);
  assert.match(portableKeys, /getExistingPrk/);
  assert.match(portableKeys, /MessageDigest\.isEqual/);
  assert.match(portableKeys, /FirebaseAuth/);
  assert.match(portableKeys, /provider\.getProviderId\(\)/);
  assert.match(portableKeys, /tenantId/);
  assert.match(portableKeys, /propertyId/);
  assert.match(portableKeys, /blockStoreKey\(byte\[\] ownerHash, String keyId\)/);
  assert.match(portableKeys, /getOrCreatePrk\(appContext, client, ownerHash, keyId\)/);
  assert.match(portableKeys, /getExistingPrk\(appContext, client, ownerHash, keyId\)/);
  assert.match(portableKeys, /derive\(byte\[\] prk, byte\[\] ownerHash/);
  assert.equal((portableKeys.match(/derive\(prk, ownerHash, keyId,/g) || []).length, 4);
  assert.equal((portableKeys.match(/aad\("tink-keyset", propertyId, tenantId, keyId,/g) || []).length, 2);
  assert.equal((portableKeys.match(/aad\("sqlcipher-dek", propertyId, tenantId, keyId,/g) || []).length, 2);
  assert.doesNotMatch(portableKeys, /derive\(prk, propertyId/);
  assert.match(portableKeys, /SecureRandom/);
  assert.doesNotMatch(portableKeys, /getIdToken\(/);
  assert.doesNotMatch(portableKeys, /getEmail\(/);
});

test("a missing previously provisioned Block Store PRK cannot be silently replaced under the same installation ID", () => {
  assert.match(portableKeys, /PRK_GUARD_PREFS/);
  assert.match(portableKeys, /prkGuardKey\(byte\[\] ownerHash, String keyId\)/);
  assert.match(portableKeys, /hasPrkGuard\(context, guardKey\)\) return null/);
  assert.match(portableKeys, /rememberOrVerifyPrk\(context, guardKey, prk\)/);
  assert.match(portableKeys, /MessageDigest\.isEqual\(expected, actual\)/);
  assert.match(portableKeys, /prefs\.edit\(\)\.putString\(guardKey, encoded\)\.commit\(\)/);
  assert.match(portableKeys, /if \(prk == null\) return null/);
  assert.match(portableKeys, /device-bound v1 backup/i);
});

test("portable archive v2 wraps the per-archive Tink keyset and SQLCipher DEK while retaining v1", () => {
  assert.match(backup, /LEGACY_FORMAT_VERSION = 1/);
  assert.match(backup, /PORTABLE_FORMAT_VERSION = 2/);
  assert.match(backup, /encodePortableHeader/);
  assert.match(backup, /wrappedDatabaseKey/);
  assert.match(backup, /wrappedKeyset/);
  assert.match(backup, /PmsPortableBackupKeyManager\.create/);
  assert.match(backup, /PmsPortableBackupKeyManager\.open/);
  assert.match(backup, /expectedTenantId/);
  assert.match(backup, /header\.ownerHash/);
  assert.match(backup, /header\.keyId/);
  assert.match(backup, /identity\.installationId/);
  assert.match(backup, /keyIdBytes/);
  assert.match(backup, /PmsBackupKeyManager\.getExisting/);
  assert.match(backup, /formatVersion == PORTABLE_FORMAT_VERSION/);
});

test("portable restore re-encrypts the source SQLCipher database with the destination device DEK", () => {
  assert.match(backup, /rekeyEncryptedSnapshot/);
  assert.match(repository, /SQLiteDatabase\.openDatabase\(sourceFile\.getAbsolutePath\(\), sourceKey/);
  assert.match(repository, /ATTACH DATABASE \? AS aurelia_rekey KEY \?/);
  assert.match(repository, /sqlcipher_export\('aurelia_rekey'\)/);
  assert.match(repository, /verifyEncryptedSnapshot\(targetFile, destinationKey\)/);
  assert.match(repository, /if \(!verified && targetFile\.exists\(\)/);
});

test("tenant/property identity changes are committed and recovered with the SQLCipher restore journal", () => {
  assert.match(backup, /preparePortableIdentityChange/);
  assert.match(backup, /restoreDatabase\(context, restoreSnapshot, databaseKey, identityChange\)/);
  assert.match(restore, /previousIdentityEnvelope/);
  assert.match(restore, /targetIdentityEnvelope/);
  assert.match(restore, /prepareIdentityEnvelope/);
  assert.match(restore, /applyIdentityChange\(context, state, committedDatabaseIsNew/);
  assert.match(restore, /identityKeyCreated/);
  assert.match(restore, /rollbackValidatedRestore/);
});

test("Android generation includes Block Store runtime and keep rules", () => {
  assert.match(generator, /PmsPortableBackupKeyManager\.java/);
  assert.match(generator, /PmsPortableBackupKeyManager \{ \*; \}/);
  assert.match(generator, /play-services-auth-blockstore:16\.4\.0/);
});

test("backup UI distinguishes portable recovery from device-bound v1 fallback", () => {
  assert.match(plugin, /Portable recovery requested \(Android restore required\)/);
  assert.match(docs, /supported Android cloud-restore or device-to-device restore flow/);
  assert.match(docs, /available through Google Play/);
  assert.match(plugin, /Device-bound recovery/);
});
