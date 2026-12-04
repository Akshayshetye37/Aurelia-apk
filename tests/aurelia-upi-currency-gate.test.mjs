import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import "../src/aurelia-upi/app.mjs";

const upi = globalThis.AureliaUPI;
const appSource = readFileSync(new URL("../src/aurelia-upi/app.mjs", import.meta.url), "utf8");
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");

test("non-INR properties receive a real disabled UPI view without relying on a DOM root", () => {
  const view = upi.render({ getSettings: () => ({ countryCode: "US", currencyCode: "USD" }) });
  assert.match(view, /UPI is available for INR properties/);
  assert.match(view, /USD/);
});

test("an unresolved non-India currency fails closed in the public collection API", () => {
  upi.render({ getSettings: () => ({ countryCode: "US", currencyCode: "" }) });
  assert.throws(() => upi.openCollection({ kind: "general", amountPaise: 100 }), error =>
    error?.code === "UPI_CURRENCY_UNSUPPORTED"
  );
});

test("collection, settlement, retry and payment-link actions enforce INR at their boundaries", () => {
  assert.ok(appSource.includes("async function createCollection(form) {\n  assertInrProperty();"));
  assert.ok(appSource.includes("async function confirmEvidence(id) {\n  assertInrProperty();"));
  assert.ok(appSource.includes("async function retryPendingPosting(sessionId) {\n  assertInrProperty();"));
  assert.ok(appSource.includes("function openCollection(options = {}) {\n  assertInrProperty();"));
  assert.ok(appSource.includes("async function shareSessionOnWhatsApp(sessionId) {\n  assertInrProperty();"));
  assert.ok(appSource.includes("async function copySessionPaymentLink(sessionId) {\n  assertInrProperty();"));
});

test("the final PMS folio and restaurant posting bridges independently reject non-INR settlement", () => {
  const folioStart = html.indexOf("applyFolioPayment: async");
  const diningStart = html.indexOf("applyRestaurantPayment: async");
  assert.ok(folioStart >= 0 && diningStart > folioStart);
  const folio = html.slice(folioStart, diningStart);
  const dining = html.slice(diningStart, diningStart + 700);
  assert.ok(folio.includes("Aurelia UPI settlement is available only for INR properties."));
  assert.ok(dining.includes("Aurelia UPI settlement is available only for INR properties."));
});
