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
