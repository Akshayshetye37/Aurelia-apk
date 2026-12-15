import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAureliaSentryOptions, initAureliaSentry, normalizeSentryDsn, readSentryMetaConfig, selectPrivacyIntegrations } from '../src/observability/sentry-runtime.mjs';
import { scrubBreadcrumb, scrubSentryEvent } from '../src/observability/sentry-privacy.mjs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const entry = readFileSync(new URL('../scripts/sentry-browser-entry.mjs', import.meta.url), 'utf8');
const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test('Sentry SDK is pinned and initialized only from the Capacitor package', () => {
  assert.equal(manifest.dependencies['@sentry/capacitor'], '4.6.0');
  assert.equal(manifest.dependencies['@sentry/browser'], '10.76.2');
  assert.equal(manifest.devDependencies['@sentry/cli'], '4.8.0');
  assert.match(entry, /from '@sentry\/capacitor'/);
  assert.match(entry, /initAureliaSentry\(Sentry, config, privacyIntegrations\)/);
  assert.match(entry, /globalHandlersIntegration\(/);
  assert.doesNotMatch(entry, /replayIntegration\(|breadcrumbsIntegration\(|browserTracingIntegration\(|browserSessionIntegration\(|httpContextIntegration\(/);
  assert.doesNotMatch(html, /ingest\.sentry\.io|sentry\.io\/[0-9]/);
  assert.match(html, /<meta name="aurelia-sentry-dsn" content="">/);
  assert.match(html, /<script src="\.\/assets\/aurelia-sentry\.js"><\/script>/);
});

test('public DSN validation fails closed and never accepts secrets in the URL', () => {
  assert.equal(normalizeSentryDsn(''), '');
  assert.equal(normalizeSentryDsn('  https://abc123@o123.ingest.sentry.io/456  '), 'https://abc123@o123.ingest.sentry.io/456');
  for (const invalid of [
    'http://abc123@o123.ingest.sentry.io/456',
    'https://user:secret@o123.ingest.sentry.io/456',
    'https://abc123@o123.ingest.sentry.io/456?x=1',
    'https://abc123@o123.ingest.sentry.io/456#frag',
    'abc123'
  ]) {
    assert.throws(() => normalizeSentryDsn(invalid), /https public DSN/);
  }
});

test('initialization is disabled without a DSN and refuses replay or tracing when enabled', () => {
  const calls = [];
  const sentry = { init(options) { calls.push(options); } };
  assert.deepEqual(initAureliaSentry(sentry, { dsn: '' }), { enabled: false, reason: 'missing-dsn' });
  assert.equal(calls.length, 0);
  const created = [{ name: 'GlobalHandlers' }, { name: 'Replay' }, { name: 'Breadcrumbs' }, { name: 'BrowserSession' }];
  assert.deepEqual(selectPrivacyIntegrations(created).map(item => item.name), ['GlobalHandlers']);
  const started = initAureliaSentry(sentry, {
    dsn: 'https://abc123@o123.ingest.sentry.io/456',
    release: 'aurelia-pms@abc',
    environment: 'production'
  }, () => [{ name: 'GlobalHandlers' }, { name: 'DeviceContext' }, { name: 'Replay' }]);
  assert.equal(started.enabled, true);
  assert.equal(calls.length, 1);
  const options = calls[0];
  assert.equal(options.sendDefaultPii, false);
  assert.equal(options.enableNative, false, 'privacy mode uses only the JavaScript transport and scrubber');
  assert.equal(options.enableCaptureFailedRequests, false);
  assert.equal(options.enableAutoSessionTracking, false);
  assert.equal(options.tracesSampleRate, 0);
  assert.equal(options.replaysSessionSampleRate, 0);
  assert.equal(options.replaysOnErrorSampleRate, 0);
  assert.deepEqual(options.tracePropagationTargets, []);
  assert.deepEqual(options.defaultIntegrations.map(item => item.name), ['GlobalHandlers', 'DeviceContext']);
  assert.equal(options.beforeSendTransaction(), null);
  assert.equal(options.beforeSendLog(), null);
  assert.equal(createAureliaSentryOptions({ dsn: options.dsn }).beforeSendTransaction(), null);
});

test('sensitive guest, identity, payment and secret data is removed before an event can be sent', () => {
  const photo = 'data:image/jpeg;base64,' + 'aGVsbG8gd29ybGQ'.repeat(8);
  const event = {
    message: 'Folio save failed for Aarav Deshmukh',
    type: 'error',
    user: { id: 'guest-1', email: 'aarav@example.com', username: 'Aarav Deshmukh', ip_address: '203.0.113.8' },
    request: {
      url: 'https://localhost/folio?guest=Aarav%20Deshmukh&phone=9822051204',
      headers: { Authorization: 'Bearer abcdefghijklmnop' },
      cookies: { session: 'keystore-secret' },
      data: { n: 'Aarav Deshmukh', upi: 'shop@okaxis' },
      query_string: 'guest=Aarav'
    },
    extra: {
      guest: { n: 'Aarav Deshmukh', ph: '+91 98220 51204', em: 'aarav@example.com', idt: 'Aadhaar', idn: '1234 5678 9012', imgKey: photo },
      pan: 'ABCDE1234F',
      token: 'super-secret-token',
      paymentRef: 'UTR433199012233'
    },
    breadcrumbs: [
      { category: 'ui.click', message: 'Preview ID photo for Aarav Deshmukh' },
      { category: 'navigation', message: 'opened https://localhost/guests?phone=9822051204', data: { url: 'https://localhost/guests?em=aarav@example.com' } }
    ],
    exception: { values: [{ type: 'Error', value: 'Could not save Aarav Deshmukh aarav@example.com shop@okaxis' }] }
  };
  const scrubbed = scrubSentryEvent(event);
  assert.ok(scrubbed, 'a non-sensitive error must still be deliverable after redaction');
  const serialized = JSON.stringify(scrubbed);
  assert.equal(scrubbed.user, undefined);
  assert.equal(scrubbed.request.headers, undefined);
  assert.equal(scrubbed.request.cookies, undefined);
  assert.equal(scrubbed.request.data, undefined);
  assert.equal(scrubbed.request.query_string, undefined);
  assert.equal(scrubbed.request.url, 'https://localhost/folio');
  assert.equal(scrubbed.exception.values[0].type, 'Error');
  for (const forbidden of ['Aarav Deshmukh', 'aarav@example.com', '98220', '9822051204', '1234 5678 9012', 'ABCDE1234F', 'shop@okaxis', 'Bearer', 'super-secret-token', 'UTR433199012233', 'data:image', 'keystore-secret', 'guest=']) {
    assert.equal(serialized.includes(forbidden), false, forbidden);
  }
  assert.match(scrubbed.message, /Folio save failed/);
  assert.equal(scrubBreadcrumb({ category: 'ui.click', message: 'Aarav Deshmukh' }), null);
  assert.equal(scrubSentryEvent({ type: 'transaction', transaction: 'folio' }), null);
});

test('events that still contain high-confidence secrets after scrubbing are dropped', () => {
  const hostile = { message: 'safe', extra: { note: 'aarav@example.com' } };
  const scrubbed = scrubSentryEvent(hostile);
  assert.ok(scrubbed);
  assert.doesNotMatch(JSON.stringify(scrubbed), /aarav@example.com/);
  assert.equal(scrubSentryEvent(null), null);
});

test('runtime metadata is read from empty local meta tags and not from a remote script', () => {
  const document = { querySelector: selector => ({ getAttribute: () => selector.includes('dsn') ? '' : 'production' }) };
  assert.equal(readSentryMetaConfig(document).dsn, '');
  assert.match(html, /script-src 'self'/);
  assert.doesNotMatch(html, /browser\.sentry-cdn\.com|@sentry\/replay/);
});
