import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const repository = await readFile(new URL("../android/templates/LocalPmsRepository.java", import.meta.url), "utf8");
const backupService = await readFile(new URL("../android/templates/PmsBackupService.java", import.meta.url), "utf8");

function method(source, start, end) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, `missing source section: ${start}`);
  return source.slice(from, to);
}

test("backup archive schema version follows the canonical SQLCipher repository version", () => {
  assert.match(repository, /static int schemaVersion\(\)\s*\{\s*return VERSION;\s*\}/);
  assert.match(backupService, /DATABASE_SCHEMA_VERSION\s*=\s*LocalPmsRepository\.schemaVersion\(\)/);
});

test("SQLCipher snapshot export preserves PRAGMA user_version and verification checks it", () => {
  const exportSnapshot = method(repository, "synchronized void exportEncryptedSnapshot", "private static String sqlCipherHexKey");
  const verifier = method(repository, "static void verifyEncryptedSnapshot", "private static String sqlCipherHexKey");
  assert.match(exportSnapshot, /int sourceSchemaVersion\s*=\s*db\.getVersion\(\)/);
  assert.match(exportSnapshot, /PRAGMA aurelia_backup\.user_version/);
  assert.match(verifier, /check\.getVersion\(\)/);
  assert.match(verifier, /schemaVersion/);
});

test("restore accepts the legacy v8 archive header only with a recognized v8 or v9 database schema", () => {
  assert.match(backupService, /LEGACY_DATABASE_SCHEMA_VERSION/);
  assert.match(backupService, /header\.schemaVersion\s*!=\s*DATABASE_SCHEMA_VERSION\s*&&\s*header\.schemaVersion\s*!=\s*LEGACY_DATABASE_SCHEMA_VERSION/);
  assert.match(backupService, /normalizeSnapshotSchemaVersion\(restoreSnapshot,\s*databaseKey,\s*header\.schemaVersion\)/);
});

test("legacy SQLCipher exports with user_version zero are normalized from authenticated table shape", () => {
  assert.match(repository, /static void normalizeSnapshotSchemaVersion/);
  assert.match(repository, /PRAGMA table_info\(aurelia_upi_evidence\)/);
  assert.match(repository, /sender_name/);
  assert.match(repository, /sender_vpa/);
  assert.match(repository, /database\.setVersion\(/);
});
