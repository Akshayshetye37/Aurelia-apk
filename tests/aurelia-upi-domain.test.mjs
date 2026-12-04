import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AURELIA_UPI_POLICY,
  SESSION_STATUS,
  parseMoneyToPaise,
  formatPaise,
  normalizeVpa,
  buildUpiIntent,
  createPaymentSession,
  transitionSession,
  enqueueSession,
  promoteNextSession,
  matchEvidenceToSessions,
  createRefundRecord,
  completeRefundRecord,
  markCustomerPaid
} from '../src/aurelia-upi/domain.mjs';

const base = {
  vpa: 'aurelia@okaxis',
  payeeName: 'Aurelia Homestay',
  amountPaise: 125050,
  reference: 'AUR-TEST-1001',
  createdAt: '2026-11-26T04:00:00.000Z',
  expiresAt: '2026-11-26T04:05:00.000Z',
  currency: 'INR',
  rail: 'AURELIA_UPI',
  kind: 'folio',
  bookingId: 'booking-test',
  guestName: 'Test Guest',
  status: SESSION_STATUS.ACTIVE
};

test('Aurelia UPI policy is direct, INR-only and has no external gateway', () => {
  assert.deepEqual(AURELIA_UPI_POLICY.enabledRails, ['AURELIA_UPI']);
  assert.equal(AURELIA_UPI_POLICY.externalPaymentGateways, false);
  assert.equal(AURELIA_UPI_POLICY.automaticSettlement, false);
  assert.equal(AURELIA_UPI_POLICY.currency, 'INR');
  assert.equal(AURELIA_UPI_POLICY.paymentWindowMs, 300000);
  assert.equal(AURELIA_UPI_POLICY.verificationWindowMs, 30000);
});

test('amount parsing uses integer paise and rejects ambiguous or zero values', () => {
  assert.equal(parseMoneyToPaise('1,250.50'), 125050);
  assert.equal(parseMoneyToPaise('₹75'), 7500);
  assert.equal(formatPaise(125050), '₹1,250.50');
  assert.throws(() => parseMoneyToPaise('0'));
  assert.throws(() => parseMoneyToPaise('1.999'));
  assert.throws(() => parseMoneyToPaise('1e3'));
});

test('VPA validation and UPI intent encode the exact INR amount', () => {
  assert.equal(normalizeVpa(' aurelia@okaxis '), 'aurelia@okaxis');
  assert.throws(() => normalizeVpa('not-a-vpa'));
  const uri = buildUpiIntent({
    vpa: 'aurelia@okaxis',
    payeeName: 'Aurelia Homestay',
    amountPaise: 125050,
    reference: 'AUR-TEST-1001'
  });
  const url = new URL(uri);
  assert.equal(url.protocol, 'upi:');
  assert.equal(url.searchParams.get('pa'), 'aurelia@okaxis');
  assert.equal(url.searchParams.get('am'), '1250.50');
  assert.equal(url.searchParams.get('cu'), 'INR');
  assert.equal(url.searchParams.get('tr'), 'AUR-TEST-1001');
});

test('sessions are queued FIFO per receiving VPA', () => {
  const first = createPaymentSession({ ...base, id: 'first' }, Date.parse(base.createdAt));
  const second = createPaymentSession({ ...base, id: 'second', reference: 'AUR-TEST-1002' }, Date.parse(base.createdAt) + 1000);
  const queued = enqueueSession([], first, { nowMs: Date.parse(base.createdAt) });
  const both = enqueueSession(queued, second, { nowMs: Date.parse(base.createdAt) + 1000 });
  assert.equal(both.find(x => x.id === 'first').status, 'ACTIVE');
  assert.equal(both.find(x => x.id === 'second').status, 'QUEUED');
  const promoted = promoteNextSession(
    both.map(x => x.id === 'first' ? { ...x, status: 'EXPIRED' } : x),
    'aurelia@okaxis',
    { nowMs: Date.parse(base.createdAt) + 120000 }
  );
  assert.equal(promoted.promoted.id, 'second');
  assert.equal(promoted.promoted.status, 'ACTIVE');
});

test('illegal state changes are rejected and notifications cannot confirm a payment', () => {
  const now = Date.parse(base.createdAt);
  const created = createPaymentSession({ ...base, id: 'guarded' }, now);
  const active = enqueueSession([], created, { nowMs: now })[0];
  const review = transitionSession(active, SESSION_STATUS.REVIEW_REQUIRED);
  assert.throws(() => transitionSession(review, SESSION_STATUS.CONFIRMED), /explicit operator verification/);
  assert.throws(() => transitionSession(review, SESSION_STATUS.CONFIRMED, { manualVerified: false }));
  const confirmed = transitionSession(review, SESSION_STATUS.CONFIRMED, {
    manualVerified: true,
    confirmedBy: 'LOCAL_OPERATOR'
  });
  assert.equal(confirmed.status, 'CONFIRMED');
  assert.equal(confirmed.manualVerified, true);
});

