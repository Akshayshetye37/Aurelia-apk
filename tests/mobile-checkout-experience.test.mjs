import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = async path => readFile(new URL(path, import.meta.url), 'utf8');

test('mobile folio checkout uses only the tracked UPI collection handoff', async () => {
  const html = await read('../index.html');
  const checkout = html.slice(html.indexOf('function renderCheckoutView()'), html.indexOf('async function recordCheckoutPayment'));
  assert.match(html, /VIEWS\.checkout = renderCheckoutView/);
  assert.doesNotMatch(checkout, /upiIntentAction|buildUpiUri/);
  assert.match(checkout, /Create a tracked Aurelia UPI request to generate the guest QR/);
  assert.match(checkout, /data-action="checkout-record-payment"/);
  assert.match(checkout, /data-action="checkout-finish"/);
  assert.match(checkout, /data-action="invoice"/);
  assert.match(checkout, /data-action="thermal-folio"/);
  assert.match(html, /window\.openAureliaUpiForFolio\(b\.id, amount\)/);
  const folioAction = html.slice(html.indexOf('window.openAureliaUpiForFolio = async function'), html.indexOf('window.openAureliaUpiForDining = async function'));
  assert.match(folioAction, /upi\.openCollection\(/);
  assert.match(html, /\.co-pay\[data-method="upi"\] \.co-upi\{display:block\}/);
  assert.ok(html.includes('.co-pay[data-method="cash"] .co-upi'));
  assert.ok(html.includes('.co-pay[data-method="bank"] .co-upi'));
});

test('checkout blocks tracked UPI requests, payments and charge adjustments until the original room rate is verified', async () => {
  const html = await read('../index.html');
  const checkout = html.slice(html.indexOf('function renderCheckoutView()'), html.indexOf('async function recordCheckoutPayment'));
  assert.doesNotMatch(checkout, /buildUpiUri|upiIntentAction/);
  assert.match(checkout, /Create a tracked Aurelia UPI request/);
  assert.match(checkout, /Payment is blocked until the original room rate is verified/);
  assert.match(checkout, /const adjust = done \|\| !verified/);
  assert.match(html, /if \(!bookingRateIsVerified\(b\)\) \{ toast\("Verify the original historical room rate using booking evidence/);
});

test('arrivals, in-house stays and departures expose tap-to-WhatsApp phone actions', async () => {
  const html = await read('../index.html');
  const homeStart = html.indexOf('Arriving Today');
  const staysStart = html.indexOf('stays() {');
  const staysEnd = html.indexOf('dining() {', staysStart);
  const stays = html.slice(staysStart, staysEnd);
  assert.match(html.slice(homeStart, staysStart), /data-action="guest-whatsapp"/);
  assert.match(stays, /statusMap = \{ in:.*res:.*done:/);
  assert.match(stays, /const guestPhone = g\?\.ph \|\| b\.ph \|\| b\.phone \|\| ""/);
  assert.match(stays, /data-action="guest-whatsapp" data-phone="\$\{esc\(guestPhone\)\}"/);
  assert.match(stays, /href="tel:\$\{esc\(guestPhone\.replace/);
});

test('guest terms are included in advance-payment invoices, folio thermal receipts and payment receipts', async () => {
  const html = await read('../index.html');
  const invoiceRenderer = await read('../src/folios/luxury-tax-invoice.mjs');
  const invoice = html.slice(html.indexOf('async function openInvoiceModal'), html.indexOf('function thermalTermsBlock'));
  const thermal = html.slice(html.indexOf('function openThermalModal'), html.indexOf('async function openPaymentReceiptModal'));
  const paymentReceipt = html.slice(html.indexOf('async function openPaymentReceiptModal'), html.indexOf('function openExtendStayModal'));
  assert.match(html, /terms: String\(settings\.terms \|\| ""\)/);
  assert.match(invoiceRenderer, /Guest terms: \"\+esc\(p\.terms\)/);
  assert.match(thermal, /bookingId \? thermalTermsBlock\(\) : ""/);
  assert.match(paymentReceipt, /thermalTermsBlock\(\)/);
});

test('each folio invoice entry point has a thermal receipt action', async () => {
  const html = await read('../index.html');
  const invoiceButtons = html.match(/data-action="invoice"/g) || [];
  const thermalButtons = html.match(/data-action="thermal-folio"/g) || [];
  assert.ok(invoiceButtons.length >= 4);
  assert.ok(thermalButtons.length >= 4);
});

test('light theme uses the seaside palette and invoice layout is constrained to phone width', async () => {
  const html = await read('../index.html');
  const light = html.match(/body\[data-theme="light"\]\s*\{([\s\S]*?)\}/)?.[1] || '';
  assert.match(light, /--bg:#eef8f7/);
  assert.match(light, /--text:#164457/);
  assert.doesNotMatch(light, /--(?:bg|text):#(?:000|111|222|333|444|555|666|777)\b/i);
  assert.match(html, /\.invoice-paper\{width:100%;max-width:100%;min-width:0\}/);
  assert.match(html, /\.invoice-table\{width:100%;table-layout:fixed\}/);
  assert.match(html, /@media\(max-width:380px\)/);
});

test('local UPI and folio modules are required in the production web package', async () => {
  const [html, prepare] = await Promise.all([read('../index.html'), read('../scripts/prepare-web.js')]);
  assert.match(html, /import\("\.\/src\/folios\/folio-document-model\.mjs"\)/);
  assert.match(html, /script type="module" src="\.\/src\/aurelia-upi\/app\.mjs"/);
  assert.match(prepare, /copyDirectory\(path\.join\(root, 'src', 'folios'\)/);
  assert.match(prepare, /path\.join\(sourceModules, 'folios', 'folio-document-model\.mjs'\)/);
  assert.match(prepare, /path\.join\(outputDir, 'src', 'aurelia-upi', 'app\.mjs'\)/);
});

test('printer setup wires paired Bluetooth ESC/POS printing and retains Android Print Service fallback', async () => {
  const html = await read('../index.html');
  assert.match(html, /Android Bluetooth settings/);
  assert.match(html, /Configure Bluetooth printer/);
  assert.match(html, /data-action="printer-configure-bt"/);
  assert.match(html, /data-action="bluetooth-print-thermal"/);
  assert.match(html, /Android Print Service remains available/);
  assert.match(html, /BLUETOOTH_CONNECT/);
  assert.match(html, /data-action="printer-test"/);
});

test('folio charge and discount actions read inputs from their own adjustment editor', async () => {
  const html = await read('../index.html');
  const checkout = html.slice(html.indexOf('function renderCheckoutView()'), html.indexOf('async function recordCheckoutPayment'));
  const folioModal = html.slice(html.indexOf('async function openFolioModal'), html.indexOf('function openExtendStayModal'));
  assert.match(folioModal, /data-folio-adjustment/);
  assert.match(checkout, /data-folio-adjustment/);
  for (const selector of ['data-folio-charge-label', 'data-folio-charge-amount', 'data-folio-discount-amount']) {
    assert.ok(folioModal.includes(selector), 'folio modal must render ' + selector);
    assert.ok(checkout.includes(selector), 'checkout must render ' + selector);
  }
  assert.doesNotMatch(html, /id="fol-ch-lbl"|id="fol-ch-amt"|id="fol-dc-amt"/);
  const chargeHandler = html.slice(html.indexOf('if (act === "folio-add-charge")'), html.indexOf('if (act === "folio-discount")'));
  const discountHandler = html.slice(html.indexOf('if (act === "folio-discount")'), html.indexOf('if (act === "extend-stay")'));
  for (const handler of [chargeHandler, discountHandler]) {
    assert.match(handler, /actEl\.closest\("\[data-folio-adjustment\]"\)/);
    assert.doesNotMatch(handler, /document\.getElementById\(/);
  }
  assert.match(chargeHandler, /adjustment\?\.querySelector\("\[data-folio-charge-label\]"\)/);
  assert.match(chargeHandler, /adjustment\?\.querySelector\("\[data-folio-charge-amount\]"\)/);
  assert.match(discountHandler, /adjustment\?\.querySelector\("\[data-folio-discount-amount\]"\)/);
});
