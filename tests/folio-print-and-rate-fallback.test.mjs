import test from 'node:test';
import assert from 'node:assert/strict';
import * as folioModel from '../src/folios/folio-document-model.mjs';
import { buildPaymentReceiptSnapshot } from '../src/folios/folio-document-model.mjs';
import { readFile } from 'node:fs/promises';

test('payment receipt snapshot represents one unreversed transaction and cumulative folio position', () => {
  const snapshot = buildPaymentReceiptSnapshot({
    booking: { id: 9, g: 'Guest', room: '102', in: 100, out: 102 },
    payment: { a: 1500, m: 'Aurelia UPI', r: 'UTR12345678', at: '2026-12-02T09:00:00.000Z' },
    paymentIndex: 1,
    payments: [
      { a: 500, m: 'Cash', at: '2026-12-01T09:00:00.000Z' },
      { a: 1500, m: 'Aurelia UPI', r: 'UTR12345678', at: '2026-12-02T09:00:00.000Z' },
      { a: 700, m: 'Bank', reversedAt: '2026-12-02T10:00:00.000Z' }
    ],
    folioTotal: 3000,
    property: { name: 'Aurelia Retreat', address: 'Coastal Road', phone: '+911234567890' }
  });
  assert.equal(snapshot.receiptNumber, 'RCP-9-0002');
  assert.equal(snapshot.amountReceived, 1500);
  assert.equal(snapshot.paidToDate, 2000);
  assert.equal(snapshot.balanceAfterPayment, 1000);
  assert.equal(snapshot.paymentReference, 'UTR12345678');
  assert.equal(snapshot.property.name, 'Aurelia Retreat');
});

test('reversed payments and mismatched transaction selections cannot produce a receipt', () => {
  assert.throws(() => buildPaymentReceiptSnapshot({
    booking: { id: 9 }, payment: { a: 1500, reversedAt: '2026-12-02T10:00:00Z' },
    paymentIndex: 0, payments: [{ a: 1500, reversedAt: '2026-12-02T10:00:00Z' }], folioTotal: 2000
  }), /reversed/);
  assert.throws(() => buildPaymentReceiptSnapshot({
    booking: { id: 9 }, payment: { a: 1500 }, paymentIndex: 1,
    payments: [{ a: 1500 }], folioTotal: 2000
  }), /does not match/);
});

test('receipt model rejects a reversed source row even if caller passes a non-reversed copy', () => {
  assert.throws(() => buildPaymentReceiptSnapshot({
    booking: { id: 11 }, payment: { a: 100, m: 'Cash' }, paymentIndex: 0,
    payments: [{ a: 100, m: 'Cash', reversedAt: '2026-12-02T11:00:00Z' }],
    folioTotal: 100
  }), /reversed/);
});

test('payment receipt remains printable when historical folio total is unresolved without inventing a balance', () => {
  const snapshot = buildPaymentReceiptSnapshot({
    booking: { id: 10, g: 'Guest', room: 'A1' },
    payment: { a: 250, m: 'Cash', at: '2026-12-02T10:00:00Z' },
    paymentIndex: 0, payments: [{ a: 250, m: 'Cash', at: '2026-12-02T10:00:00Z' }],
    folioTotal: null
  });
  assert.equal(snapshot.amountReceived, 250);
  assert.equal(snapshot.folioTotal, null);
  assert.equal(snapshot.balanceAfterPayment, null);
});

test('legacy room rates require explicit operator evidence; current room tariffs are never substituted', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /const bookingRateIsVerified = booking =>/);
  assert.match(html, /This booking has no saved nightly rate\. Enter the original agreed rate from booking evidence/);
  assert.match(html, /sourceNote\.length < 8/);
  assert.match(html, /legacyRateSourceNote = sourceNote/);
  assert.doesNotMatch(html, /ensureBookingRateFromRoom/);
  assert.doesNotMatch(html, /resolveRoomRateSnapshot/);
  assert.match(html, /function openCheckoutPage\(bookingId\)[\s\S]*?bookingRateIsVerified\(b\)/);
  assert.match(html, /async function recordCheckoutPayment\(bookingId\)[\s\S]*?bookingRateIsVerified\(b\)/);
  assert.match(html, /async function openInvoiceModal\(id\)[\s\S]*?bookingRateIsVerified\(b\)/);
  assert.match(html, /async function openManualFolioPaymentModal\(bookingId\)[\s\S]*?bookingRateIsVerified\(b\)/);
  const upiFolio = html.slice(html.indexOf("window.openAureliaUpiForFolio = async function"), html.indexOf("window.openAureliaUpiForDining = async function"));
  assert.match(upiFolio, /linkedGroup\.every\(bookingRateIsVerified\)/);
});

test('the folio document model does not expose the rejected tariff-substitution helper', () => {
  assert.equal('resolveRoomRateSnapshot' in folioModel, false);
});

test('invoice and receipt printing dispatch through the Android native print bridge with browser fallback', async () => {
  const [html, android] = await Promise.all([
    readFile(new URL('../index.html', import.meta.url), 'utf8'),
    readFile(new URL('../scripts/patch-android.js', import.meta.url), 'utf8')
  ]);
  assert.match(html, /type: "printInvoice"/);
  assert.match(html, /@page\{size:auto;margin:0\}/);
  assert.match(html, /plugin\.postMessage\(/);
  assert.match(html, /window\.aureliaNativePrintResult/);
  assert.match(html, /catch \(_\) \{ cleanup\(\); toast\("The print dialog could not be opened\."\); \}/);
  assert.match(android, /printHtmlDocument\(html, title, paperWidthMm, requestId\)/);
  assert.match(android, /createPrintDocumentAdapter\(safeTitle\)/);
  assert.match(android, /AURELIA_80MM_ROLL/);
  assert.match(android, /AURELIA_58MM_ROLL/);
  assert.match(android, /setBlockNetworkLoads\(true\)/);
});

test('folio payments expose transaction-specific branded thermal receipts and hide reversed transactions', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /data-action="payment-receipt"/);
  assert.match(html, /async function openPaymentReceiptModal/);
  assert.match(html, /buildPaymentReceiptSnapshot/);
  assert.match(html, /PAYMENT RECEIPT/);
  assert.match(html, /Amount received/);
  assert.match(html, /Balance after payment/);
  assert.match(html, /data-paper-width-mm="80"/);
  assert.match(html, /data-action="thermal-width" data-w="w58"/);
  assert.match(html, /const isPaymentReversed = p =>/);
  assert.match(html, /isPaymentReversed\(pay\)/);
});

test('Settings no longer advertises the disabled portable JSON download action', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /data-action="backup-download"/);
  assert.match(html, /Encrypted backups are stored automatically/);
});
