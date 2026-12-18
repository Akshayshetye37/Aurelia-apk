import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');

test('SQLCipher repository provides versioned workspace read, copy-first migration and optimistic writes', async () => {
  const repository = await read('android/templates/LocalPmsRepository.java');
  assert.match(repository, /getWorkspaceState\(\)/);
  assert.match(repository, /migrateWorkspace\(/);
  assert.match(repository, /sourceRawJson/);
  assert.match(repository, /sourceSha256/);
  assert.match(repository, /verifyMigrationSource/);
  assert.match(repository, /saveWorkspace\(/);
  assert.match(repository, /pms_legacy_backup/);
  assert.match(repository, /sha256Hex\(rawJson\)/);
  assert.match(repository, /migration_verified/);
  assert.match(repository, /workspace_integrity/);
  assert.match(repository, /workspace_migration_snapshot_mismatch/);
  assert.match(repository, /authority\.isNull\("migrationId"\)/);
  assert.match(repository, /reserved_migration_backup/);
  assert.match(repository, /insertOrThrow\("pms_legacy_backup"/);
  assert.match(repository, /ENTITY_VERSION_CONFLICT/);
  assert.match(repository, /beginTransactionNonExclusive/);
  assert.match(repository, /PRAGMA integrity_check/);
  assert.ok(!repository.includes("catch (Exception ignored) {}") && !repository.includes("catch(Exception ignored){}"), "repository result serialization must not swallow failures");
});

test('Capacitor bridge exposes only authenticated workspace operations', async () => {
  const plugin = await read('android/templates/CapacitorPmsStoragePlugin.java');
  assert.match(plugin, /ensureDatabaseUnlocked/);
  assert.match(plugin, /getWorkspaceState/);
  assert.match(plugin, /migrateWorkspace/);
  assert.match(plugin, /sourceRaw = call.getString\("sourceRaw"\)/);
  assert.match(plugin, /saveWorkspace/);
  assert.match(plugin, /android-keystore-auth-per-use-device-credential/);
  assert.match(plugin, /workspace_ever_canonical/);
  assert.doesNotMatch(plugin, /storageSetAuthority\(PluginCall call\)/);
});

test('native app boots from SQLCipher and saves to it after migration without browser fallback', async () => {
  const html = await read('index.html');
  assert.match(html, /ensureDatabaseUnlocked/);
  assert.match(html, /getWorkspaceState/);
  assert.match(html, /migrateWorkspace/);
  assert.match(html, /nativeMigrationSourceRaw/);
  assert.match(html, /sourceRaw, raw/);
  assert.match(html, /saveWorkspace/);
  assert.match(html, /getWorkspaceState\(\)/);
  assert.match(html, /verifyNativeWorkspaceCommit\(\{ raw: serialized, result, workspace, expectedVersion \}\)/);
  assert.match(html, /nativeStorageActive/);
  assert.match(html, /nativeWorkspaceVersion/);
  assert.match(html, /NATIVE_SQLCIPHER/);
  assert.match(html, /workspaceEverCanonical/);
  assert.match(html, /nativeStorageRequired && !nativeStorageActive/);
});

test('browser source records are retained after verified SQLCipher migration', async () => {
  const html = await read('index.html');
  const migration = html.slice(html.indexOf('async function migrateNativeWorkspace'), html.indexOf('async function loadState'));
  assert.match(migration, /migrateWorkspace/);
  assert.doesNotMatch(migration, /indexedDB\.deleteDatabase|\.delete\(/);
});


test('native boot authenticates and checks SQLCipher before opening browser source storage', async () => {
  const html = await read('index.html');
  const boot = html.slice(html.indexOf('async function loadState'), html.indexOf('function saveState'));
  assert.ok(boot.indexOf('prepareNativeWorkspace()') < boot.indexOf('openDeviceDatabase()'));
  assert.match(html, /nativeStorageRequired = true/);
  assert.match(boot, /existing browser records were not modified/i);
  assert.match(boot, /IndexedDB did not provide a complete, readable source snapshot/);
  assert.match(boot, /deviceDbReadCompleted \|\| deviceRecordPresent/);
});

test('authenticated DEK survives bridge recreation but is cleared by explicit lock and process death', async () => {
  const plugin = await read('android/templates/CapacitorPmsStoragePlugin.java');
  const manager = await read('android/templates/PmsUnlockManager.java');
  const destroy = plugin.slice(plugin.indexOf('handleOnDestroy'), plugin.indexOf('@PluginMethod'));
  assert.doesNotMatch(destroy, /PmsUnlockManager\.lock\(\)/);
  assert.match(plugin, /@PluginMethod public void lockDatabase/);
  assert.match(manager, /static synchronized void lock\(\)/);
  assert.match(manager, /byte\[\] copy = dek\.clone\(\);[\s\S]*?lock\(\);[\s\S]*?unlockedDek = copy/);
});


test('native restore never enumerates a selected backup folder and requires a user-selected file', async () => {
  const patch = await read('scripts/patch-android.js');
  const service = await read('android/templates/PmsBackupService.java');
  assert.doesNotMatch(patch, /readLatestBackupFromSelectedFolder/);
  assert.doesNotMatch(patch, /PmsBackupService\.hasBackup/);
  assert.match(patch, /Intent\.ACTION_OPEN_DOCUMENT/);
  assert.match(patch, /selectBackupToRestore/);
  assert.match(patch, /restoreSelectedBackup/);
  assert.match(service, /restoreSelectedBackup\(Context context, Uri selected/);
  assert.doesNotMatch(service, /findLatestBackup/);
});


test('native invoice printing creates at most one Android print job per WebView load', async () => {
  const patch = await read('scripts/patch-android.js');
  const start = patch.indexOf('private void printHtmlDocument');
  const end = patch.indexOf('private void shareImageFile', start);
  assert.ok(start >= 0 && end > start, 'native invoice print method is present');
  const printMethod = patch.slice(start, end);
  assert.match(printMethod, /AtomicBoolean printDispatched/);
  assert.match(printMethod, /compareAndSet\(false, true\)/);
  assert.ok(!patch.includes("catch (Exception ignored)"), "native patch must not silently swallow Android failures");
  assert.match(patch, /MAX_ID_SCAN_BYTES/);
  assert.match(patch, /MAX_ID_SCAN_BASE64_CHARS/);
  assert.match(patch, /MAX_ID_SCAN_PIXELS/);
  assert.match(patch, /inJustDecodeBounds = true/);
  assert.match(patch, /decodeOptions\.inSampleSize = sampleSize/);
});

test('native SQLCipher save guard preserves the actionable migration failure instead of overwriting it with a generic banner', async () => {
  const html = await read('index.html');
  const start = html.indexOf('function saveState');
  const end = html.indexOf('const serialized = JSON.stringify(S);', start);
  assert.ok(start >= 0 && end > start, 'save guard is present');
  const guard = html.slice(start, end);
  assert.match(guard, /NATIVE_STORAGE_BLOCKED_MESSAGE/);
  assert.match(guard, /if \(!persistenceMessage \|\| persistenceMessage === NATIVE_STORAGE_BLOCKED_MESSAGE\)/);
});

test('native SQLCipher plugin exposes only allowlisted internal failure codes, never raw exception messages', async () => {
  const plugin = await read('android/templates/CapacitorPmsStoragePlugin.java');
  assert.match(plugin, /message\.matches\("\[A-Za-z\]\[A-Za-z0-9_\]\{2,100\}"\)/);
  assert.match(plugin, /toUpperCase\(java\.util\.Locale\.US\)/);
  assert.match(plugin, /return code\.startsWith\("PMS_"\)\s*\? code : "PMS_"\s*\+code/);
});

test('native workspace boot diagnostics include stable plugin error codes without exposing raw database data', async () => {
  const html = await read('index.html');
  assert.match(html, /function describeNativeError\(error, fallback\)/);
  assert.match(html, /error\?\.code/);
  assert.match(html, /describeNativeError\(migrationError/);
  assert.match(html, /describeNativeError\(projectionError/);
});

test('copy-first workspace migration preserves pre-existing native UPI entities instead of requiring an empty entity table', async () => {
  const repository = await read('android/templates/LocalPmsRepository.java');
  const migrationStart = repository.indexOf('synchronized JSONObject migrateWorkspace');
  const migrationEnd = repository.indexOf('private static void verifyOptionalMigrationSource', migrationStart);
  assert.ok(migrationStart >= 0 && migrationEnd > migrationStart, 'workspace migration method is present');
  const migration = repository.slice(migrationStart, migrationEnd);
  assert.match(migration, /SELECT COUNT\(\*\) FROM pms_entities WHERE entity_type='workspace'/);
  assert.doesNotMatch(migration, /SELECT COUNT\(\*\) FROM pms_entities["']/);
  assert.match(migration, /native_workspace_entity_already_exists/);
  assert.doesNotMatch(migration, /DELETE FROM pms_entities|DROP TABLE pms_entities/);
  assert.ok(migration.includes('insertOrThrow("pms_entities", null, workspace)'));
});


test('business transaction diagnostics capture packet shape without persisting identifiers or business payloads', async () => {
  const plugin = await read('android/templates/CapacitorPmsStoragePlugin.java');
  assert.match(plugin, /business-transaction-validation/);
  assert.match(plugin, /transactionPacketSummary\(PluginCall call/);
  assert.match(plugin, /expectedVersionType=/);
  assert.match(plugin, /eventIdPresent=/);
  assert.match(plugin, /business-transaction", e/);
  assert.match(plugin, /Exception messages may contain SQL, identifiers, or serialized business values/);
  assert.doesNotMatch(plugin, /report\.append\(": ".*getMessage\(\)/);
});

test('explicit backup restore actions are accepted by the native action bridge', async () => {
  const plugin = await read('android/templates/AureliaNativeActionsPlugin.java');
  assert.match(plugin, /selectBackupToRestore/);
  assert.match(plugin, /restoreSelectedBackup/);
});

test('native business transaction accepts JSON Integer and Long versions without weakening numeric validation', async () => {
  const plugin = await read('android/templates/CapacitorPmsStoragePlugin.java');
  assert.match(plugin, /readSafeTransactionVersion\(PluginCall call\)/);
  assert.match(plugin, /Object raw = call\.getData\(\) == null \? null : call\.getData\(\)\.opt\("expectedVersion"\)/);
  assert.match(plugin, /raw instanceof Number/);
  assert.match(plugin, /asDouble != Math\.rint\(asDouble\)/);
  assert.match(plugin, /Double\.isFinite\(asDouble\)/);
  assert.match(plugin, /Long version=readSafeTransactionVersion\(call\)/);
});

test('native transaction version parser rejects strings, fractional values and unsafe integers', async () => {
  const plugin = await read('android/templates/CapacitorPmsStoragePlugin.java');
  const parser = plugin.slice(plugin.indexOf('private static Long readSafeTransactionVersion'), plugin.indexOf('@PluginMethod public void transactBusinessChange'));
  assert.match(parser, /raw instanceof Number/);
  assert.match(parser, /Double\.isFinite\(asDouble\)/);
  assert.match(parser, /asDouble != Math\.rint\(asDouble\)/);
  assert.match(parser, /asDouble >= 9007199254740991d/);
  assert.match(parser, /return \(double\) value == asDouble \? Long\.valueOf\(value\) : null/);
});

test('Google sign-in distinguishes cancellation from developer OAuth configuration failures', async () => {
  const plugin = await read('android/templates/AureliaGoogleIdentityPlugin.java');
  assert.match(plugin, /GetCredentialCancellationException/);
  assert.match(plugin, /NoCredentialException/);
  assert.match(plugin, /error instanceof GetCredentialCancellationException/);
  assert.match(plugin, /error instanceof NoCredentialException/);
  assert.match(plugin, /GOOGLE_DEVELOPER_ERROR/);
  assert.match(plugin, /status == 10/);
  assert.match(plugin, /Google sign-in was cancelled\. No account or PMS data was changed\./);
  assert.doesNotMatch(plugin, /cancelled or could not be authorized/);
  assert.doesNotMatch(plugin, /android\.credentials\.GetCredentialException\.TYPE_USER_CANCELED/);
  assert.doesNotMatch(plugin, /android\.credentials\.GetCredentialException\.TYPE_NO_CREDENTIAL/);
});

test('native workspace writes accept safe JSON numeric versions across Integer, Long and Double representations', async () => {
  const plugin = await read('android/templates/CapacitorPmsStoragePlugin.java');
  assert.match(plugin, /private static Long readSafeWorkspaceVersion\(PluginCall call\)/);
  const parser = plugin.slice(plugin.indexOf('private static Long readSafeWorkspaceVersion'), plugin.indexOf('@PluginMethod public void saveWorkspace'));
  assert.match(parser, /raw instanceof Number/);
  assert.match(parser, /Double\.isFinite\(asDouble\)/);
  assert.match(parser, /asDouble < 1d/);
  assert.match(parser, /asDouble != Math\.rint\(asDouble\)/);
  assert.match(parser, /asDouble >= 9007199254740991d/);
  assert.ok(plugin.includes("Long expected = readSafeWorkspaceVersion(call)"));
  assert.match(plugin, /workspace-write-validation/);
  assert.doesNotMatch(plugin, /Long expected = call\.getLong\("expectedVersion"\)/);
});

test('hot-path SQLCipher workspace writes avoid redundant full-database integrity scans', async () => {
  const repository = await read('android/templates/LocalPmsRepository.java');
  const saveStart = repository.indexOf('synchronized JSONObject saveWorkspace(');
  const saveEnd = repository.indexOf('private static JSONObject workspaceMigrationResult', saveStart);
  assert.ok(saveStart >= 0 && saveEnd > saveStart, 'workspace save method must be present');
  const save = repository.slice(saveStart, saveEnd);
  assert.match(save, /workspace_write_readback_mismatch/);
  assert.ok(save.includes('sha256Hex(check.getString(1))'), 'workspace row read-back must verify the exact digest');
  assert.doesNotMatch(save, /verifyIntegrityInsideTransaction|PRAGMA integrity_check|PRAGMA cipher_integrity_check/);

  const integrityStart = repository.indexOf('synchronized JSONObject storageIntegrityCheck()');
  assert.ok(integrityStart >= 0, 'full integrity verification must remain available');
  const integrityEnd = repository.indexOf('\\n  synchronized ', integrityStart + 20);
  const integrity = repository.slice(integrityStart, integrityEnd < 0 ? repository.length : integrityEnd);
  assert.match(integrity, /PRAGMA integrity_check/);
  assert.match(integrity, /PRAGMA cipher_integrity_check/);
});

test('native domain projection is limited to dirty workspace roots and retries with a full reconciliation', async () => {
  const html = await read('index.html');
  assert.match(html, /DOMAIN_PROJECTION_ROOT_KEYS/);
  assert.match(html, /dirtyRootRevisions/);
  assert.match(html, /function recordStateMutation\(path, key\)/);
  assert.match(html, /projectionRootsAtSave/);
  assert.match(html, /syncSnapshot\(JSON\.parse\(serialized\), \[\.\.\.projectionRootsAtSave\]\)/);
  assert.match(html, /else if \(nativeDomainSyncPending\)/);
  assert.match(html, /markAllDomainProjectionRootsDirty\(\)/);
});

