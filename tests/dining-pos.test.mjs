import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { readPmsSource } from "./helpers/read-pms-source.mjs";

const html = await readPmsSource(import.meta.url);
const diningStart = html.indexOf("    dining() {", html.indexOf("const VIEWS = {"));
const diningEnd = html.indexOf("\n    upi() {", diningStart);
const actionStart = html.indexOf("    /* Dining Actions */");
const actionEnd = html.indexOf("\n    /* ", actionStart + 10);
const dining = html.slice(diningStart, diningEnd);
const actions = html.slice(actionStart, actionEnd);
const paymentStart = html.indexOf("  async function recordManualDiningPayment(");
const paymentEnd = html.indexOf("\n  async function completeCheckout", paymentStart);
const payment = html.slice(paymentStart, paymentEnd);

test("POS ticket totals coerce stored amounts safely and tolerate absent table selection", () => {
  assert.match(dining, /table\?\.o/);
  assert.match(dining, /Number\(line\.unit\)/);
});

test("adding menu items validates price and persists with rollback", () => {
  assert.match(actions, /Number\(dish\?\.price\)/);
  assert.match(actions, /price <= 0/);
  assert.match(actions, /if \(!\(await persistMutation\(\)\)\) \{ t\.o = old; return; \}/);
});

test("ticket quantity accepts only one-step increments and decrements and rolls back", () => {
  assert.match(actions, /!\[-1, 1\]\.includes\(delta\)/);
  assert.match(actions, /Number\.isSafeInteger\(qty\)/);
  assert.match(actions, /t\.o = old; return/);
});

test("room link metadata verifies current in-house booking and persists", () => {
  assert.match(actions, /b\.st === "in" && String\(b\.room\)/);
  assert.match(actions, /Object\.assign\(t, old\)/);
});

test("room folio posting rejects stale stays and invalid ticket lines", () => {
  assert.match(actions, /b\.st !== "in"/);
  assert.match(actions, /Number\.isSafeInteger\(x\.qty\)/);
  assert.match(actions, /b\.ch = oldCharges; t\.o = oldOrders; S\.sales = oldSales/);
});

test("manual dining settlement validates full amount and confirmation before durable save", () => {
  assert.match(payment, /Math\.abs\(entered - amount\) > 0\.009/);
  assert.match(payment, /manual-pay-confirm/);
  assert.match(payment, /await persistMutation\(\)/);
  assert.match(payment, /table\.o = oldOrders; S\.sales = oldSales/);
});

test("table create and update enforce integer seating capacity and persist", () => {
  assert.match(actions, /Number\.isSafeInteger\(n\)/);
  assert.match(actions, /seats > 30/);
  assert.match(actions, /oldTables/);
});

test("menu category and dish mutations validate uniqueness, price and persist", () => {
  assert.match(actions, /category name \(maximum 60 characters\)/);
  assert.match(actions, /price <= 0/);
  assert.match(actions, /already exists in this category/);
  assert.match(actions, /oldList/);
});

test("POS manual payment never enables an online card gateway", () => {
  assert.match(html, /providerGatewaysEnabled: false/);
  assert.match(payment, /\["cash", "bank"\]/);
});
