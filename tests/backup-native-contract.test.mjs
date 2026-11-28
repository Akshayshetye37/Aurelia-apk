import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const archive = await readFile(new URL("../android/templates/PmsBackupArchive.java", import.meta.url), "utf8");
const generator = await readFile(new URL("../scripts/patch-android.js", import.meta.url), "utf8");
const envelope = await readFile(new URL("../src/security/backup-envelope.mjs", import.meta.url), "utf8");
const repository = await readFile(new URL("../android/templates/LocalPmsRepository.java", import.meta.url), "utf8");
const backupService = await readFile(new URL("../android/templates/PmsBackupService.java", import.meta.url), "utf8");
const restoreManager = await readFile(new URL("../android/templates/PmsBackupRestoreManager.java", import.meta.url), "utf8");
const storagePlugin = await readFile(new URL("../android/templates/CapacitorPmsStoragePlugin.java", import.meta.url), "utf8");
const mainUi = await readFile(new URL("../index.html", import.meta.url), "utf8");

test("native backup archive uses Tink Streaming AEAD and consumes decrypting stream through authenticated EOF", () => {
  assert.match(archive, /com\.google\.crypto\.tink\.StreamingAead/);
  assert.match(archive, /newEncryptingStream/);
  assert.match(archive, /newDecryptingStream/);
  assert.match(archive, /while \(\(read = decrypted\.read\(buffer\)\) != -1\)/);
  assert.match(archive, /authenticated EOF/);
  assert.match(archive, /maxPlaintextBytes/);
  assert.match(archive, /MessageDigest\.getInstance\("SHA-256"\)/);
});

test("Android generation pins and installs the native Tink implementation", () => {
  assert.match(generator, /com\.google\.crypto\.tink:tink-android:1\.24\.0/);
  assert.match(generator, /'PmsBackupArchive\.java'/);
});

test("legacy browser envelope remains fail-closed and is not mistaken for the native implementation", () => {
  assert.match(envelope, /validateKeyService\(keyRecovery\)/);
  assert.match(envelope, /Server-managed backup key recovery is not configured/);
  assert.doesNotMatch(envelope, /PmsBackupArchive/);
});

test("Tink keyset is device-bound to Android Keystore and refuses plaintext or missing-key fallback", async () => {
  const keyManager = await readFile(new URL("../android/templates/PmsBackupKeyManager.java", import.meta.url), "utf8");
  assert.match(keyManager, /withMasterKeyUri\(MASTER_KEY_URI\)/);
  assert.match(keyManager, /withSharedPref\(app, KEYSET_NAME, PREFS_NAME\)/);
  assert.match(keyManager, /manager\.isUsingKeystore\(\)/);
  assert.match(keyManager, /plaintext keyset fallback is prohibited/);
  assert.match(keyManager, /getExisting\(Context context\)/);
  assert.match(keyManager, /keysetExists/);
});

test("Android Gradle generation uses a real dependencies-block regex for Tink", () => {
  const tinkBlock = generator.slice(generator.indexOf("com.google.crypto.tink:tink-android:"), generator.indexOf("if (!gradle.includes('androidx.biometric:biometric:'))"));
  assert.match(tinkBlock, /gradle\.replace\(\/dependencies\\s\*\\\{/);
  assert.doesNotMatch(tinkBlock, /dependencies\\\\s/);
});

test("native SQLCipher backup snapshot is checkpointed, encrypted and integrity-verified", () => {
  assert.match(repository, /exportEncryptedSnapshot\(File destination\)/);
  assert.match(repository, /PRAGMA wal_checkpoint\(TRUNCATE\)/);
  assert.match(repository, /ATTACH DATABASE \? AS aurelia_backup KEY \?/);
  assert.match(repository, /rawExecSQL\("SELECT sqlcipher_export\('aurelia_backup'\)"\)/);
  assert.match(repository, /verifyEncryptedSnapshot\(target, databaseKey\)/);
  assert.match(repository, /PRAGMA integrity_check/);
  assert.match(repository, /PRAGMA cipher_integrity_check/);
  assert.match(repository, /pms_outbox/);
  assert.match(repository, /aurelia_upi_evidence/);
});

test("native backup uses a property-bound Tink archive and the persisted SAF tree permission", () => {
  assert.match(backupService, /PmsBackupKeyManager\.getOrCreate\(context\)/);
  assert.match(backupService, /PmsBackupKeyManager\.getExisting\(context\)/);
  assert.match(backupService, /PmsBackupArchive\.encrypt/);
  assert.match(backupService, /PmsBackupArchive\.decryptAndVerify/);
  assert.match(backupService, /DocumentsContract\.createDocument/);
  assert.match(backupService, /getPersistedUriPermissions\(\)/);
  assert.match(backupService, /readHeader/);
  assert.match(backupService, /associatedData/);
  assert.match(backupService, /localPropertyId/);
  assert.match(backupService, /MAX_ARCHIVE_BYTES/);
  assert.match(backupService, /refusing to generate a replacement identity/);
});

test("restore stages and verifies the SQLCipher database before a crash-recoverable atomic swap", () => {
  assert.match(restoreManager, /AtomicFile/);
  assert.match(restoreManager, /PREPARED/);
  assert.match(restoreManager, /VALIDATED/);
  assert.match(restoreManager, /Os\.rename/);
  assert.match(restoreManager, /recoverInterruptedSwap/);
  assert.match(restoreManager, /rollbackValidatedRestore/);
  assert.match(restoreManager, /finalizeRestore/);
  assert.match(storagePlugin, /checkpointAndCloseForRestore/);
  assert.match(storagePlugin, /PmsBackupRestoreManager\.rollbackValidatedRestore/);
  assert.match(storagePlugin, /PmsBackupRestoreManager\.finalizeRestore/);
});

test("Android backup and restore UI no longer transports PMS JSON or invokes server key recovery", () => {
  assert.match(storagePlugin, /PmsBackupService\.createBackup/);
  assert.match(storagePlugin, /PmsBackupService\.restoreLatestBackup/);
  assert.match(generator, /'PmsBackupService\.java'/);
  assert.match(generator, /'PmsBackupRestoreManager\.java'/);
  assert.match(mainUi, /window\.aureliaNativeEncryptedRestoreResult/);
  assert.match(mainUi, /Portable browser backup is disabled/);
  assert.match(mainUi, /Legacy JSON restore is disabled/);
  assert.doesNotMatch(mainUi, /encryptedBackupContext/);
  assert.doesNotMatch(mainUi, /encryptBackupPayload/);
  assert.doesNotMatch(mainUi, /decryptBackupPayload/);
  assert.doesNotMatch(mainUi, /AURELIA_BACKUP_KEY_SERVICE_URL/);
});
