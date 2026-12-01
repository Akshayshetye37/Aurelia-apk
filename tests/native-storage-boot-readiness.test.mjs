import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { awaitPmsStorageReady } from '../src/aurelia-upi/storage-readiness.mjs';
import { createAureliaUPIRepository } from '../src/aurelia-upi/repository.mjs';

const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');

test('browser preview may continue when no native PMS boot barrier is installed', async () => {
  assert.equal(await awaitPmsStorageReady(undefined, ''), true);
});

test('native UPI reads wait for successful SQLCipher migration and domain bootstrap', async () => {
  let released = false;
  const barrier = new Promise(resolve => setTimeout(() => { released = true; resolve(true); }, 5));
  assert.equal(await awaitPmsStorageReady(barrier, ''), true);
  assert.equal(released, true);
});

test('failed PMS boot rejects UPI reads with the original actionable diagnostic', async () => {
  const message = 'NATIVE_SQLCIPHER MIGRATION BLOCKED — SQLCipher read-back mismatch';
  await assert.rejects(awaitPmsStorageReady(Promise.resolve(false), message), error => {
    assert.match(error.message, /SQLCipher read-back mismatch/);
    return true;
  });
});

test('rejected native boot errors propagate without starting a browser or memory fallback', async () => {
  const failure = new Error('Android device authentication was cancelled');
  await assert.rejects(awaitPmsStorageReady(Promise.reject(failure), 'fallback'), error => error === failure);
});

test('UPI refresh awaits PMS readiness before issuing any native SQLite list calls', async () => {
  const app = await read('src/aurelia-upi/app.mjs');
  const refresh = app.slice(app.indexOf('async function refreshData'), app.indexOf('async function ensureLoaded'));
  assert.ok(refresh.indexOf('await awaitPmsStorageReady()') >= 0);
  assert.ok(refresh.indexOf('await awaitPmsStorageReady()') < refresh.indexOf('repository.listSessions()'));
  assert.match(app, /import \{ awaitPmsStorageReady \} from "\.\/storage-readiness\.mjs"/);
});

test('native UPI repository fails closed on malformed list results instead of rendering empty history', async () => {
  const repository = await read('src/aurelia-upi/repository.mjs');
  assert.match(repository, /Native SQLite returned an invalid entity list/);
  assert.match(repository, /error\?\.code/);
});

test('native boot promise is published before the UPI module can register focus refresh handlers', async () => {
  const html = await read('index.html');
  const boot = html.indexOf('window.AureliaPmsReady =');
  const upiScript = html.indexOf('<script type="module" src="./src/aurelia-upi/app.mjs"></script>');
  assert.ok(boot >= 0 && upiScript > boot);
  assert.match(html, /window\.AureliaPmsBootError/);
});

test('save attempts preserve the detailed native migration failure instead of overwriting it', async () => {
  const html = await read('index.html');
  const save = html.slice(html.indexOf('function saveState('), html.indexOf('function ', html.indexOf('function saveState(') + 20));
  const blocked = save.indexOf('if (persistenceLoadBlocked');
  const native = save.indexOf('if (nativeStorageRequired && !nativeStorageActive)');
  assert.ok(blocked >= 0 && native > blocked);
});

test('UPI session version conflicts never retry a stale snapshot over newer data', async () => {
  let reads = 0;
  let writes = 0;
  const plugin = {
    getOrCreateLocalIdentity: async () => ({ identity: { tenantId: 'tenant-1', propertyId: 'property-1', deviceId: 'device-1' } }),
    getEntity: async () => {
      reads += 1;
      return { entity: { id: 'session-1', version: 4, data: { id: 'session-1', status: 'ACTIVE', amountPaise: 500000 } } };
    },
    listEntities: async () => ({ entities: [] }),
    transactBusinessChange: async () => {
      writes += 1;
      const error = new Error('ENTITY_VERSION_CONFLICT');
      error.code = 'ENTITY_VERSION_CONFLICT';
      throw error;
    }
  };
  const repository = createAureliaUPIRepository({ plugin });
  await assert.rejects(repository.saveSession({
    id: 'session-1', status: 'CANCELLED', amountPaise: 500000
  }), error => error.code === 'ENTITY_VERSION_CONFLICT');
  assert.equal(reads, 1);
  assert.equal(writes, 1);
});

