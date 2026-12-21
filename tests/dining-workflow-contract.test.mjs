import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const prepareWeb = readFileSync(new URL("../scripts/prepare-web.js", import.meta.url), "utf8");

test("restaurant identity is independent and its phone is never copied from property identity", () => {
  assert.match(html, /Restaurant contact is independent from the property contact/);
  assert.match(html, /id="rset-name"/);
  assert.match(html, /id="rset-phone"/);
  assert.match(html, /id="rset-addr"/);
  assert.match(html, /id="rset-logo"/);
  assert.match(html, /id="rset-logo-preview"/);
  assert.match(html, /S\.restaurant\.phone = document\.getElementById\("rset-phone"\)\.value\.trim\(\)/);
  assert.doesNotMatch(html, /S\.settings\.phone\s*=\s*S\.restaurant\.phone/);
  assert.match(html, /restaurantLogoMarkup\("thermal-logo"/);
  assert.match(html, /restaurantIdentity: \{ \.\.\.S\.restaurant \}/);
});

test("dining billing applies the same calculated total to tickets, cash/bank, UPI and room folios", () => {
  assert.match(html, /function diningBillTotals\(table\)/);
  assert.match(html, /const ticketTotals = diningBillTotals\(table\)/);
  assert.match(html, /const amount = diningBillTotals\(table\)\.total/);
  assert.match(html, /const totals = diningBillTotals\(table\)/);
  assert.match(html, /const sum = totals\.total/);
  assert.match(html, /const sum = diningBillTotals\(t\)\.total/);
  assert.match(html, /const totals = diningBillTotals\(t\)/);
  assert.match(html, /discountPercent: totals\.discountPercent/);
  assert.match(html, /serviceChargePercent: totals\.serviceChargePercent/);
  assert.match(html, /taxInclusive: totals\.taxInclusive/);
});

test("dining menu supports units and fractional quantities without corrupting integer inventory links", () => {
  for (const unit of ["portion", "plate", "piece", "glass", "bottle", "cup", "bowl", "serving", "scoop", "dozen", "set", "box", "packet", "sachet", "can", "jar", "tray", "kg", "g", "litre", "ml", "pack"]) {
    assert.ok(html.includes('value="' + unit + '"'), "menu unit option " + unit);
  }
  assert.match(html, /id="dd-step"/);
  assert.match(html, /qtyStep/);
  assert.match(html, /Inventory-linked dining quantities must use whole stock units/);
  assert.match(html, /toFixed\(3\)/);
});

test("restaurant billing settings default to no tax or service charge until configured", () => {
  assert.match(html, /taxEnabled: false/);
  assert.match(html, /serviceChargeEnabled: false/);
  assert.match(html, /id="rset-tax-enabled"/);
  assert.match(html, /id="rset-tax-inclusive"/);
  assert.match(html, /id="rset-gst"/);
  assert.match(html, /id="rset-service-charge-enabled"/);
  assert.match(html, /id="rset-service-charge-percent"/);
});

test("secure storage retry reauthenticates in place and backup work cannot run while locked or hidden", () => {
  const blocked = html.slice(html.indexOf("function renderStorageBlocked()"), html.indexOf("function renderAccessGate"));
  assert.match(blocked, /automaticBackupTimer/);
  assert.match(blocked, /pendingDeviceBackup = null/);
  assert.match(blocked, /toast.*classList\.remove/);
  const retry = html.slice(html.indexOf("async function retryNativeSecureStartup"), html.indexOf("function renderAccessGate"));
  assert.match(retry, /await loadState\(\)/);
  assert.match(retry, /bootstrapNativePmsDomains/);
  assert.doesNotMatch(retry, /window\.location\.reload/);
  const scheduler = html.slice(html.indexOf("function scheduleAutomaticBackup"), html.indexOf("async function persistMutation"));
  assert.match(scheduler, /persistenceLoadBlocked/);
  assert.match(scheduler, /nativeStorageActive/);
  assert.match(scheduler, /visibilityState === "hidden"/);
  const backup = html.slice(html.indexOf("async function createNativeDeviceBackup"), html.indexOf("function requestNativeBackupFolderStatus"));
  assert.match(backup, /Backup paused/);
  assert.match(backup, /visibilityState === "hidden"/);
  assert.match(html, /document\.visibilityState === "hidden"[\s\S]*?clearTimeout\(automaticBackupTimer\)/);
});

test("web build includes the local dining calculation module in the APK web root", () => {
  assert.match(prepareWeb, /sourceDining = path\.join\(root, 'src', 'dining'\)/);
  assert.match(prepareWeb, /fs\.cpSync\(sourceDining, path\.join\(outputDir, 'src', 'dining'\)/);
  assert.match(prepareWeb, /src', 'dining', 'calculations\.mjs'/);
});


test("first Dining order quantity honors the configured fractional unit step", () => {
  const start = html.indexOf('if (act === "dining-add-item")');
  const end = html.indexOf('if (act === "dining-sell-stock")', start);
  const addItem = html.slice(start, end);
  assert.match(addItem, /const step = Number\(dish\.qtyStep\) \|\| 1/);
  assert.match(addItem, /qty: step, uom, qtyStep: step/);
});


test("settled dining sales expose independent restaurant A4 invoices and thermal receipts", () => {
  assert.ok(html.includes("Restaurant Folio &amp; Settled Bills"));
  assert.ok(html.includes('data-action="rest-invoice"'));
  assert.ok(html.includes('data-action="rest-receipt"'));
  assert.ok(html.includes("function openRestaurantInvoiceModal(saleId)"));
  assert.ok(html.includes("RESTAURANT INVOICE"));
  assert.ok(html.includes('sale.restaurantIdentity && typeof sale.restaurantIdentity === "object"'));
  assert.ok(html.includes("This invoice belongs to the independent restaurant ledger"));
});

test("UPI dining settlement stores the canonical bill calculation and restaurant identity snapshot", () => {
  const start = html.indexOf('applyRestaurantPayment: async (session, utr) =>');
  const end = html.indexOf('    }\n  };', start);
  const callback = html.slice(start, end);
  for (const expected of [
    'const totals = diningBillTotals(table)',
    'subtotal: totals.subtotal',
    'discount: totals.discount',
    'serviceCharge: totals.serviceCharge',
    'tax: totals.tax',
    'restaurantIdentity: { ...S.restaurant }',
    'if (reference && !/^[A-Z0-9]{8,30}$/.test(reference))',
    'if (reference && paymentReferenceExists(reference))'
  ]) assert.ok(callback.includes(expected), expected);
});


test("dining UPI collection uses the complete discounted and taxed bill total", () => {
  const start = html.indexOf("getTables: () =>");
  const end = html.indexOf("toast: message =>", start);
  const adapter = html.slice(start, end);
  assert.match(adapter, /amountPaise: Math\.round\(diningBillTotals\(table\)\.total \* 100\)/);
});

test("Charge to Room quotes the same full total that it posts to the folio", () => {
  const start = html.indexOf('if (act === "dining-to-room")');
  const end = html.indexOf('if (act === "dining-post-room-go")', start);
  const modal = html.slice(start, end);
  assert.match(modal, /const totals = diningBillTotals\(t\)/);
  assert.match(modal, /const sum = totals\.total/);
  assert.doesNotMatch(modal, /t\.o\.reduce\(/);
});
