import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveRoomRateSnapshot, buildPaymentReceiptSnapshot } from '../src/folios/folio-document-model.mjs';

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