test('UPI folio and dining settlements share the same serialized canonical commit path', async () => {
  const html = await read('index.html');
  const folioStart = html.indexOf('applyFolioPayment: async');
  const diningStart = html.indexOf('applyRestaurantPayment: async', folioStart);
  const end = html.indexOf('\n  };', diningStart);
  const folio = html.slice(folioStart, diningStart);
  const dining = html.slice(diningStart, end);
  for (const method of [folio, dining]) {
    assert.match(method, /const beforeState = JSON\.stringify\(S\)/);
    assert.match(method, /persistOrRollback\(beforeState/);
    assert.doesNotMatch(method, /persistMutation\(\)/);
  }
});

test('legacy UPI verification uses the serialized canonical rollback path', async () => {
  const html = await read('index.html');
  const start = html.indexOf('function commitUpiVerification(');
  const end = html.indexOf('function downloadCsv(', start);
  const method = html.slice(start, end);
  assert.match(method, /persistOrRollback\(before/);
  assert.doesNotMatch(method, /persistMutation\(\)/);
  assert.doesNotMatch(method, /normalizeLoadedState\(JSON\.parse\(before\)\)/);
});

test('legacy UPI intent creation is idempotent while the same folio or table request is saving', async () => {
  const html = await read('index.html');
  assert.match(html, /const upiSessionCreationInFlight = new Set\(\)/);
  const start = html.indexOf('function createUpiSession(');
  const end = html.indexOf('const upiVerificationInFlight', start);
  const method = html.slice(start, end);
  assert.match(method, /upiSessionCreationInFlight\.has\(lockKey\)/);
  assert.match(method, /upiSessionCreationInFlight\.add\(lockKey\)/);
  assert.match(method, /persistOrRollback\(previousState/);
  assert.match(method, /upiSessionCreationInFlight\.delete\(lockKey\)/);
});

test('PMS whole-workspace rollback is serialized and restores the latest committed SQLCipher snapshot', async () => {
  const html = await read('index.html');
  assert.match(html, /let persistedMutationInFlight = false/);
  const rollback = html.slice(html.indexOf('async function persistOrRollback'), html.indexOf('/* Core Calculations */'));
  assert.match(rollback, /if \(persistedMutationInFlight\)/);
  assert.match(rollback, /awaitLatestPendingWrite/);
  assert.match(rollback, /nativePmsPlugin\.getWorkspaceState\(\)/);
  assert.match(rollback, /nativeWorkspaceVersion = version/);
  const nativeRestore = rollback.slice(rollback.indexOf('if (nativeStorageActive && nativePmsPlugin)'), rollback.indexOf('} else {', rollback.indexOf('if (nativeStorageActive && nativePmsPlugin)')));
  assert.match(nativeRestore, /getWorkspaceState\(\)/);
  assert.match(nativeRestore, /normalizeLoadedState\(JSON\.parse\(workspace\.raw\)\)/);
  assert.doesNotMatch(nativeRestore, /previousState/);
});

test('Android build patcher packages an instrumented SQLCipher migration and UPI-list test', async () => {
  const patcher = await read('scripts/patch-android.js');
  const testTemplate = await read('android/templates/tests/LocalPmsRepositorySqlCipherTest.java');
  assert.match(patcher, /androidTestImplementation 'androidx\.test:runner:1\.6\.2'/);
  assert.match(patcher, /testInstrumentationRunner "androidx\.test\.runner\.AndroidJUnitRunner"/);
  assert.match(patcher, /'androidTest', 'java', 'com', 'aurelia', 'pms'/);
  assert.match(testTemplate, /freshEncryptedWorkspaceMigratesAndListsUpiEntitiesAfterReopen/);
  assert.match(testTemplate, /PRAGMA|storageIntegrityCheck/);
});

test('native SQLite list failures log entity type and retain a classified storage error code', async () => {
  const plugin = await read('android/templates/CapacitorPmsStoragePlugin.java');
  const start = plugin.indexOf('@PluginMethod public void listEntities');
  const end = plugin.indexOf('@PluginMethod public void transactBusinessChange', start);
  const method = plugin.slice(start, end);
  assert.match(method, /Log\.e\("AureliaPmsStorage", "listEntities failed for entityType=" \+ type/);
  assert.match(method, /storageErrorCode\(error, "PMS_SQLITE_LIST_FAILED"\)/);
  assert.match(plugin, /SQLiteDatabaseLockedException/);
  assert.match(plugin, /SQLiteCantOpenDatabaseException/);
});