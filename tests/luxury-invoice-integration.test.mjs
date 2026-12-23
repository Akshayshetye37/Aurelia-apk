import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [html, invoice, messages, folioInvoice] = await Promise.all([
  readFile(new URL("../index.html", import.meta.url), "utf8"),
  readFile(new URL("../src/folios/luxury-tax-invoice.mjs", import.meta.url), "utf8"),
  readFile(new URL("../src/communication/guest-message-drafts.mjs", import.meta.url), "utf8"),
  readFile(new URL("../src/folios/folio-invoice.mjs", import.meta.url), "utf8")
]);

test("A4 invoices use the luxury renderer and canonical folio tax projection", () => {
  assert.match(html, /luxuryTaxInvoiceModulePromise/);
  assert.match(html, /renderLuxuryTaxInvoice\(model\)/);
  assert.match(html, /buildFolioInvoice\(/);
  assert.match(html, /paidAmount: 0, balanceDue: 0/);
  assert.match(invoice, /@page\{size:A4 portrait;margin:14mm 15mm\}/);
  assert.match(invoice, /#102437/);
  assert.match(invoice, /#b4935a/);
  assert.match(invoice, /function indianAmountWords/);
  assert.match(invoice, /do not reconcile/);
});

test("GST is optional and registered properties must configure explicit SAC, rates and supply", () => {
  assert.match(html, /id="set-gst-registered"/);
  assert.match(html, /S\.settings\.tax = gstRegistered \? propertyGstin : ""/);
  assert.match(html, /folioTaxProfiles/);
  assert.match(html, /Complete all tax profiles/);
  assert.match(html, /GST not charged by this property/);
  assert.match(html, /taxSummary: registered \?/);
});

test("multi-room booking keeps one master payment ledger and adds pickup only at an explicit price", () => {
  assert.match(html, /pays: index === 0 \? masterPayment : \[\]/);
  assert.match(html, /id="nb-pickup-enabled"/);
  assert.match(html, /pickupEnabled && !\(pickupAmount > 0\)/);
  assert.match(html, /serviceType: "guest_pickup"/);
  assert.match(html, /category: "pickup", serviceType: "guest_pickup"/);
  assert.match(folioInvoice, /settings\.otherTaxProfileId/);
});

test("group payment collection and cancellation operate against the whole reservation", () => {
  assert.match(html, /currentGroupDue/);
  assert.match(html, /groupBookingDue\(linkedGroup\)/);
  assert.match(html, /groupRooms: groupRows\.map/);
  assert.match(html, /S\.bookings = S\.bookings\.filter\(row => !\(b\.groupId \? row\.groupId === b\.groupId/);
  assert.match(html, /Reservation group cancelled/);
});

test("booking confirmation templates include total, received advance and exact due in all supported languages", () => {
  assert.match(messages, /const total = clean\(input\.totalText\)/);
  assert.match(messages, /const advance = clean\(input\.advanceText\)/);
  assert.match(messages, /const due = clean\(input\.dueText, balance\)/);
  assert.match(messages, /Booking total:/);
  assert.match(messages, /मिळालेली आगाऊ रक्कम/);
  assert.match(messages, /प्राप्त अग्रिम राशि/);
  assert.match(html, /totalText: fmtMoney\(linked\.reduce/);
  assert.match(html, /advanceText: fmtMoney\(linked\.reduce/);
  assert.match(html, /dueText: fmtMoney\(due\)/);
});
