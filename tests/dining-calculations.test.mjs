import test from "node:test";
import assert from "node:assert/strict";
import { calculateDiningBill } from "../src/dining/calculations.mjs";

test("dining bill calculates fractional quantities and rounds each line to paise", () => {
  const bill = calculateDiningBill({
    lines: [
      { name: "Thali", unit: 120, qty: 2, uom: "plate" },
      { name: "Fresh juice", unit: 50, qty: 0.5, uom: "glass" }
    ]
  });
  assert.equal(bill.subtotalPaise, 26500);
  assert.equal(bill.discountPaise, 0);
  assert.equal(bill.serviceChargePaise, 0);
  assert.equal(bill.taxPaise, 0);
  assert.equal(bill.totalPaise, 26500);
});

test("exclusive GST is calculated after discount and configured service charge", () => {
  const bill = calculateDiningBill({
    lines: [{ name: "Meal", unit: 1000, qty: 1 }],
    discountPercent: 10,
    config: { taxEnabled: true, gst: 5, taxInclusive: false, serviceChargeEnabled: true, serviceChargePercent: 5 }
  });
  assert.equal(bill.subtotalPaise, 100000);
  assert.equal(bill.discountPaise, 10000);
  assert.equal(bill.serviceChargePaise, 4500);
  assert.equal(bill.taxPaise, 4725);
  assert.equal(bill.totalPaise, 99225);
});

test("inclusive GST is extracted from the taxable amount and is not added twice", () => {
  const bill = calculateDiningBill({
    lines: [{ name: "Meal", unit: 105, qty: 1 }],
    config: { taxEnabled: true, gst: 5, taxInclusive: true }
  });
  assert.equal(bill.taxPaise, 500);
  assert.equal(bill.totalPaise, 10500);
});

test("dining bill rejects invalid prices, quantities and percentages", () => {
  assert.throws(() => calculateDiningBill({ lines: [{ unit: -1, qty: 1 }] }), /price/);
  assert.throws(() => calculateDiningBill({ lines: [{ unit: 10, qty: 0 }] }), /quantity/);
  assert.throws(() => calculateDiningBill({ lines: [{ unit: 10, qty: 0.0001 }] }), /precision/);
  assert.throws(() => calculateDiningBill({ lines: [{ unit: 10, qty: 1 }], discountPercent: 101 }), /discount/);
  assert.throws(() => calculateDiningBill({ lines: [{ unit: 10, qty: 1 }], config: { taxEnabled: true, gst: 51 } }), /tax/);
});

test("dining calculation keeps currency arithmetic in integer paise", () => {
  const bill = calculateDiningBill({ lines: [{ unit: 33.33, qty: 3 }] });
  assert.equal(bill.subtotalPaise, 9999);
  assert.equal(bill.totalPaise, 9999);
  assert.equal(bill.total, 99.99);
});


test("dining arithmetic uses the selected ISO currency's minor-unit precision", () => {
  const kwd = calculateDiningBill({ lines: [{ unit: 1.001, qty: 1 }], config: { currencyCode: "KWD" } });
  assert.equal(kwd.minorUnitDigits, 3);
  assert.equal(kwd.minorUnitScale, 1000);
  assert.equal(kwd.subtotalMinor, 1001);
  assert.equal(kwd.totalMinor, 1001);
  assert.equal(kwd.total, 1.001);

  const jpy = calculateDiningBill({ lines: [{ unit: 101, qty: 1 }], config: { currencyCode: "JPY" } });
  assert.equal(jpy.minorUnitDigits, 0);
  assert.equal(jpy.minorUnitScale, 1);
  assert.equal(jpy.totalMinor, 101);
  assert.equal(jpy.total, 101);

  const inr = calculateDiningBill({ lines: [{ unit: 33.33, qty: 3 }], config: { currencyCode: "INR" } });
  assert.equal(inr.minorUnitDigits, 2);
  assert.equal(inr.subtotalMinor, 9999);
  assert.equal(inr.total, 99.99);
});

test("dining arithmetic rejects malformed currency codes instead of silently using paise", () => {
  assert.throws(() => calculateDiningBill({ lines: [{ unit: 1, qty: 1 }], config: { currencyCode: "NOT-A-CURRENCY" } }), /currency/i);
});


test("dining arithmetic uses the selected ISO currency's minor-unit precision", () => {
  const kwd = calculateDiningBill({ lines: [{ unit: 1.001, qty: 1 }], config: { currencyCode: "KWD" } });
  assert.equal(kwd.minorUnitDigits, 3);
  assert.equal(kwd.minorUnitScale, 1000);
  assert.equal(kwd.subtotalMinor, 1001);
  assert.equal(kwd.totalMinor, 1001);
  assert.equal(kwd.total, 1.001);

  const jpy = calculateDiningBill({ lines: [{ unit: 101, qty: 1 }], config: { currencyCode: "JPY" } });
  assert.equal(jpy.minorUnitDigits, 0);
  assert.equal(jpy.minorUnitScale, 1);
  assert.equal(jpy.totalMinor, 101);
  assert.equal(jpy.total, 101);

  const inr = calculateDiningBill({ lines: [{ unit: 33.33, qty: 3 }], config: { currencyCode: "INR" } });
  assert.equal(inr.minorUnitDigits, 2);
  assert.equal(inr.subtotalMinor, 9999);
  assert.equal(inr.total, 99.99);
});

test("dining arithmetic rejects malformed currency codes instead of silently using paise", () => {
  assert.throws(() => calculateDiningBill({ lines: [{ unit: 1, qty: 1 }], config: { currencyCode: "NOT-A-CURRENCY" } }), /currency/i);
});
