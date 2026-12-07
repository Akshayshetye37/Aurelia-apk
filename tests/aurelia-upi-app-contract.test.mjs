import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');

test('Aurelia UPI reconciliation revalidates exact amount, UTR uniqueness and operator attestation', async () => {
  const app = await read('src/aurelia-upi/app.mjs');
  assert.match(app, /Number\(evidence\.amountPaise\) !== Number\(session\.amountPaise\)/);
  assert.match(app, /Confirm that you checked the credit in the receiving bank account/);
  assert.match(app, /This UTR is already linked to another Aurelia UPI payment/);
  assert.match(app, /CONFIRMED_PENDING_PMS/);
  assert.match(app, /retryPendingPosting/);
  assert.match(app, /AURELIA_UPI_PAYMENT_APPLIED/);
});

test('refund reservations count prior obligations and prevent duplicate transfer UTRs', async () => {
  const app = await read('src/aurelia-upi/app.mjs');
  const domain = await read('src/aurelia-upi/domain.mjs');
  assert.match(app, /alreadyRefundedPaise/);
  assert.match(app, /row\.paymentId === payment\.id/);
  assert.match(app, /refund transfer UTR is already recorded/);
  assert.match(domain, /amount \+ alreadyRefunded > captured/);
});

test('reconciliation recovery is idempotent when native review or PMS posting partially commits', async () => {
  const app = await read('src/aurelia-upi/app.mjs');
  const repository = await read('android/templates/LocalPmsRepository.java');
  assert.match(app, /alreadyApplied/);
  assert.match(app, /alreadyConfirmed/);
  assert.match(app, /Retry PMS posting/);
  assert.doesNotMatch(repository, /updateUpiEvidence|enqueueUpiEvidence/);
});

