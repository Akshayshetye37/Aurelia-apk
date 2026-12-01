import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');

test('Android notification observer and notification-access bridge are absent', async () => {
  const patcher = await read('scripts/patch-android.js');
  const manifest = await read('scripts/android-manifest-security.cjs');
  const actions = await read('android/templates/AureliaNativeActionsPlugin.java');
  const storage = await read('android/templates/CapacitorPmsStoragePlugin.java');
  const repository = await read('android/templates/LocalPmsRepository.java');
  assert.doesNotMatch(patcher, /AURELIA_ENABLE_UPI_NOTIFICATION_OBSERVER|AureliaUPINotificationListener|NotificationListenerService|openNotificationAccessSettings/);
  assert.doesNotMatch(manifest, /configureUpiNotificationObserver|AureliaUPINotificationListener|NotificationListenerService/);
  assert.doesNotMatch(actions, /openNotificationAccessSettings|NotificationListenerService/);
  assert.doesNotMatch(storage, /getUpiObserverStatus|listUpiEvidence|updateUpiEvidence|AureliaUPINotificationListener/);
  assert.doesNotMatch(repository, /enqueueUpiEvidence|listUpiEvidence|updateUpiEvidence/);
});

test('payment announcements and TextToSpeech are removed without removing unrelated native actions', async () => {
  const actions = await read('android/templates/AureliaNativeActionsPlugin.java');
  assert.doesNotMatch(actions, /TextToSpeech|announcePayment|paymentAnnouncer/);
  assert.match(actions, /postMessage/);
  assert.match(actions, /printInvoice/);
  assert.match(actions, /shareText/);
});

test('manual bank evidence cannot match or post payments to guest folios', async () => {
  const app = await read('src/aurelia-upi/app.mjs');
  const domain = await read('src/aurelia-upi/domain.mjs');
  const html = await read('index.html');
  assert.match(app, /matchEvidenceToSessions/);
  assert.doesNotMatch(app, /matchEvidenceToFolios|applyNotificationFolioPayment|confirmFolioEvidence|announceMatchedPayment/);
  assert.doesNotMatch(domain, /matchEvidenceToFolios/);
  assert.doesNotMatch(html, /applyNotificationFolioPayment|hasNotificationFolioPayment|undoNotificationFolioPayment/);
});

test('legacy SQLCipher evidence rows are preserved without destructive migration', async () => {
  const repository = await read('android/templates/LocalPmsRepository.java');
  assert.match(repository, /CREATE TABLE(?: IF NOT EXISTS)? aurelia_upi_evidence/);
  assert.doesNotMatch(repository, /DROP TABLE[^\n]*aurelia_upi_evidence/);
});
