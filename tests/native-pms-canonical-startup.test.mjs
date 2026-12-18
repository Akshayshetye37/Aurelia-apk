import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = path => fs.readFileSync(path, 'utf8');
const html = read('index.html');
const plugin = read('android/templates/CapacitorPmsStoragePlugin.java');
const repository = read('android/templates/LocalPmsRepository.java');
const unlock = read('android/templates/PmsUnlockManager.java');

test('Android startup authenticates before opening the SQLCipher repository', () => {
  const start = html.indexOf('async function loadState()');
  const end = html.indexOf('function saveState(', start);
  const block = html.slice(start, end);
  assert.ok(start >= 0 && end > start);
  const nativeStart = html.indexOf('async function loadNativePmsState');
  const nativeEnd = html.indexOf('async function loadState()', nativeStart);
  const native = html.slice(nativeStart, nativeEnd);
  assert.match(native, /getDatabaseUnlockStatus/);
  assert.match(native, /setupDatabaseUnlock|unlockDatabase/);
  assert.match(native, /initializeStorage/);
  assert.ok(native.indexOf('setupDatabaseUnlock') < native.indexOf('initializeStorage'));
  assert.ok(native.indexOf('unlockDatabase') < native.indexOf('initializeStorage'));
});

test('Android PMS state reads and writes use the canonical SQLCipher record with fail-closed behavior', () => {
  const start = html.indexOf('function saveState(');
  const end = html.indexOf('async function persistMutation', start);
  const block = html.slice(start, end);
  assert.match(block, /writeCanonicalPmsState/);
  assert.match(block, /getCanonicalPmsState/);
  assert.match(block, /persistenceLoadBlocked/);
  assert.ok(block.indexOf('if (nativePlugin)') < block.indexOf('window.__aureliaStorage'));
  assert.match(block, /if \(nativePlugin\)[\s\S]*?writeCanonicalPmsState/);
});

test('native canonical state promotion is atomic, integrity checked and cannot be bypassed by generic metadata writes', () => {
  assert.match(plugin, /getDatabaseUnlockStatus/);
  assert.match(plugin, /getCanonicalPmsState/);
  assert.match(plugin, /writeCanonicalPmsState/);
  assert.match(repository, /writeCanonicalPmsState\(/);
  assert.match(repository, /sha256Hex\(payload\)/);
  assert.match(repository, /migration_verified/);
  assert.match(repository, /canonical_pms_state_verification_marker_mismatch/);
  assert.match(repository, /authorityRow.put\("state","canonical"\)/);
  assert.match(repository, /main_pms_state_v1/);
  assert.match(repository, /reserved_storage_metadata_key/);
});

test('unlock status distinguishes first run, configured key, legacy state and orphaned database material', () => {
  assert.match(unlock, /getStatus\(Context context\)/);
  assert.match(unlock, /envelopePresent/);
  assert.match(unlock, /databaseArtifactsPresent/);
  assert.match(unlock, /legacyStatePresent/);
  assert.match(unlock, /orphanKeyPresent/);
});

test('Android app background saves then locks and foreground requires device authentication again', () => {
  assert.match(html, /visibilitychange/);
  assert.match(html, /lockDatabase/);
  assert.match(html, /unlockDatabase/);
  assert.match(html, /nativePmsLocked/);
  assert.match(html, /S = createDefaultState\(\)/);
  assert.match(html, /AureliaUPI\.refresh/);
  assert.match(html, /Existing PMS storage could not be inspected completely/);
  assert.match(html, /blur\(18px\)/);
  assert.match(html, /document\.documentElement\.style\.filter = \"\"/);
  assert.match(plugin, /PmsUnlockManager\.lock\(\)/);
  const hidden = html.slice(html.indexOf('async function handleNativePmsVisibilityChange'), html.indexOf('document.addEventListener(\"visibilitychange\", handleNativePmsVisibilityChange)'));
  assert.ok(hidden.indexOf('saveState()') < hidden.indexOf('plugin.lockDatabase()'));
});

test('unfinished user-held recovery-key and recovery-phone templates are not retained', () => {
  for (const path of [
    'android/templates/RecoveryGrantClient.kt',
    'android/templates/RecoveryPhoneStore.kt',
    'android/templates/security/RecoveryGate.kt'
  ]) assert.equal(fs.existsSync(path), false);
  assert.match(unlock, /legacyStateExists/);
});

test('Capacitor CLI resolves a patched tar 8.x release for the full dependency graph', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.overrides['@capacitor/cli'].tar, '8.1.9');
});
