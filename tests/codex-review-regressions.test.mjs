import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const plugin = readFileSync(new URL('../android/templates/CapacitorPmsStoragePlugin.java', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const runtimeWorkflow = readFileSync(new URL('../.github/workflows/sentry-runtime-apk.yml', import.meta.url), 'utf8');
const sourceMapWorkflow = readFileSync(new URL('../.github/workflows/sentry-sourcemaps.yml', import.meta.url), 'utf8');

test('restore rollback clears the closed repository reference before attempting to reopen the previous database', () => {
  const start = plugin.indexOf('static void restoreNativeBackup');
  const end = plugin.indexOf('private static String safeBackupError', start);
  const flow = plugin.slice(start, end);
  const clearReference = flow.indexOf('if (instance.repository == restoredRepository) instance.repository = null');
  const closeRepository = flow.indexOf('restoredRepository.close()', clearReference);
  const reopenRepository = flow.indexOf('if (instance.repository == null) instance.repository = new LocalPmsRepository(context)');
  assert.ok(start >= 0 && end > start);
  assert.ok(clearReference >= 0 && clearReference < closeRepository);
  assert.ok(reopenRepository > closeRepository);
});

test('a configured menu prevents a property currency change even before bookings or sales exist', () => {
  const predicate = html.match(/const hasPropertyHistory = ([^;]+);/)?.[1] || '';
  assert.match(predicate, /propertySetup\.hasPropertyOperationalHistory\(S\)/);
  assert.match(html, /selectedCountry !== String\(S\.settings\.countryCode/);
});

test('candidate Sentry runtime builds cannot access the Sentry upload credential', () => {
  assert.match(runtimeWorkflow, /feat\/first-launch-property-onboarding-20261203/);
  assert.doesNotMatch(runtimeWorkflow, /SENTRY_AUTH_TOKEN/);
});

test('Sentry source-map uploads run only from protected main using an environment-scoped secret', () => {
  assert.match(sourceMapWorkflow, /branches:\s*\n\s+- main/);
  assert.match(sourceMapWorkflow, /github\.ref == 'refs\/heads\/main' && github\.ref_protected/);
  assert.match(sourceMapWorkflow, /environment: aurelia-qualification/);
  assert.match(sourceMapWorkflow, /secrets\.AURELIA_SENTRY_AUTH_TOKEN/);
  assert.doesNotMatch(sourceMapWorkflow, /feat\/first-launch-property-onboarding-20261203/);
  assert.doesNotMatch(sourceMapWorkflow, /secrets\.SENTRY_AUTH_TOKEN/);
});
