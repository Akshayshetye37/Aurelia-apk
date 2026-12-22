import test from "node:test";
import assert from "node:assert/strict";
import { renderLuxuryTaxInvoice } from "../src/folios/luxury-tax-invoice.mjs";

const model = {
  property: { name: "Aurelia", tagline: "HOTEL & SUITES · PUNE", address: "Pune, Maharashtra", gstin: "", stateCode: "27", phone: "+91 90000 00000" },
  invoice: { number: "INV-TEST-1", date: "2026-12-22T00:00:00.000Z", documentTitle: "Invoice", status: "SETTLED · ZERO BALANCE" },
  billing: { name: "Corporate Guest", address: "Pune", gstin: "" },
  guest: { name: "Guest", roomType: "Suite", occupancy: "2 Adults" },
  stay: { reservationId: "GRP-1", folioId: "FOLIO-GRP-1", rooms: ["101", "102"], arrival: "2026-12-20", departure: "2026-12-22", nights: "2 nights", checkInTime: "14:00", checkOutTime: "11:00" },
  items: [{ title: "Suite accommodation", subtitle: "2 nights", sac: "", qty: "2 Nts", rate: 4000, taxable: 8000 }, { title: "Paid pickup", subtitle: "Airport pickup", sac: "", qty: "1", rate: 900, taxable: 900 }],
  payments: [{ date: "2026-12-01", label: "UPI Advance", reference: "UTR12345678", amount: 2000 }, { date: "2026-12-22", label: "Cash", reference: "Front desk", amount: 6900 }],
  totals: { taxableSubtotal: 8900, grandTotal: 8900, paid: 8900, balanceDue: 0, amountInWords: "Eight Thousand Nine Hundred Rupees Only" },
  taxSummary: [],
  bank: {}
};

test("luxury invoice preserves the supplied A4 editorial structure and palette", () => {
  const html = renderLuxuryTaxInvoice(model);
  for (const token of ["@page{size:A4 portrait;margin:14mm 15mm}", "#102437", "#b4935a", "#faf9f6", "ORIGINAL FOR RECIPIENT", "BILLED TO", "GUEST DETAILS", "STAY WINDOW", "SAC", "ADVANCE &amp; SETTLEMENT LEDGER", "Amount in Words:", "SAC / Tax Slab", "Authorized Signatory"]) assert.ok(html.includes(token), token);
  assert.match(html, /width:39%/);
  assert.match(html, /width:11%/);
  assert.match(html, /width:8%/);
  assert.match(html, /width:14%/);
  assert.match(html, /width:9%/);
  assert.match(html, /width:19%/);
  assert.match(html, /width:54%/);
  assert.match(html, /width:46%/);
  assert.match(html, /Paid pickup/);
});

test("invoice renderer escapes guest and supplier-controlled text", () => {
  const html = renderLuxuryTaxInvoice({ ...model, guest: { name: '<img src=x onerror=alert(1)>' } });
  assert.ok(html.includes("&lt;img src=x onerror=alert(1)&gt;"));
  assert.ok(!html.includes('<img src=x onerror=alert(1)>'));
});

test("invoice renderer rejects payment and balance arithmetic that does not reconcile", () => {
  assert.throws(() => renderLuxuryTaxInvoice({ ...model, totals: { ...model.totals, balanceDue: 50 } }), /do not reconcile/);
  assert.throws(() => renderLuxuryTaxInvoice({ ...model, totals: { ...model.totals, paid: 9000 } }), /do not reconcile|invalid/);
});

test("invoice renderer rejects empty line items and negative monetary values", () => {
  assert.throws(() => renderLuxuryTaxInvoice({ ...model, items: [] }), /at least one invoice line/);
  assert.throws(() => renderLuxuryTaxInvoice({ ...model, totals: { ...model.totals, grandTotal: -1 } }), /invalid/);
});
