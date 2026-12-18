import { scrubBreadcrumb, scrubSentryEvent } from './sentry-privacy.mjs';

const PUBLIC_DSN = /^https:\/\/[a-z0-9]+@[a-z0-9.-]+\/[0-9]+$/i;
const RELEASE_NAME = /^[A-Za-z0-9_.@+-]{1,200}$/;
const BLOCKED_INTEGRATION = /breadcrumb|session|replay|feedback|httpcontext|conversation|functiontostring|logenricher|tracing|browserprofiling|captureconsole/i;

export function normalizeSentryDsn(dsn) {
  const value = String(dsn || '').trim();
  if (!value) return '';
  if (!PUBLIC_DSN.test(value)) {
    throw new Error('Aurelia Sentry DSN must be an https public DSN with no query, fragment, or embedded secret.');
  }
  return value;
}

export function selectPrivacyIntegrations(integrations) {
  return integrations.filter(integration => !BLOCKED_INTEGRATION.test(String(integration?.name || '')));
}

export function createAureliaSentryOptions(config = {}) {
  const dsn = normalizeSentryDsn(config.dsn);
  if (!dsn) throw new Error('Aurelia Sentry options require a public DSN.');
  const release = String(config.release || '').trim();
  if (release && !RELEASE_NAME.test(release)) throw new Error('Aurelia Sentry release name is not valid.');
  const environment = String(config.environment || 'production').trim();
  if (!RELEASE_NAME.test(environment)) throw new Error('Aurelia Sentry environment name is not valid.');
  return {
    dsn,
    release: release || undefined,
    environment,
    sendDefaultPii: false,
    // Capacitor 4.6.0 does not forward enableNativeCrashHandling through FilterNativeOptions.
    // Disable native Sentry entirely so all captured events use the JavaScript beforeSend scrubber.
    enableNative: false,
    enableNativeCrashHandling: false,
    enableAutoSessionTracking: false,
    enableWatchdogTerminationTracking: false,
    enableCaptureFailedRequests: false,
    attachStacktrace: true,
    tracesSampleRate: 0,
    profilesSampleRate: 0,
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 0,
    tracePropagationTargets: [],
    maxBreadcrumbs: 20,
    maxValueLength: 250,
    normalizeDepth: 3,
    beforeSend(event) {
      try { return scrubSentryEvent(event); } catch { return null; }
    },
    beforeBreadcrumb(breadcrumb) {
      try { return scrubBreadcrumb(breadcrumb); } catch { return null; }
    },
    beforeSendTransaction() { return null; },
    beforeSendLog() { return null; }
  };
}

export function initAureliaSentry(Sentry, config = {}, createIntegrations) {
  if (!Sentry || typeof Sentry.init !== 'function') throw new TypeError('Sentry SDK init function is required.');
  if (!String(config.dsn || '').trim()) return { enabled: false, reason: 'missing-dsn' };
  const options = createAureliaSentryOptions(config);
  if (typeof createIntegrations === 'function') {
    const selected = selectPrivacyIntegrations(createIntegrations());
    if (selected.some(integration => BLOCKED_INTEGRATION.test(String(integration?.name || '')))) {
      throw new Error('Blocked Sentry integration survived privacy selection.');
    }
    options.defaultIntegrations = selected;
  }
  Sentry.init(options);
  return { enabled: true, options };
}

export function readSentryMetaConfig(document) {
  const read = name => {
    const element = document?.querySelector?.('meta[name="' + name + '"]');
    return String(element?.getAttribute?.('content') || '').trim();
  };
  return {
    dsn: read('aurelia-sentry-dsn'),
    release: read('aurelia-sentry-release'),
    environment: read('aurelia-sentry-environment') || 'production'
  };
}
