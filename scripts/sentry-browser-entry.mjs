import * as Sentry from '@sentry/capacitor';
import {
  browserApiErrorsIntegration,
  dedupeIntegration,
  eventFiltersIntegration,
  globalHandlersIntegration,
  linkedErrorsIntegration
} from '@sentry/browser';
import { initAureliaSentry, readSentryMetaConfig } from '../src/observability/sentry-runtime.mjs';

function privacyIntegrations() {
  return [
    Sentry.capacitorRewriteFramesIntegration(),
    Sentry.nativeReleaseIntegration(),
    Sentry.eventOriginIntegration(),
    Sentry.sdkInfoIntegration(),
    Sentry.deviceContextIntegration(),
    eventFiltersIntegration(),
    browserApiErrorsIntegration(),
    globalHandlersIntegration(),
    linkedErrorsIntegration(),
    dedupeIntegration()
  ];
}

const config = readSentryMetaConfig(globalThis.document);
if (config.dsn) initAureliaSentry(Sentry, config, privacyIntegrations);
