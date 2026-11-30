import test from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const [patch, html, upiDomain, readme, settlement, repositorySettlement, safety, prepareWeb] = await Promise.all([
  read('../scripts/patch-android.js'),
  read('../index.html'),
  read('../src/aurelia-upi/domain.mjs'),
  read('../README.md'),
  read('../src/payments/settlement-service.mjs'),
  read('../src/payments/repository-settlement-service.mjs'),
  read('../src/payments/payment-safety-gate.mjs'),
  read('../scripts/prepare-web.js')
]);

test('Android packaging strips old gateway discovery and bind permission from existing manifests', () => {
  assert.match(patch, /paybridge/i);
  assert.match(patch, /BIND_PAY_BRIDGE/);
  assert.match(patch, /manifest = manifest/);
  assert.doesNotMatch(patch, /registerPlugin\(AureliaPayBridgePlugin\.class\)/);
  const templatesStart = patch.indexOf('const nativeTemplates = [');
  const templatesEnd = patch.indexOf('];', templatesStart);
  assert.ok(templatesStart >= 0 && templatesEnd > templatesStart);
  assert.doesNotMatch(patch.slice(templatesStart, templatesEnd), /PayBridge/);
});

test('Android rebuild removes stale generated gateway classes and keeps approved native plugins', () => {
  assert.match(patch, /retiredGatewayTemplates/);
  assert.match(patch, /fs\.unlinkSync\(generatedSource\)/);
  assert.match(patch, /registerPlugin\(CapacitorPmsStoragePlugin\.class\)/);
  assert.match(patch, /registerPlugin\(AureliaNativeActionsPlugin\.class\)/);
  assert.match(patch, /AureliaUPINotificationListener\.java/);
});

test('gateway companion-app templates are absent from the Aurelia PMS Android source', async () => {
  for (const path of [
    '../android/templates/AureliaPayBridgePlugin.java',
    '../android/templates/PayBridgeClient.java',
    '../android/templates/PayBridgeProtocol.java'
  ]) {
    await assert.rejects(access(new URL(path, import.meta.url)), { code: 'ENOENT' });
  }
});

test('payment collection excludes external gateways and retains only approved manual/direct methods', () => {
  assert.match(html, /providerGatewaysEnabled: false/);
  assert.doesNotMatch(html, /card gateway|online card gateway|card-acquiring gateway|provider gateway/i);
  assert.match(html, /enabledMethods: Object\.freeze\(\["AURELIA_UPI", "CASH", "BANK_TRANSFER"\]\)/);
  assert.match(html, /manualConfirmationRequired: true/);
  assert.match(html, /notificationEvidenceCanSettle: false/);
  assert.match(upiDomain, /enabledRails: Object\.freeze\(\["AURELIA_UPI"\]\)/);
  assert.match(upiDomain, /externalPaymentGateways: false/);
  assert.match(upiDomain, /manualVerified !== true/);
});

test('README makes gateway-provider exclusion and settlement rules explicit', () => {
  assert.match(readme, /Third-party payment gateway\/provider integrations are excluded from Aurelia PMS/);
  assert.match(readme, /A QR scan, UPI app return, customer claim, notification or device callback is not proof of settlement/);
  assert.doesNotMatch(readme, /Aurelia PayBridge|Aurelia Gateway|PayBridgeClient|AureliaPayBridgePlugin/);
});

test('provider-signed and automatic gateway settlement paths are removed', async () => {
  assert.match(settlement, /new Set\(\["manual", "staff_review", "reservation_advance"\]\)/);
  assert.doesNotMatch(settlement, /gateway|providerAccountId|providerTransactionId|isVerifiedBinding|source === "auto"/i);
  assert.doesNotMatch(repositorySettlement, /verified_gateway|Provider gateway settlement|trusted settlement projector/);
  assert.doesNotMatch(safety, /onlineGatewayPayments|payBridge|ccavenue|enabledProviders|assertOnlineGatewayAllowed|assertPayBridgeAllowed/);
  for (const path of [
    '../src/payments/settlement-authorization.mjs',
    '../src/payments/settlement-gate.mjs',
    '../src/payments/settlement-trust.mjs',
    '../src/storage/indexeddb-settlement-journal.mjs'
  ]) {
    await assert.rejects(access(new URL(path, import.meta.url)), { code: 'ENOENT' });
  }
});

test('web bundle packages only the remaining local payment modules', () => {
  assert.ok(prepareWeb.includes("'canonical.mjs'"));
  assert.ok(prepareWeb.includes("'payment-safety-gate.mjs'"));
  assert.ok(prepareWeb.includes("'settlement-service.mjs'"));
  assert.ok(prepareWeb.includes("'repository-settlement-service.mjs'"));
  assert.doesNotMatch(prepareWeb, /settlement-gate[.]mjs|settlement-authorization[.]mjs|settlement-trust[.]mjs|indexeddb-settlement-journal[.]mjs/);
});
