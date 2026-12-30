import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { readPmsSource } from "./helpers/read-pms-source.mjs";

const html = await readPmsSource(import.meta.url);
const totalsStart = html.indexOf("  const chargesSubtotal =");
const totalsEnd = html.indexOf("  const isRoomFree =", totalsStart);
const totals = html.slice(totalsStart, totalsEnd);
const folioStart = html.indexOf('if (act === "folio-add-charge")');
const folioEnd = html.indexOf('if (act === "extend-stay")', folioStart);
const folioActions = html.slice(folioStart, folioEnd);
const paymentStart = html.indexOf("  async function recordManualFolioPayment(");
const paymentEnd = html.indexOf("\n  function openManualDiningPaymentModal", paymentStart);
const payment = html.slice(paymentStart, paymentEnd);
const invoiceStart = html.indexOf("  async function openInvoiceModal(");
const invoiceEnd = html.indexOf("\n  function openThermalModal", invoiceStart);
const invoice = html.slice(invoiceStart, invoiceEnd);
const checkoutStart = html.indexOf("  async function openCheckoutModal(");
const checkoutEnd = html.indexOf("\n  async function recordCheckoutPayment", checkoutStart);
const checkout = html.slice(checkoutStart, checkoutEnd);

test("folio totals ignore malformed amounts and round currency to cents", () => {
  assert.match(totals, /Number\.isFinite\(amount\)/);
  assert.match(totals, /Math\.round\(total \* 100\) \/ 100/);
  assert.match(totals, /Array\.isArray\(b\?\.pays\)/);
});

test("folio charge validates description and bounded positive amount before durable mutation", () => {
  assert.match(folioActions, /l\.length > 120/);
  assert.match(folioActions, /a > 10000000/);
  assert.match(folioActions, /await persistMutation\(\)/);
});

test("discount cannot create an amount due below already received payments", () => {
  assert.match(folioActions, /Math\.round\(dc \* 100\) \/ 100 < bookingPaid\(b\)/);
  assert.match(folioActions, /Discount cannot exceed the folio subtotal or reduce the total below payments already received/);
});

test("manual folio payments validate amount, method, confirmation and reference and roll back", () => {
  assert.match(payment, /amount > due \+ 0\.001/);
  assert.match(payment, /reference\.length > 80/);
  assert.match(payment, /manual-pay-confirm/);
  assert.match(payment, /b\.pays = oldPays; S\.todayRevenue = oldRevenue/);
});

test("invoice identifiers are unique and durably persisted before invoice display", () => {
  assert.match(invoice, /new Set\(S\.bookings\.filter\(row => row\.iv\)/);
  assert.match(invoice, /await persistMutation\(\)/);
  assert.match(invoice, /S\.invoiceSeq = oldSeq/);
});

test("checkout persists its invoice identifier before showing the payment screen", () => {
  assert.match(checkout, /await persistMutation\(\)/);
  assert.match(checkout, /b\.iv = ""/);
});

test("invoice and checkout actions await asynchronous durable invoice issuance", () => {
  assert.match(html, /if \(act === "invoice"\) \{ await openInvoiceModal/);
  assert.match(html, /if \(act === "checkout"\) \{ await openCheckoutModal/);
});
