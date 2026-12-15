import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
const exists = relative => fs.existsSync(path.join(root, relative));

const recovery = read('docs/GOOGLE-ACCOUNT-RECOVERY-ARCHITECTURE.md');
const lifecycle = read('docs/PROPERTY-LIFECYCLE-AND-RECOVERY-DECISIONS.md');
const security = read('docs/SECURITY.md');
const nativeUnlock = read('android/templates/PmsUnlockManager.java');
const backupKeyManager = read('android/templates/PmsBackupKeyManager.java');
const storagePlugin = read('android/templates/CapacitorPmsStoragePlugin.java');

test('legacy Firebase phone-grant recovery implementation is not shipped', () => {
  for (const file of [
    'functions/src/index.ts',
    'android/templates/RecoveryGrantClient.kt',
    'android/templates/RecoveryPhoneStore.kt',
    'android/templates/security/RecoveryGate.kt',
    'android/templates/FirebasePhoneIdentity.kt'
  ]) assert.equal(exists(file), false, `${file} must not reintroduce the retired recovery service`);
  assert.match(recovery, /older Firebase \\+ Cloud Run \\+ Cloud KMS prototype/);
  assert.match(recovery, /not approved for release/);
});

test('retired server-managed KMS backup envelope has no executable source or test path', () => {
  assert.equal(exists('src/security/backup-envelope.mjs'), false);
  assert.equal(exists('tests/backup-envelope.test.mjs'), false);
  for (const directory of ['src', 'android', 'scripts', 'index.html']) {
    const target = path.join(root, directory);
    if (!fs.existsSync(target)) continue;
    const files = fs.statSync(target).isDirectory()
      ? fs.readdirSync(target, { recursive: true }).filter(name => typeof name === 'string').map(name => path.join(directory, name))
      : [directory];
    for (const file of files) {
      if (!/\\.(?:mjs|js|java|kt|html)$/.test(file)) continue;
      const content = fs.readFileSync(path.join(root, file), 'utf8');
      assert.doesNotMatch(content, /createBackupKeyRecoveryClient|AURELIA_BACKUP_KEY_SERVICE_URL/,
        `retired KMS client reference found in ${file}`);
    }
  }
});

test('same-device database unlock remains device-bound and requires native device authentication', () => {
  assert.match(nativeUnlock, /AndroidKeyStore/);
  assert.match(nativeUnlock, /auth-per-use cipher/);
  assert.match(storagePlugin, /BiometricPrompt/);
  assert.match(nativeUnlock, /setUnlocked/);
  assert.doesNotMatch(nativeUnlock, /unlockWithRecovery|recoveryCode|Firebase|CloudKms/i);
  assert.match(backupKeyManager, /AndroidKeyStore/);
  assert.match(backupKeyManager, /plaintext keyset fallback is prohibited/);
});

test('lost-device Block Store recovery remains explicitly unimplemented and fails closed', () => {
  assert.match(recovery, /Selected no-Aurelia-server recovery direction: Google Block Store/);
  assert.match(recovery, /remains unimplemented and unqualified/);
  assert.match(recovery, /If Block Store E2EE is unavailable or the key is missing, fail closed/);
  assert.match(recovery, /Do not create a new key and imply old backups remain usable/);
  assert.match(lifecycle, /lost-original-device recovery/);
  assert.match(security, /not a portable replacement-device backup/);
});

test('Google identity and provider credentials are not used as database-key derivation material', () => {
  const combined = [recovery, lifecycle, security].join('\\n');
  assert.match(combined, /Google token|Google UID|email|ID token/i);
  assert.match(combined, /not a key-derivation input|Never derive it from Google UID/i);
});