test('customer-paid signal starts a 30-second verification window but cannot settle', () => {
  const active = enqueueSession([], createPaymentSession({ ...base, id: 'timer' }, Date.parse(base.createdAt)), {
    nowMs: Date.parse(base.createdAt)
  })[0];
  const processing = markCustomerPaid(active, Date.parse(base.createdAt) + 1000, 30000);
  assert.equal(processing.status, SESSION_STATUS.PROCESSING);
  assert.equal(Date.parse(processing.verificationExpiresAt) - Date.parse(base.createdAt) - 1000, 30000);
  assert.throws(() => transitionSession(processing, SESSION_STATUS.CONFIRMED, { manualVerified: true }), /Illegal Aurelia UPI transition/);
  const review = transitionSession(processing, SESSION_STATUS.REVIEW_REQUIRED);
  const confirmed = transitionSession(review, SESSION_STATUS.CONFIRMED, { manualVerified: true });
  assert.equal(confirmed.status, SESSION_STATUS.CONFIRMED);
});

test('FIFO queue remains blocked while a customer payment claim is being verified', () => {
  const now = Date.parse(base.createdAt);
  const first = enqueueSession([], createPaymentSession({ ...base, id: 'timer-owner' }, now), { nowMs: now })[0];
  const processing = markCustomerPaid(first, now + 1000, 30000);
  const second = createPaymentSession({ ...base, id: 'timer-queued', reference: 'AUR-TEST-1003' }, now + 2000);
  const queued = enqueueSession([processing], second, { nowMs: now + 2000 });
  assert.equal(queued.find(row => row.id === 'timer-queued').status, SESSION_STATUS.QUEUED);
  assert.equal(promoteNextSession(queued, 'aurelia@okaxis', { nowMs: now + 40000 }).promoted, null);
});

test('matching suggests review only and flags ambiguous exact-amount candidates', () => {
  const evidence = {
    amountPaise: 125050,
    utr: '123456789012',
    receivedAt: '2026-11-26T04:02:00.000Z',
    senderName: 'Test Guest'
  };
  const one = matchEvidenceToSessions(evidence, [{
    ...base,
    id: 'match-one',
    customerUtr: '123456789012'
  }]);
  assert.equal(one.decision, 'REVIEW_REQUIRED');
  assert.equal(one.exactUtr, true);
  assert.equal(one.suggestedSessionId, 'match-one');

  const many = matchEvidenceToSessions(evidence, [
    { ...base, id: 'match-a' },
    { ...base, id: 'match-b' }
  ]);
  assert.equal(many.decision, 'AMBIGUOUS');
  assert.equal(many.candidates.length, 2);
});

test('refunds are records for manual bank transfer, not an API transfer', () => {
  const refund = createRefundRecord({
    paymentId: 'payment-1',
    amountPaise: 5000,
    capturedPaise: 125050,
    reason: 'Guest cancellation'
  }, Date.parse(base.createdAt));
  assert.equal(refund.status, 'MANUAL_TRANSFER_REQUIRED');
  assert.equal(refund.rail, 'AURELIA_UPI');
  assert.throws(() => createRefundRecord({
    paymentId: 'payment-1',
    amountPaise: 130000,
    capturedPaise: 125050
  }));
  assert.throws(() => completeRefundRecord(refund, {
    transferReference: '123456789012',
    manualVerified: false
  }), /explicit operator verification/);
  const completed = completeRefundRecord(refund, {
    transferReference: '123456789012',
    manualVerified: true
  });
  assert.equal(completed.status, 'REFUND_RECORDED');
  assert.equal(completed.transferReference, '123456789012');
});

test('new requests cannot jump ahead of an older FIFO queue when the slot is temporarily empty', () => {
  const now = Date.parse(base.createdAt);
  const first = createPaymentSession({ ...base, id: 'fifo-first' }, now);
  const second = createPaymentSession({ ...base, id: 'fifo-second', reference: 'AUR-FIFO-2' }, now + 1000);
  const third = createPaymentSession({ ...base, id: 'fifo-third', reference: 'AUR-FIFO-3' }, now + 2000);
  const rows = enqueueSession(enqueueSession([], first, { nowMs: now }), second, { nowMs: now + 1000 });
  const released = rows.map(row => row.id === first.id ? { ...row, status: SESSION_STATUS.CANCELLED } : row);
  const after = enqueueSession(released, third, { nowMs: now + 2000 });
  assert.equal(after.find(row => row.id === second.id).status, SESSION_STATUS.ACTIVE);
  assert.equal(after.find(row => row.id === third.id).status, SESSION_STATUS.QUEUED);
});



test("Aurelia UPI payment sessions reject non-INR property currencies", () => {
  assert.throws(
    () => createPaymentSession({ amountPaise: 10000, currencyCode: "USD" }),
    error => error?.code === "UPI_CURRENCY_UNSUPPORTED"
  );
  assert.equal(createPaymentSession({ amountPaise: 10000, currencyCode: "INR", vpa: "aurelia@okaxis" }).currency, "INR");
});
