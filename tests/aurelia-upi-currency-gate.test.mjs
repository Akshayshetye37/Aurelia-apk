import test from "node:test";
import assert from "node:assert/strict";
import "../src/aurelia-upi/app.mjs";

const upi = globalThis.AureliaUPI;

test("non-INR properties receive a real disabled UPI view without relying on a missing DOM root", () => {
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

test("the application settlement bridges independently reject non-INR UPI posting", async () => {
  const html = (await import("node:fs")).readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const folioStart = html.indexOf("applyFolioPayment: async");
  const diningStart = html.indexOf("applyRestaurantPayment: async");
  assert.ok(folioStart >= 0 && diningStart > folioStart);
  const folio = html.slice(folioStart, diningStart);
  const dining = html.slice(diningStart, html.indexOf("apply", diningStart + 20));
  assert.ok(folio.includes("Aurelia UPI settlement is available only for INR properties."));
  assert.ok(dining.includes("Aurelia UPI settlement is available only for INR properties."));
});
