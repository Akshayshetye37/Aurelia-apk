import test from 'node:test';
import assert from 'node:assert/strict';
import { createAureliaSentryOptions } from '../src/observability/sentry-runtime.mjs';
import { scrubSentryEvent } from '../src/observability/sentry-privacy.mjs';

test('Sentry privacy filter redacts expanded guest, contact, identity and UPI field names', () => {
  const event = {
    type: 'error',
    message: 'A safe operational error',
    extra: {
      guestName: 'Aarav Deshmukh',
      guestPhoneNumber: '+91 98220 51204',
      guestEmailAddress: 'aarav@example.com',
      customerName: 'Meera Patil',
      phoneNumber: '9876543210',
      emailAddress: 'meera@example.com',
      upiVpa: 'meera@okaxis',
      governmentIdNumber: '123456789012',
      aadhaarNumber: '1234 5678 9012',
      passportNumber: 'P1234567'
    }
  };

  const scrubbed = scrubSentryEvent(event);
  assert.ok(scrubbed, 'safe error context should remain reportable after redaction');
  const serialized = JSON.stringify(scrubbed);
  for (const forbidden of [
    'Aarav Deshmukh', '+91 98220 51204', 'aarav@example.com',
    'Meera Patil', '9876543210', 'meera@example.com', 'meera@okaxis',
    '123456789012', '1234 5678 9012', 'P1234567'
  ]) {
    assert.equal(serialized.includes(forbidden), false, forbidden);
  }
  assert.equal(scrubbed.extra.guestName, '[Filtered]');
  assert.equal(scrubbed.extra.guestPhoneNumber, '[Filtered]');
  assert.equal(scrubbed.extra.guestEmailAddress, '[Filtered]');
  assert.equal(scrubbed.extra.upiVpa, '[Filtered]');
});

test('native crash capture is disabled because JavaScript beforeSend cannot scrub native crash events', () => {
  const options = createAureliaSentryOptions({
    dsn: 'https://abc123@o123.ingest.sentry.io/456',
    release: 'aurelia-pms@test',
    environment: 'production'
  });
  assert.equal(options.enableNative, true, 'native transport remains available for sanitized JavaScript events');
  assert.equal(options.enableNativeCrashHandling, false);
});
