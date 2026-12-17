import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const java = readFileSync(new URL('../android/templates/CapacitorPmsStoragePlugin.java', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('Android authentication failures persist only closed-set codes and categories, never prompt messages', () => {
  const mapping = java.slice(java.indexOf('private static String[] authenticationFailure'), java.indexOf('private static String transactionPacketSummary'));
  for (const [code, category, jsCode] of [
    [10, 'user-cancelled', 'PMS_DEVICE_AUTH_USER_CANCELLED'],
    [13, 'user-cancelled', 'PMS_DEVICE_AUTH_USER_CANCELLED'],
    [5, 'system-cancelled', 'PMS_DEVICE_AUTH_SYSTEM_CANCELLED'],
    [7, 'temporary-lockout', 'PMS_DEVICE_AUTH_LOCKOUT'],
    [9, 'permanent-lockout', 'PMS_DEVICE_AUTH_LOCKOUT_PERMANENT'],
    [1, 'unavailable', 'PMS_DEVICE_AUTH_UNAVAILABLE'],
    [11, 'unavailable', 'PMS_DEVICE_AUTH_UNAVAILABLE'],
    [12, 'unavailable', 'PMS_DEVICE_AUTH_UNAVAILABLE'],
    [14, 'unavailable', 'PMS_DEVICE_AUTH_UNAVAILABLE'],
    [3, 'timeout', 'PMS_DEVICE_AUTH_TIMEOUT']
  ]) {
    assert.match(mapping, new RegExp('case ' + code + ':'));
    assert.ok(mapping.includes('"' + category + '"'));
    assert.ok(mapping.includes('"' + jsCode + '"'));
  }
  assert.match(mapping, /default: return new String\[\] \[?\]?\s*\{/);
  for (const stage of ['device-auth-prompt', 'legacy-biometric-prompt']) {
    const stageIndex = java.indexOf('saveStorageDiagnostic("' + stage + '"');
    assert.notEqual(stageIndex, -1, stage + ' must persist a diagnostic');
    const callbackStart = java.lastIndexOf('@Override public void onAuthenticationError', stageIndex);
    const callbackEnd = java.indexOf('@Override public void onAuthenticationFailed()', stageIndex);
    assert.ok(callbackStart >= 0 && callbackEnd > stageIndex);
    const callback = java.slice(callbackStart, callbackEnd);
    assert.match(callback, /authenticationFailure\(code\)/);
    assert.match(callback, /authErrorCode=" \+ code \+ ";category=" \+ failure\[0\]/);
    assert.doesNotMatch(callback, /saveStorageDiagnostic\\([^;]*message|append\\([^)]*message|Log\\.[^(]+\\([^)]*message/);
  }
  assert.match(java, /saveStorageDiagnostic\("device-auth-host", "category=fragment-activity-unavailable/);
});

test('Local Mode does not mutate the workspace or dispatch photo backup before secure startup', () => {
  const start = html.indexOf('if (act === "choose-local-mode")');
  const end = html.indexOf('if (act === "google-sign-in")', start);
  assert.ok(start >= 0 && end > start);
  const handler = html.slice(start, end);
  assert.match(handler, /completeAccessGate\("local"\)/);
  assert.doesNotMatch(handler, /backupAllPhotosLocal/);
  assert.doesNotMatch(handler, /S\.deviceBackup\s*=/);
  assert.match(handler, /Android must still unlock encrypted storage/);
  const readyHandler = html.slice(html.indexOf('pmsStorageReady.then(async ready'), html.indexOf('}).catch(bootUiError', html.indexOf('pmsStorageReady.then(async ready')));
  assert.match(readyHandler, /nativeStorageActive && nativeActionsAvailable\(\)/);
  assert.equal((readyHandler.match(/backupAllPhotosLocal/g) || []).length, 1);
});

test('Native startup records each security boundary and retry preserves the actual failure stage and code', () => {
  const prepareStart = html.indexOf('async function prepareNativeWorkspace()');
  const prepareEnd = html.indexOf('async function migrateNativeWorkspace()', prepareStart);
  const prepare = html.slice(prepareStart, prepareEnd);
  for (const stage of ['android device authentication', 'sqlcipher initialization', 'canonical workspace verification']) {
    assert.ok(prepare.includes('startupFailureStage = "' + stage + '"'), stage);
  }
  const loadStart = html.indexOf('async function loadState()');
  const loadEnd = html.indexOf('async function ', loadStart + 20);
  const load = html.slice(loadStart, loadEnd);
  assert.match(load, /NATIVE_SQLCIPHER — " \+ startupFailureStage \+ " failed/);
  assert.match(load, /describeNativeError\(nativeError/);
  const retryStart = html.indexOf('async function retryNativeSecureStartup()');
  const retryEnd = html.indexOf('function renderAccessGate(', retryStart);
  const retry = html.slice(retryStart, retryEnd);
  assert.match(retry, /const retryMessage = persistenceMessage \|\|/);
  assert.match(retry, /startupFailureStage \+ " failed/);
  assert.match(retry, /nativeAuthRecoveryGuidance\(error\?\.code\)/);
  assert.doesNotMatch(retry, /NATIVE_SQLCIPHER RETRY FAILED/);
});
