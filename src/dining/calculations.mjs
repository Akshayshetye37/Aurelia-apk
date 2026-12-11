const toPaise = value => {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || Math.abs(number) > 1_000_000_000) {
    throw new TypeError("Dining price and amount values must be finite, non-negative and within the supported limit.");
  }
  return Math.round(number * 100);
};
const percent = (value, label, maximum = 100) => {
  const number = value == null || value === "" ? 0 : Number(value);
  if (!Number.isFinite(number) || number < 0 || number > maximum) {
    throw new RangeError("Dining " + label + " percentage must be between 0 and " + maximum + ".");
  }
  return number;
};
const roundPercent = (amountPaise, rate) => Math.round(amountPaise * rate / 100);

export function calculateDiningBill({ lines, discountPercent = 0, config = {} } = {}) {
  if (!Array.isArray(lines)) throw new TypeError("Dining bill lines must be an array.");
  const subtotalPaise = lines.reduce((total, line) => {
    if (!line || typeof line !== "object" || Array.isArray(line)) {
      throw new TypeError("Dining bill contains an invalid line.");
    }
    const unitPaise = toPaise(line.unit ?? line.price);
    const quantity = Number(line.qty);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new RangeError("Dining line quantity must be greater than zero.");
    }
    if (Math.abs(quantity * 1000 - Math.round(quantity * 1000)) > 1e-7) {
      throw new RangeError("Dining quantity precision is limited to three decimal places.");
    }
    const linePaise = Math.round(unitPaise * quantity);
    if (!Number.isSafeInteger(total + linePaise) || total + linePaise > 9_000_000_000_000) {
      throw new RangeError("Dining bill exceeds the supported total.");
    }
    return total + linePaise;
  }, 0);

  const discountRate = percent(discountPercent, "discount");
  const discountPaise = Math.min(subtotalPaise, roundPercent(subtotalPaise, discountRate));
  const afterDiscountPaise = subtotalPaise - discountPaise;
  const serviceRate = config.serviceChargeEnabled === true
    ? percent(config.serviceChargePercent, "service charge", 30) : 0;
  const serviceChargePaise = roundPercent(afterDiscountPaise, serviceRate);
  const taxablePaise = afterDiscountPaise + serviceChargePaise;
  const taxEnabled = config.taxEnabled === true;
  const taxRate = taxEnabled ? percent(config.gst, "tax", 50) : 0;
  const taxInclusive = taxEnabled && config.taxInclusive === true;
  const taxPaise = taxInclusive
    ? (taxRate ? Math.round(taxablePaise * taxRate / (100 + taxRate)) : 0)
    : roundPercent(taxablePaise, taxRate);
  const totalPaise = taxInclusive ? taxablePaise : taxablePaise + taxPaise;

  return Object.freeze({
    subtotalPaise,
    discountPaise,
    serviceChargePaise,
    taxablePaise,
    taxPaise,
    totalPaise,
    subtotal: subtotalPaise / 100,
    discount: discountPaise / 100,
    serviceCharge: serviceChargePaise / 100,
    taxable: taxablePaise / 100,
    tax: taxPaise / 100,
    total: totalPaise / 100,
    discountPercent: discountRate,
    serviceChargePercent: serviceRate,
    taxPercent: taxRate,
    taxInclusive
  });
}
