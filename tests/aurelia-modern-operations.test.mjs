import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const upi = await readFile(new URL('../src/aurelia-upi/app.mjs', import.meta.url), 'utf8');
const domain = await readFile(new URL('../src/aurelia-upi/domain.mjs', import.meta.url), 'utf8');

test('uploaded PMS Folios destination mounts the project Aurelia UPI payment desk', () => {
  assert.match(html, /MOBILE_TABS/);
  assert.match(html, /\["upi", "Folios"/);
  assert.match(html, /requireAureliaUpi\(\)/);
  assert.match(html, /window\.AureliaUPI\.render\(window\.AureliaPmsContext\)/);
  assert.match(html, /if \(S\.tab === "upi"\) render\(\)/);
  assert.match(html, /id="aurelia-upi-root"/);
});

test('checkout and invoice collection use an exact-amount UPI session rather than a static untracked QR', () => {
  assert.match(html, /function recordCheckoutPayment\(bookingId\)/);
  assert.match(html, /window\.openAureliaUpiForFolio\(b\.id, amount\)/);
  assert.match(html, /Create Aurelia UPI Request/);
  assert.match(html, /Create Aurelia UPI QR & Guest Payment Request/);
  assert.match(upi, /createPaymentSession/);
});

test('UPI payment posting requires explicit receiving-bank verification and cannot auto-settle from alerts', () => {
  assert.match(upi, /Confirm that you checked the credit in the receiving bank account/);
  assert.match(upi, /manualVerified: true/);
  assert.match(domain, /notificationEvidenceCanSettle: false/);
  assert.match(domain, /session\.kind !== "folio"/);
  assert.match(domain, /session\.amountPaise !== evidence\.amountPaise/);
});

test('all PMS collection methods remain available without POS or card acquiring', () => {
  assert.match(html, /<option value="upi">Aurelia UPI/);
  assert.match(html, /<option value="cash">Cash/);
  assert.match(html, /<option value="bank">Bank Transfer/);
  assert.match(html, /Cash \/ Bank/);
  assert.match(html, /upi-cash-table/);
  assert.match(html, /providerGatewaysEnabled: false/);
  assert.doesNotMatch(html, /data-method="CARD"|value="card"|value=\\"card\\"/);
});

test('thermal receipts and A4 invoices remain separate document workflows', () => {
  assert.match(html, /function openThermalModal/);
  assert.match(html, /thermal-paper/);
  assert.match(html, /function openInvoiceModal/);
  assert.match(html, /data-action="print-now"/);
});

test('incoming alerts are routed into review evidence and never posted automatically', () => {
  assert.match(upi, /async function importSignal/);
  assert.match(upi, /async function confirmEvidence/);
  assert.match(domain, /notificationEvidenceCanSettle: false/);
  assert.match(html, /importLegacyUpiAlerts/);
});

test('VPA changes fail closed until encrypted payment history is loaded and open sessions are resolved', () => {
  assert.match(html, /installed Aurelia Android app after encrypted payment storage is available/);
  assert.match(html, /Resolve all active and queued Aurelia UPI requests/);
  assert.match(html, /Enter a valid UPI ID/);
});

test('local QR and UPI assets are bundled without a hosted QR or chart dependency', () => {
  assert.match(html, /\.\/assets\/qrcode\.min\.js/);
  assert.match(html, /\.\/src\/aurelia-upi\/app\.mjs/);
  assert.match(html, /\.\/assets\/aurelia-upi\.css/);
  assert.doesNotMatch(html, /api\.qrserver\.com|cdn\.jsdelivr\.net|fonts\.googleapis\.com/);
});

test('legacy main-branch state is migrated without deleting the original source record', () => {
  assert.match(html, /function migrateLegacyProjectState\(value\)/);
  assert.match(html, /aurelia_lodge_v2/);
  assert.match(html, /LEGACY-MIGRATION-/);
  assert.match(html, /legacyInventoryLedger/);
  assert.doesNotMatch(html, /removeItem\("aurelia_lodge_v2"\)/);
});


test('changing the receiving VPA refreshes and verifies native encrypted UPI storage before saving', async () => {
  const save = html.slice(html.indexOf('if (act === "save-settings")'), html.indexOf('if (act === "save-rest-settings")'));
  assert.match(save, /await upiModule\.refresh\(\)/);
  assert.match(save, /upiModule\.isNativeStorageAvailable\(\)/);
  assert.match(save, /upiState\?\.storageError/);
  assert.match(save, /hasOpenUpiRequests/);
  assert.match(save, /await persistMutation\(\)/);
  assert.match(save, /HTML preview changes are not saved/);
});

test('Folios renders one shared payment workspace and does not duplicate the open-balance panel', () => {
  const folios = html.slice(html.indexOf('upi() {'), html.indexOf('guests() {'));
  assert.match(folios, /id="aurelia-upi-root"/);
  assert.doesNotMatch(folios, /Open Balances Ready to Collect/);
  assert.doesNotMatch(folios, /const folioRows/);
});

test('UPI workspace inherits the PMS content width and card surfaces', async () => {
  const css = await readFile(new URL('../assets/aurelia-upi.css', import.meta.url), 'utf8');
  assert.match(css, /\.au-shell\{[^}]*width:100%;max-width:none/);
  assert.match(css, /\.pms-upi-content\{width:100%;min-width:0\}/);
  assert.match(css, /background:var\(--bg-card\)/);
});


test('blocked persistence retains the original load or migration diagnostic instead of replacing it with a generic save warning', () => {
  const guard = html.slice(html.indexOf('function saveState('), html.indexOf('async function persistMutation'));
  assert.match(guard, /if \(!persistenceMessage\)/);
});

test('print action targets one active invoice or receipt and avoids fixed-position duplicate pages', () => {
  assert.match(html, /function printActiveDocument\(/);
  assert.match(html, /print-target/);
  assert.match(html, /printing-document/);
  assert.doesNotMatch(html, /\.print-area \{ position: fixed/);
});

test('occupied dining tables are visually distinct from the single selected table', () => {
  assert.match(html, /\.table-tile\.has-order:not\(\.selected\)/);
  assert.match(html, /\.table-tile\.selected/);
});

test('property logo is validated, persisted in property settings and rendered in the PMS identity', () => {
  assert.match(html, /logoDataUrl/);
  assert.match(html, /id="set-logo"/);
  assert.match(html, /async function optimizePropertyLogo\(/);
  assert.match(html, /propertyLogoMarkup\(/);
  assert.match(html, /image\/png.*image\/jpeg.*image\/webp/);
});


test('notification payments match active folios, require explicit verification and announce the matched guest', async () => {
  assert.match(upi, /matchEvidenceToFolios/);
  assert.match(upi, /FOLIO_MATCHED_PENDING/);
  assert.match(upi, /confirmFolioEvidence/);
  assert.match(upi, /announceMatchedPayment/);
  assert.match(upi, /Verify bank credit and post to matched folio/);
  assert.match(html, /applyNotificationFolioPayment/);
  assert.match(html, /AURELIA-NOTIFICATION:/);
});

test('matched folio announcements limit spoken bank reference to its last four digits', () => {
  assert.match(upi, /row\.bookingId/);
  assert.match(upi, /Payment announcement: Enabled/);
  assert.match(upi, /announceMatchedPayment/);
  assert.match(upi, /String\(evidence\.utr\)\.slice\(-4\)\.split/);
});

test('active folio notification matching receives the guest display name rather than the internal guest key', () => {
  assert.match(html, /guestName: guest\.n \|\| booking\.g/);
  assert.match(html, /getBookings: \(\) => S\.bookings\.filter\(booking => bookingDue\(booking\) > 0\)/);
});


test('notification folio posting writes a durable pending record before mutating the PMS ledger', () => {
  const confirm = upi.slice(upi.indexOf('async function confirmFolioEvidence'), upi.indexOf('async function confirmEvidence'));
  assert.ok(confirm.indexOf('repository.savePayment(payment, "AURELIA_UPI_NOTIFICATION_FOLIO_PAYMENT_PENDING")') < confirm.indexOf('context.applyNotificationFolioPayment'));
  assert.ok(confirm.indexOf('context.applyNotificationFolioPayment') < confirm.indexOf('payment.status = "APPLIED_TO_PMS"'));
  assert.match(confirm, /matchEvidenceToFolios\(evidence, activeFolios\)/);
  assert.match(confirm, /A valid bank UTR \/ RRN is required/);
});

test('notification folio posting validates immutable idempotency identity and rejects duplicate bank references', () => {
  assert.match(html, /This notification is already attached to a different folio, amount or UTR/);
  assert.match(html, /paymentReferenceExists\(reference\)/);
  assert.match(html, /A valid bank UTR \/ RRN is required/);
  assert.match(html, /reversedAt \? 0 : \(Number\(x\.a\) \|\| 0\)/);
});

test('folio undo is an audited ledger reversal and never claims to reverse the bank transaction', () => {
  assert.match(html, /undoNotificationFolioPayment/);
  assert.match(html, /UPI notification folio posting reversed/);
  assert.match(html, /bank transaction unchanged/);
  assert.match(upi, /Undo folio ledger posting/);
  assert.match(upi, /Undo restores the folio balance only/);
  assert.match(upi, /status = "REVERSED"/);
});

test('rejected evidence cannot discard a payment with an interrupted or completed folio posting', () => {
  assert.match(upi, /verified or applied payment posting\. Reconcile or reverse that ledger entry/);
});


test('UPI controls explicitly disable automatic posting from notifications and bank CSV evidence', () => {
  assert.match(upi, /AUTOMATIC SETTLEMENT: DISABLED BY DESIGN/);
  assert.match(upi, /will never mark a folio paid automatically from a notification or CSV/);
  assert.match(upi, /no ₹500 auto-settlement exception is enabled/);
});


test('session-based UPI confirmation requires a unique UTR and locks immutable retry identity', () => {
  const confirm = upi.slice(upi.indexOf('async function confirmEvidence'), upi.indexOf('async function retryPendingPosting'));
  assert.match(confirm, /A valid bank UTR \/ RRN is required/);
  assert.match(confirm, /including pending or reversed records/);
  assert.match(confirm, /different bank UTR/);
  assert.match(confirm, /immutable folio, table or amount/);
});

test('session folio and dining retries cannot treat a conflicting payment as an idempotent success', () => {
  assert.match(html, /different folio, amount or UTR/);
  assert.match(html, /This bank UTR already exists in the PMS ledger/);
  assert.match(html, /different table, amount or UTR/);
});


test('dining idempotent retry also verifies the original UTR, not only table and amount', () => {
  assert.match(html, /different table, amount or UTR/);
  assert.match(html, /existingSale\.ref \|\| ""\)\.toUpperCase\(\) !== reference/);
});


test('interrupted notification folio posting resumes only from an exact existing ledger identity', () => {
  const confirm = upi.slice(upi.indexOf('async function confirmFolioEvidence'), upi.indexOf('async function confirmEvidence'));
  assert.match(confirm, /hasNotificationFolioPayment/);
  assert.match(confirm, /payment record says applied, but the matching PMS ledger entry is missing/);
  assert.match(html, /hasNotificationFolioPayment: \(bookingId, evidenceId, amountPaise, utr\)/);
  assert.match(html, /An existing folio row conflicts with the notification's immutable payment identity/);
});


test('previously unmatched native evidence is rematched when a unique active guest folio appears later', () => {
  assert.match(upi, /Revisit only previously unmatched native evidence/);
  assert.match(upi, /!existingEvidence\.bookingId/);
  assert.match(upi, /AURELIA_UPI_NOTIFICATION_MATCH_AMBIGUOUS/);
  assert.match(upi, /state\.evidence = state\.evidence\.map\(row => row\.id === normalized\.id \? matchedEvidence : row\)/);
});


test('matched notifications without a parsed UTR allow the operator to enter it once before posting', () => {
  const confirm = upi.slice(upi.indexOf('async function confirmFolioEvidence'), upi.indexOf('async function confirmEvidence'));
  assert.match(confirm, /existing\.transactionReference && String\(existing\.transactionReference\)/);
  assert.match(confirm, /transactionReference: utr/);
});


test('operator can reject an unverified pending notification match but cannot reject a verified or applied posting', () => {
  const reject = upi.slice(upi.indexOf('async function rejectEvidence'), upi.indexOf('async function markCustomerReportedPaid'));
  assert.match(reject, /linkedPayment\.manualVerified !== true/);
  assert.match(reject, /AURELIA_UPI_NOTIFICATION_PAYMENT_REJECTED/);
  assert.match(reject, /verified or applied payment posting/);
  assert.match(reject, /status: "REJECTED"/);
});
