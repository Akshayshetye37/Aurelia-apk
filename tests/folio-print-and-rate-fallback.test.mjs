import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveRoomRateSnapshot, buildPaymentReceiptSnapshot } from '../src/folios/folio-document-model.mjs';
import { readFile } from 'node:fs/promises';

test('legacy booking resolves missing rate from configured room tariff without requiring manual entry', () => {
  const result = resolveRoomRateSnapshot(
    { id: 7, room: '102', roomRate: null, legacyRateReviewRequired: true },
    { n: '102', r: 4800, t: 'Courtyard Suite' },
    '2026-12-02T10:00:00.000Z'
  );
  assert.equal(result.roomRate, 4800);
  assert.equal(result.legacyRateReviewRequired, false);
  assert.equal(result.legacyRateVerifiedBy, 'ROOM_RATE_CONFIGURATION');
  assert.equal(result.legacyRateVerifiedAt, '2026-12-02T10:00:00.000Z');
  assert.match(result.legacyRateSourceNote, /Courtyard Suite/);
});

test('existing negotiated booking rate is immutable when the configured room tariff changes', () => {
  const booking = { id: 8, room: '102', roomRate: 3200, legacyRateReviewRequired: false };
  const result = resolveRoomRateSnapshot(booking, { n: '102', r: 4800, t: 'Courtyard Suite' });
  assert.equal(result.roomRate, 3200);
  assert.equal(result.legacyRateVerifiedBy, undefined);
});

test('missing, invalid or unavailable room tariffs remain unresolved instead of inventing a rate', () => {
  assert.equal(resolveRoomRateSnapshot({ roomRate: null }, { r: 0 }), null);
  assert.equal(resolveRoomRateSnapshot({ roomRate: null }, null), null);
  assert.equal(resolveRoomRateSnapshot({ roomRate: null }, { r: 'not-a-rate' }), null);
});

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

test('payment receipt remains printable when room-rate recovery is unavailable without inventing a folio balance', () => {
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

test('folio UI automatically resolves a missing booking rate before checkout, invoice and collection', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /import\("\.\/src\/folios\/folio-document-model\.mjs"\)/);
  assert.match(html, /async function ensureBookingRateFromRoom\(booking\)/);
  assert.match(html, /resolveRoomRateSnapshot\(booking, getRoom\(booking\.room\)\)/);
  assert.match(html, /async function openCheckoutModal[\s\S]*?ensureBookingRateFromRoom\(b\)/);
  assert.match(html, /async function openInvoiceModal[\s\S]*?ensureBookingRateFromRoom\(b\)/);
  assert.match(html, /async function openManualFolioPaymentModal[\s\S]*?ensureBookingRateFromRoom\(b\)/);
  assert.match(html, /Legacy booking rate recovered from room tariff/);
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
  assert.match(html, /minimumFractionDigits: 2, maximumFractionDigits: 2/);
  assert.match(html, /Balance after payment/);
  assert.match(html, /data-paper-width-mm="80"/);
  assert.match(html, /data-action="thermal-width" data-w="w58"/);
  assert.match(html, /pay\.reversedAt \? "" :/);
});

test('Settings no longer advertises the disabled portable JSON download action', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /data-action="backup-download"/);
  assert.match(html, /Portable browser JSON export is disabled/);
});
