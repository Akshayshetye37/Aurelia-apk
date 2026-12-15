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

test('native Sentry is disabled because Capacitor 4.6.0 does not forward the native crash filter', () => {
  const options = createAureliaSentryOptions({
    dsn: 'https://abc123@o123.ingest.sentry.io/456',
    release: 'aurelia-pms@test',
    environment: 'production'
  });
  assert.equal(options.enableNative, false, 'all events must use the JavaScript transport and beforeSend scrubber');
  assert.equal(options.enableNativeCrashHandling, false);
});

test('unstructured guest names in free-text messages and breadcrumbs are removed', () => {
  const scrubbed = scrubSentryEvent({
    type: 'error',
    message: 'Could not save guest John Smith',
    exception: { values: [{ type: 'Error', value: 'Booking failed for John Smith' }] },
    breadcrumbs: [{ category: 'navigation', message: 'Opened profile for John Smith' }]
  });
  assert.ok(scrubbed);
  const serialized = JSON.stringify(scrubbed);
  assert.equal(serialized.includes('John Smith'), false);
  assert.equal(scrubbed.message, '[Filtered]');
  assert.equal(scrubbed.exception.values[0].value, '[Filtered]');
  assert.equal(scrubbed.breadcrumbs[0].message, '[Filtered]');
});
