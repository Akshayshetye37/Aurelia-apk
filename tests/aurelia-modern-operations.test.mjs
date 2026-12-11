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
  assert.match(domain, /automaticSettlement: false/);
  assert.match(domain, /session\.amountPaise !== evidence\.amountPaise/);
});

test('all PMS collection methods remain available without POS or card acquiring', () => {
  assert.match(html, /name="co-method" value="upi"/);
  assert.match(html, /name="co-method" value="cash"/);
  assert.match(html, /name="co-method" value="bank"/);
  assert.match(html, /data-action="upi-create-folio"/);
  assert.match(html, /data-action="folio-manual-payment"/);
  assert.match(html, /providerGatewaysEnabled: false/);
  assert.doesNotMatch(html, /data-method="CARD"|value="card"|POS terminal integration/);
});

test('thermal receipts and A4 invoices remain separate document workflows', () => {
  assert.match(html, /function openThermalModal/);
  assert.match(html, /thermal-paper/);
  assert.match(html, /function openInvoiceModal/);
  assert.match(html, /data-action="print-now"/);
});

test('bank statement upload is removed and notification parsing remains disabled', () => {
  assert.doesNotMatch(upi, /async function importStatementFile/);
  assert.doesNotMatch(upi, /Import bank statement CSV|au-statement-file/);
  assert.doesNotMatch(upi, /importEvidence|parseIncomingUpiNotification|importSignal|nativeEvidence|observerStatus|announceMatchedPayment|matchEvidenceToFolios/);
  assert.doesNotMatch(html, /au-alert-text|import-evidence|importLegacyUpiAlerts|openNotificationAccessSettings/);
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


test('notification capture, message parsing, automatic folio matching and spoken announcements are removed', () => {
  assert.doesNotMatch(upi, /parseIncomingUpiNotification|importSignal|nativeEvidence|observerStatus|matchEvidenceToFolios|confirmFolioEvidence|undoFolioSettlement|announceMatchedPayment/);
  assert.doesNotMatch(html, /AureliaUPINotificationListener|NotificationListenerService|openNotificationAccessSettings|applyNotificationFolioPayment|hasNotificationFolioPayment|undoNotificationFolioPayment|upiAlerts|au-alert-text/);
  assert.doesNotMatch(domain, /parseIncomingUpiNotification|matchEvidenceToFolios|notificationEvidenceCanSettle/);
});

test('session-based UPI confirmation makes UTR optional and locks immutable retry identity', () => {
  const confirm = upi.slice(upi.indexOf('async function confirmEvidence'), upi.indexOf('async function retryPendingPosting'));
  assert.match(confirm, /if \(utr && !\/\^\[A-Z0-9\]/);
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


