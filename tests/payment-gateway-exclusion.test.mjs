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

test('Android packaging retains exact-package discovery and the PayBridge bind permission', () => {
  assert.match(patch, /com\.aurelia\.paybridge/);
  assert.match(patch, /BIND_PAY_BRIDGE/);
  assert.match(patch, /registerPlugin\(AureliaPayBridgePlugin\.class\)/);
  const templatesStart = patch.indexOf('const nativeTemplates = [');
  const templatesEnd = patch.indexOf('];', templatesStart);
  assert.ok(templatesStart >= 0 && templatesEnd > templatesStart);
  assert.match(patch.slice(templatesStart, templatesEnd), /PayBridgeProtocol\.java/);
  assert.match(patch.slice(templatesStart, templatesEnd), /PayBridgeClient\.java/);
  assert.match(patch.slice(templatesStart, templatesEnd), /AureliaPayBridgePlugin\.java/);
});

test('Android rebuild packages the PayBridge boundary alongside approved native plugins', () => {
  assert.match(patch, /registerPlugin\(CapacitorPmsStoragePlugin\.class\)/);
  assert.match(patch, /registerPlugin\(AureliaNativeActionsPlugin\.class\)/);
  assert.match(patch, /registerPlugin\(AureliaPayBridgePlugin\.class\)/);
  assert.doesNotMatch(patch, /AureliaUPINotificationListener\.java|NotificationListenerService|openNotificationAccessSettings/);
  assert.match(patch, /PayBridgeClient/);
  assert.match(patch, /PayBridgeProtocol/);
});

test('PayBridge exposes connection lifecycle only; payment operations remain unimplemented', async () => {
  const [plugin, client, protocol] = await Promise.all([
    read('../android/templates/AureliaPayBridgePlugin.java'),
    read('../android/templates/PayBridgeClient.java'),
    read('../android/templates/PayBridgeProtocol.java')
  ]);
  assert.match(plugin, /getStatus/);
  assert.match(plugin, /Approve & connect/);
  assert.match(client, /SIGNATURE_MATCH/);
  assert.match(client, /MSG_HANDSHAKE/);
  assert.match(client, /pendingNonce/);
  assert.match(client, /Unsupported capability/);
  assert.doesNotMatch(plugin, /createPayment|requestRefund|settlePayment/i);
  assert.doesNotMatch(client, /MSG_CREATE_PAYMENT|MSG_REQUEST_REFUND|settlePayment/i);
  assert.match(protocol, /Protocol v1 is intentionally limited to authenticated connection handshake/);
});

test('payment collection excludes external gateways and retains only approved manual/direct methods', () => {
  assert.match(html, /providerGatewaysEnabled: false/);
  assert.doesNotMatch(html, /card gateway|online card gateway|card-acquiring gateway|provider gateway/i);
  assert.match(html, /enabledMethods: Object\.freeze\(String\(S\.settings\?\.currencyCode \|\| "INR"\)/);
  assert.match(html, /manualConfirmationRequired: true/);
  assert.match(upiDomain, /automaticSettlement: false/);
  assert.match(upiDomain, /enabledRails: Object\.freeze\(\["AURELIA_UPI"\]\)/);
  assert.match(upiDomain, /externalPaymentGateways: false/);
  assert.match(upiDomain, /manualVerified !== true/);
});

test('README makes gateway-provider exclusion and settlement rules explicit', () => {
  assert.match(readme, /Aurelia PMS retains the native PayBridge client, protocol and Capacitor plugin/);
  assert.match(readme, /future Aurelia Gateway app is a separate product/);
  assert.match(readme, /A QR scan, UPI app return or customer claim is not proof of settlement/);
  assert.match(readme, /gateway-provider implementations, provider selection, SDKs, credentials, onboarding, checkout, webhooks and provider-specific settlement remain outside Aurelia PMS/);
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
