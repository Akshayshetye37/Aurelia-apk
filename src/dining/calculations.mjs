export function currencyMinorUnitDigits(currencyCode = "INR") {
  const code = String(currencyCode || "").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) {
    throw new TypeError("Dining currency code must be a valid ISO 4217 code.");
  }
  try {
    const digits = new Intl.NumberFormat("en", { style: "currency", currency: code })
      .resolvedOptions().maximumFractionDigits;
    if (!Number.isInteger(digits) || digits < 0 || digits > 3) {
      throw new RangeError("Dining currency minor-unit precision is unsupported.");
    }
    return digits;
  } catch (error) {
    throw new TypeError("Dining currency code is not supported.", { cause: error });
  }
}

export function currencyAmountToMinorUnits(value, currencyCode = "INR") {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || Math.abs(number) > 1_000_000_000) {
    throw new TypeError("Dining price and amount values must be finite, non-negative and within the supported limit.");
  }
  return Math.round(number * (10 ** currencyMinorUnitDigits(currencyCode)));
}

export function roundCurrencyAmount(value, currencyCode = "INR") {
  const digits = currencyMinorUnitDigits(currencyCode);
  return currencyAmountToMinorUnits(value, currencyCode) / (10 ** digits);
}

const percent = (value, label, maximum = 100) => {
  const number = value == null || value === "" ? 0 : Number(value);
  if (!Number.isFinite(number) || number < 0 || number > maximum) {
    throw new RangeError("Dining " + label + " percentage must be between 0 and " + maximum + ".");
  }
  return number;
};
const roundPercent = (amountMinor, rate) => Math.round(amountMinor * rate / 100);

export function calculateDiningBill({ lines, discountPercent = 0, config = {} } = {}) {
  if (!Array.isArray(lines)) throw new TypeError("Dining bill lines must be an array.");
  const currencyCode = String(config.currencyCode || "INR").trim().toUpperCase();
  const minorUnitDigits = currencyMinorUnitDigits(currencyCode);
  const minorUnitScale = 10 ** minorUnitDigits;
  const subtotalMinor = lines.reduce((total, line) => {
    if (!line || typeof line !== "object" || Array.isArray(line)) {
      throw new TypeError("Dining bill contains an invalid line.");
    }
    const unitMinor = currencyAmountToMinorUnits(line.unit ?? line.price, currencyCode);
    const quantity = Number(line.qty);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new RangeError("Dining line quantity must be greater than zero.");
    }
    if (Math.abs(quantity * 1000 - Math.round(quantity * 1000)) > 1e-7) {
      throw new RangeError("Dining quantity precision is limited to three decimal places.");
    }
    const lineMinor = Math.round(unitMinor * quantity);
    if (!Number.isSafeInteger(total + lineMinor) || total + lineMinor > 9_000_000_000_000) {
      throw new RangeError("Dining bill exceeds the supported total.");
    }
    return total + lineMinor;
  }, 0);

  const discountRate = percent(discountPercent, "discount");
  const discountMinor = Math.min(subtotalMinor, roundPercent(subtotalMinor, discountRate));
  const afterDiscountMinor = subtotalMinor - discountMinor;
  const serviceRate = config.serviceChargeEnabled === true
    ? percent(config.serviceChargePercent, "service charge", 30) : 0;
  const serviceChargeMinor = roundPercent(afterDiscountMinor, serviceRate);
  const taxableMinor = afterDiscountMinor + serviceChargeMinor;
  const taxEnabled = config.taxEnabled === true;
  const taxRate = taxEnabled ? percent(config.gst, "tax", 50) : 0;
  const taxInclusive = taxEnabled && config.taxInclusive === true;
  const taxMinor = taxInclusive
    ? (taxRate ? Math.round(taxableMinor * taxRate / (100 + taxRate)) : 0)
    : roundPercent(taxableMinor, taxRate);
  const totalMinor = taxInclusive ? taxableMinor : taxableMinor + taxMinor;

  const result = {
    currencyCode,
    minorUnitDigits,
    minorUnitScale,
    subtotalMinor,
    discountMinor,
    serviceChargeMinor,
    taxableMinor,
    taxMinor,
    totalMinor,
    subtotal: subtotalMinor / minorUnitScale,
    discount: discountMinor / minorUnitScale,
    serviceCharge: serviceChargeMinor / minorUnitScale,
    taxable: taxableMinor / minorUnitScale,
    tax: taxMinor / minorUnitScale,
    total: totalMinor / minorUnitScale,
    discountPercent: discountRate,
    serviceChargePercent: serviceRate,
    taxPercent: taxRate,
    taxInclusive
  };

  // Preserve the original public field names for two-decimal currencies.
  if (minorUnitDigits === 2) {
    Object.assign(result, {
      subtotalPaise: subtotalMinor,
      discountPaise: discountMinor,
      serviceChargePaise: serviceChargeMinor,
      taxablePaise: taxableMinor,
      taxPaise: taxMinor,
      totalPaise: totalMinor
    });
  }
  return Object.freeze(result);
}
