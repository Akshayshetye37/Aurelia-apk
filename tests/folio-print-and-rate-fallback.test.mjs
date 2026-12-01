import test from 'node:test';
import assert from 'node:assert/strict';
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

test('legacy booking rate is snapshotted from configured room tariff before folio operations', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /function openLegacyRateReviewModal\(bookingId\)/);
  assert.match(html, /resolveRoomRateSnapshot\(booking, getRoom\(booking\.room\)\)/);
  assert.match(html, /Verification source \/ reference/);
  assert.match(html, /async function saveLegacyRateReview\(bookingId\)/);
  assert.match(html, /sourceNote\.length < 8/);
  assert.match(html, /legacyRateVerifiedBy = "LOCAL_OPERATOR"/);
  assert.match(html, /persistOrRollback\(previousState/);
  assert.match(html, /Legacy booking rate recovered from configured room tariff/);
  assert.match(html, /function openCheckoutModal[\s\S]*?bookingRateIsVerified\(b\)/);
  assert.match(html, /function openInvoiceModal[\s\S]*?bookingRateIsVerified\(b\)/);
  assert.match(html, /function openManualFolioPaymentModal[\s\S]*?bookingRateIsVerified\(b\)/);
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
  assert.match(html, /pay\.reversedAt \|\| pay\.reversed === true \? "" :/);
});

test('Settings no longer advertises the disabled portable JSON download action', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /data-action="backup-download"/);
  assert.match(html, /Portable browser JSON export is disabled/);
});


test('room tariff recovery snapshots a valid configured rate once and refuses invalid tariffs', async () => {
  const { resolveRoomRateSnapshot } = await import('../src/folios/folio-document-model.mjs');
  const recovered = resolveRoomRateSnapshot({ roomRate: null, legacyRateReviewRequired: true }, { r: 4800 });
  assert.equal(recovered.roomRate, 4800);
  assert.equal(recovered.legacyRateReviewRequired, false);
  assert.equal(recovered.legacyRateRecoveredFromRoomRate, true);
  assert.match(recovered.legacyRateSourceNote, /configured room tariff/i);
  assert.equal(resolveRoomRateSnapshot({ roomRate: 1500 }, { r: 4800 }), null);
  assert.equal(resolveRoomRateSnapshot({ roomRate: null }, { r: 0 }), null);
  assert.equal(resolveRoomRateSnapshot({ roomRate: null }, null), null);
});