test('uploaded checkout and dining payment entry points route to the project Aurelia UPI module', async () => {
  const html = await read('index.html');
  assert.match(html, /window\.openAureliaUpiForFolio\(b\.id, amount\)/);
  assert.match(html, /window\.openAureliaUpiForDining/);
  assert.match(html, /upi\.openCollection\(/);
  assert.match(html, /AureliaUPI\.render\(window\.AureliaPmsContext\)/);
  assert.doesNotMatch(html, /createUpiSession\(\{ kind: "folio"/);
});

test('project PMS adapter posts verified folio and dining payments idempotently', async () => {
  const html = await read('index.html');
  assert.match(html, /applyFolioPayment: async \(session, utr\)/);
  assert.match(html, /AURELIA-UPI:/);
  assert.match(html, /item\.payment\.sessionId.*session\.id/);
  assert.match(html, /applyRestaurantPayment: async \(session, utr\)/);
  assert.match(html, /aureliaUpiSessionId: session\.id/);
  assert.match(html, /The verified Aurelia UPI payment remains pending posting/);
});

test('payment review removes bank statement upload and makes UTR/RRN optional', async () => {
  const app = await read('src/aurelia-upi/app.mjs');
  const domain = await read('src/aurelia-upi/domain.mjs');
  const reviewStart = app.indexOf('function renderReviewCard');
  const reviewEnd = app.indexOf('function renderRefunds()', reviewStart);
  const review = app.slice(reviewStart, reviewEnd);
  const confirm = app.slice(app.indexOf('async function confirmEvidence'), app.indexOf('async function retryPendingPosting'));
  assert.doesNotMatch(app, /Import bank statement CSV|au-statement-file|importStatementFile|AURELIA_UPI_BANK_STATEMENT_IMPORTED/);
  assert.doesNotMatch(domain, /parseBankStatementCsv|BANK_STATEMENT_CSV/);
  assert.match(review, /never asks you to upload a bank statement/);
  assert.match(review, /UTR \/ RRN is optional/);
  assert.match(review, /Optional UTR \/ RRN/);
  assert.match(confirm, /if \(utr && !\/\^\[A-Z0-9\]/);
  assert.match(confirm, /if \(utr && state\.payments\.some/);
  assert.match(confirm, /if \(utr && state\.evidence\.some/);
});

test('verified payment keeps its FIFO slot until PMS posting and session finalization complete', async () => {
  const app = await read('src/aurelia-upi/app.mjs');
  const refresh = app.slice(app.indexOf('async function refreshData'), app.indexOf('async function ensureLoaded'));
  assert.match(refresh, /pendingSessionIds/);
  assert.match(refresh, /pendingVpas\.has\(receivingVpa\)/);
  const confirm = app.slice(app.indexOf('async function confirmEvidence'), app.indexOf('async function retryPendingPosting'));
  assert.ok(confirm.indexOf('saveSession(reviewSession') < confirm.indexOf('applyFolioPayment'));
  assert.ok(confirm.indexOf('applyFolioPayment') < confirm.indexOf('saveSession(confirmedSession'));
  const retry = app.slice(app.indexOf('async function retryPendingPosting'), app.indexOf('async function rejectEvidence'));
  assert.match(retry, /payment\.manualVerified !== true/);
  assert.match(retry, /AURELIA_UPI_PAYMENT_CONFIRMATION_RECOVERED/);
  assert.match(retry, /AURELIA_UPI_QUEUE_PROMOTED/);
});

test('collection submission and payment review actions reject concurrent duplicate taps', async () => {
  const app = await read('src/aurelia-upi/app.mjs');
  assert.match(app, /const actionLocks = new Set\(\)/);
  assert.match(app, /if \(actionLocks\.has\(lockKey\)\) return/);
  assert.match(app, /if \(collectionInFlight\) return/);
});

test('single Folios payment workspace exposes UPI and cash actions for room and dining balances', async () => {
  const html = await read('index.html');
  const app = await read('src/aurelia-upi/app.mjs');
  assert.match(html, /id="aurelia-upi-root"/);
  assert.match(app, /data-upi-action="collect-folio"/);
  assert.match(app, /data-upi-action="cash-folio"/);
  assert.match(app, /data-upi-action="collect-dining"/);
  assert.match(app, /data-upi-action="cash-dining"/);
  assert.match(app, /function renderOpenBalances/);
});

test('receiving VPA changes fail closed until encrypted payment history is loaded and open sessions are resolved', async () => {
  const html = await read('index.html');
  assert.match(html, /Enter a valid UPI ID/);
  assert.match(html, /installed Aurelia Android app after encrypted payment storage is available/);
  assert.match(html, /Resolve all active and queued Aurelia UPI requests/);
});

test('WhatsApp sharing uses a universal wa.me URL and supports saved guest phone numbers', async () => {
  const app = await read('src/aurelia-upi/app.mjs');
  const html = await read('index.html');
  const domain = await read('src/aurelia-upi/domain.mjs');
  assert.match(app, /data-upi-action="whatsapp"/);
  assert.match(app, /https:\/\/wa\.me\//);
  assert.match(app, /session\.upiUri/);
  assert.match(app, /guestPhone/);
  assert.match(app, /Exact amount due:/);
  assert.match(html, /guestPhone: getGuest\(booking\.g\)\?\.ph/);
  assert.match(domain, /guestPhone: \(\(\) => \{/);
  assert.match(domain, /String\(input\.guestPhone \?\? ""\)/);
  assert.doesNotMatch(app, /package=com\\.whatsapp(?:\\.w4b)?/);
});

test('Aurelia UPI makes UTR optional while receiving-bank confirmation remains mandatory', async () => {
  const app = await read('src/aurelia-upi/app.mjs');
  const reviewStart = app.indexOf('function renderReviewCard');
  const reviewEnd = app.indexOf('function renderReview()', reviewStart);
  const review = app.slice(reviewStart, reviewEnd);
  const confirm = app.slice(app.indexOf('async function confirmEvidence'), app.indexOf('async function retryPendingPosting'));
  assert.match(review, /Optional UTR \/ RRN/);
  assert.match(confirm, /Confirm that you checked the credit in the receiving bank account/);
  assert.match(confirm, /if \(utr && !\/\^\[A-Z0-9\]/);
});

test('UPI evidence cannot auto-match or post payments to guest folios', async () => {
  const app = await read('src/aurelia-upi/app.mjs');
  const html = await read('index.html');
  assert.doesNotMatch(app, /matchEvidenceToFolios|confirmFolioEvidence|applyNotificationFolioPayment|undoNotificationFolioPayment/);
  assert.doesNotMatch(html, /applyNotificationFolioPayment|hasNotificationFolioPayment|undoNotificationFolioPayment/);
});

test('Aurelia UPI shares a guest-owned payment link and never launches the operator phone UPI app', async () => {
  const app = await read('src/aurelia-upi/app.mjs');
  assert.match(app, /data-upi-action="copy-link"/);
  assert.match(app, /async function copySessionPaymentLink\(/);
  assert.match(app, /Send exact-amount link to guest on WhatsApp/);
  assert.doesNotMatch(app, /data-upi-action="open"/);
  assert.doesNotMatch(app, /Open UPI app/);
});

test('native notification ingestion and payment announcement are not wired into the UPI app', async () => {
  const app = await read('src/aurelia-upi/app.mjs');
  const refresh = app.slice(app.indexOf('async function refreshData'), app.indexOf('async function ensureLoaded'));
  assert.doesNotMatch(app, /nativeEvidence|observerStatus|announceMatchedPayment|notification-settings/);
  assert.doesNotMatch(refresh, /listNativeNotificationEvidence|getUpiObserverStatus/);
});

test('UPI controls remain wired and legacy v2 migration preserves audit rows', async () => {
  const app = await read('src/aurelia-upi/app.mjs');
  const html = await read('index.html');
  assert.match(app, /function renderControls\(\)/);
  assert.match(app, /case "controls": body = renderControls\(\); break/);
  assert.doesNotMatch(app.slice(app.indexOf('globalThis.AureliaUPI = Object.freeze'), app.indexOf('});', app.indexOf('globalThis.AureliaUPI = Object.freeze'))), /importSignal/);
  assert.match(html, /const audit = \(Array\.isArray\(value\.aud\)/);
  assert.match(html, /      audit,/);
});

test('native UPI becomes read-only when encrypted storage is blocked or a native read fails, then recovers after a successful refresh', async () => {
  const app = await read('src/aurelia-upi/app.mjs');
  const refreshStart = app.indexOf('async function refreshData');
  const refreshEnd = app.indexOf('async function ensureLoaded', refreshStart);
  const refresh = app.slice(refreshStart, refreshEnd);
  const renderStart = app.indexOf('function renderView()');
  const renderEnd = app.indexOf('function normalizeWhatsAppNumber', renderStart);
  const view = app.slice(renderStart, renderEnd);
  assert.match(refresh, /const previousStorageError = state\.storageError/);
  assert.match(refresh, /if \(state\.storageError !== previousStorageError\) rerender\(\)/);
  assert.match(view, /if \(repository\.isNative && \(nativeStorageBlocked \|\| state\.storageError\)\)/);
  assert.match(view, /Collection, reconciliation, refunds and payment writes are disabled/);
});


test('UPI QR renderer uses the locally bundled Aurelia QR encoder and a canvas target', async () => {
  const app = await read('src/aurelia-upi/app.mjs');
  assert.match(app, /globalThis\.AureliaQRCode/);
  assert.match(app, /new Encoder\(-1, level\)/);
  assert.match(app, /canvas\[data-aurelia-upi-qr\]/);
  assert.doesNotMatch(app, /globalThis\.QRCode/);
  assert.doesNotMatch(app, /QRCode\.toDataURL|QRCode\.toString/);
});

test('restaurant invoice rendering never mutates an immutable settled sale', async () => {
  const html = await read('index.html');
  const start = html.indexOf('async function openRestaurantInvoiceModal(saleId)');
  const end = html.indexOf('function thermalTermsBlock()', start);
  const invoice = html.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(invoice, /const invoice = sale\.invoiceSnapshot \|\|/);
  assert.doesNotMatch(invoice, /sale\.invoiceSnapshot\s*=|sale\.invoiceNumber\s*=|persistOrRollback\(/);
});


test('restaurant invoice snapshot is derived without changing canonical sale fields', async () => {
  const html = await read('index.html');
  const start = html.indexOf('async function openRestaurantInvoiceModal(saleId)');
  const end = html.indexOf('function thermalTermsBlock()', start);
  const body = html.slice(start, end);
  assert.match(body, /const invoice = sale\.invoiceSnapshot \|\|/);
  assert.match(body, /sourceItems/);
  assert.doesNotMatch(body, /sale\.invoiceSnapshot\s*=|sale\.invoiceNumber\s*=|persistOrRollback\(/);
  assert.match(html, /className === "dining-brand-logo"[\s\S]{0,180}width:64px;height:64px/);
});


test('folio checkout copy makes UTR optional while retaining mandatory bank-credit confirmation', async () => {
  const html = await read('index.html');
  const checkoutStart = html.indexOf('checkout-reference');
  assert.ok(checkoutStart >= 0);
  const checkout = html.slice(Math.max(0, checkoutStart - 250), checkoutStart + 300);
  assert.match(checkout, /UTR \/ RRN <small>\(Optional\)<\/small>/);
  assert.match(checkout, /Enter only if available/);
  assert.doesNotMatch(checkout, /Required for bank transfer/);
  assert.match(html, /actual bank credit is verified\. UTR \/ RRN is optional/);
  assert.match(html, /receiving bank account before posting\. UTR \/ RRN is optional/);
  assert.match(html, /checkout-payment-confirm/);
});


test('UPI evidence cannot be confirmed or posted without a verified bank reference', async () => {
  const app = await read('src/aurelia-upi/app.mjs');
  const start = app.indexOf('async function confirmEvidence(');
  const end = app.indexOf('\nasync function ', start + 20);
  const body = app.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(body, /if \(!utr\) throw new Error/);
  assert.match(body, /state\.payments\.some\(/);
  assert.match(body, /state\.evidence\.some\(/);
  assert.doesNotMatch(body, /if \(utr && state\.payments\.some/);
  assert.doesNotMatch(body, /if \(utr && state\.evidence\.some/);
  assert.match(body, /transactionReference: utr/);
  assert.match(app, /Required UTR \/ RRN/);
  assert.match(app, /UTR \/ RRN is required to confirm/);
  assert.doesNotMatch(app, /placeholder="Optional UTR \/ RRN"/);
});
