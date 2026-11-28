import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const archive = await readFile(new URL("../android/templates/PmsBackupArchive.java", import.meta.url), "utf8");
const generator = await readFile(new URL("../scripts/patch-android.js", import.meta.url), "utf8");
const envelope = await readFile(new URL("../src/security/backup-envelope.mjs", import.meta.url), "utf8");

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
