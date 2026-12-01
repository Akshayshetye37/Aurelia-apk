const clean = (value, max = 180) =>
  String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);

function money(value, label) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0 || Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-7) {
    throw new TypeError(label + " must be a valid non-negative currency amount");
  }
  return Math.round(amount * 100) / 100;
}

/**
 * Preserve a known negotiated booking snapshot. Only legacy bookings with a
 * missing/invalid snapshot may inherit the currently configured room tariff.
 */
export function resolveRoomRateSnapshot(booking, room, resolvedAt = new Date().toISOString()) {
  if (!booking || typeof booking !== "object" || !room || typeof room !== "object") return null;
  const existing = Number(booking.roomRate);
  if (booking.legacyRateReviewRequired !== true &&
      booking.roomRate != null && Number.isFinite(existing) && existing > 0) {
    return { ...booking };
  }
  if (booking.roomRate != null && Number.isFinite(existing) && existing > 0) return null;
  const configuredRate = Number(room.r);
  if (!Number.isFinite(configuredRate) || configuredRate <= 0 || configuredRate > 1000000) return null;
  const roomName = clean(room.t || room.type || "Room", 80);
  return {
    ...booking,
    roomRate: Math.round(configuredRate * 100) / 100,
    legacyRateReviewRequired: false,
    legacyRateVerifiedAt: resolvedAt,
    legacyRateVerifiedBy: "ROOM_RATE_CONFIGURATION",
    legacyRateSourceNote: "Automatically recovered from configured tariff for " + roomName,
    roomRateSource: "ROOM_RATE_CONFIGURATION_FALLBACK"
  };
}

/**
 * Create a receipt for one concrete payment row. Folio totals are supplied by
 * the canonical PMS accounting calculation; this module never recomputes tax
 * or booking charges independently.
 */
export function buildPaymentReceiptSnapshot({
  booking, payment, paymentIndex, payments = [], folioTotal,
  property = {}, issuedAt = new Date().toISOString()
} = {}) {
  if (!booking || typeof booking !== "object") throw new TypeError("Receipt booking is required");
  if (!Array.isArray(payments) || !Number.isInteger(paymentIndex) ||
      paymentIndex < 0 || paymentIndex >= payments.length) {
    throw new TypeError("Receipt payment selection does not match the folio");
  }
  const selected = payments[paymentIndex];
  if (selected?.reversedAt || selected?.reversed === true) throw new TypeError("A reversed payment cannot produce a receipt");
  if (!payment || selected !== payment && (
    Number(selected?.a) !== Number(payment?.a) ||
    clean(selected?.m, 80) !== clean(payment?.m, 80) ||
    clean(selected?.r, 100) !== clean(payment?.r, 100) ||
    clean(selected?.at, 50) !== clean(payment?.at, 50)
  )) throw new TypeError("Receipt payment selection does not match the folio");
  if (payment.reversedAt || payment.reversed === true) throw new TypeError("A reversed payment cannot produce a receipt");
  const amountReceived = money(payment.a ?? payment.amount, "Payment amount");
  if (!(amountReceived > 0)) throw new TypeError("Receipt payment amount must be greater than zero");
  const total = folioTotal == null ? null : money(folioTotal, "Folio total");
  const paidToDate = payments.slice(0, paymentIndex + 1).reduce((sum, row) => {
    if (row?.reversedAt || row?.reversed === true) return sum;
    return Math.round((sum + money(row?.a ?? row?.amount, "Recorded payment")) * 100) / 100;
  }, 0);
  return {
    receiptNumber: "RCP-" + clean(booking.id, 40) + "-" + String(paymentIndex + 1).padStart(4, "0"),
    issuedAt: clean(issuedAt, 50),
    guestName: clean(booking.g, 120),
    guestPhone: clean(booking.phone || booking.ph || "", 40),
    roomNumber: clean(booking.room, 30),
    checkIn: booking.in,
    checkOut: booking.out,
    paymentDate: clean(payment.at, 50),
    paymentMethod: clean(payment.m || payment.method || "Payment", 80),
    paymentReference: clean(payment.r || payment.reference || "", 100),
    amountReceived,
    folioTotal: total,
    paidToDate,
    balanceAfterPayment: total == null ? null : Math.max(0, Math.round((total - paidToDate) * 100) / 100),
    property: {
      name: clean(property.name || "Aurelia PMS", 120),
      address: clean(property.address || property.addr || "", 240),
      phone: clean(property.phone || "", 60),
      gstin: clean(property.gstin || property.tax || "", 40),
      logoDataUrl: /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]{1,400000}$/.test(String(property.logoDataUrl || "")) ? property.logoDataUrl : ""
    }
  };
}
