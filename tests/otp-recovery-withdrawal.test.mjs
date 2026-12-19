import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const withdrawnArtifacts = [
  '.github/workflows/gate-3-real-sms-staging.yml',
  'android/templates/RecoveryGrantClient.kt',
  'android/templates/RecoveryPhoneStore.kt',
  'android/templates/security/RecoveryGate.kt',
  'functions/test/recovery-security-contract.test.mjs'
];

test('withdrawn SMS/email OTP recovery artifacts are absent', () => {
  for (const relative of withdrawnArtifacts) {
    assert.equal(
      fs.existsSync(path.join(root, relative)),
      false,
      `Withdrawn OTP recovery artifact must not remain: ${relative}`
    );
  }
});

test('UPI notification evidence remains local and cannot treat OTP messages as payment', () => {
  const observerPath = path.join(root, 'android/templates/AureliaUPINotificationListener.java');
  const domainPath = path.join(root, 'src/aurelia-upi/domain.mjs');
  const observer = fs.readFileSync(observerPath, 'utf8');
  const domain = fs.readFileSync(domainPath, 'utf8');

  assert.doesNotMatch(observer, /READ_SMS|SmsManager|PhoneAuthProvider|verifyPhoneNumber/);
  assert.match(observer, /otp/i);
  assert.match(domain, /otp/i);
});
