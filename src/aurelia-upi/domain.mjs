/**
 * Aurelia UPI domain model.
 * Direct UPI only: a QR, app intent or customer claim is never settlement proof.
 */
export const AURELIA_UPI_POLICY = Object.freeze({
  rail: "AURELIA_UPI",
  currency: "INR",
  enabledRails: Object.freeze(["AURELIA_UPI"]),
  externalPaymentGateways: false,
  automaticSettlement: false,
  paymentWindowMs: 5 * 60 * 1000,
  verificationWindowMs: 30 * 1000
});

export const SESSION_STATUS = Object.freeze({
  CREATED: "CREATED",
  QUEUED: "QUEUED",
  ACTIVE: "ACTIVE",
  PROCESSING: "PROCESSING",
  REVIEW_REQUIRED: "REVIEW_REQUIRED",
  CONFIRMED: "CONFIRMED",
  EXPIRED: "EXPIRED",
  CANCELLED: "CANCELLED",
  REJECTED: "REJECTED"
});

const TRANSITIONS = Object.freeze({
  CREATED: new Set(["QUEUED", "ACTIVE", "CANCELLED"]),
  QUEUED: new Set(["ACTIVE", "EXPIRED", "CANCELLED"]),
  ACTIVE: new Set(["PROCESSING", "REVIEW_REQUIRED", "EXPIRED", "CANCELLED"]),
  PROCESSING: new Set(["REVIEW_REQUIRED", "EXPIRED", "CANCELLED"]),
  REVIEW_REQUIRED: new Set(["CONFIRMED", "REJECTED", "CANCELLED"]),
  EXPIRED: new Set(["REVIEW_REQUIRED"]),
  CANCELLED: new Set(["REVIEW_REQUIRED"]),
  CONFIRMED: new Set(),
  REJECTED: new Set()
});

const MAX_AMOUNT_PAISE = 100_000_000_000;
const DEFAULT_ACTIVE_WINDOW_MS = 5 * 60 * 1000;
const DEFAULT_PROCESSING_GRACE_MS = 30 * 1000;

export function parseMoneyToPaise(value) {
  const raw = String(value ?? "").trim().replace(/[₹,\s]/g, "");
  const match = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(raw);
  if (!match) throw new TypeError("Enter a valid INR amount with up to two decimal places.");
  const rupees = Number(match[1]);
  const paise = Number((match[2] || "").padEnd(2, "0") || "0");
  const total = rupees * 100 + paise;
  if (!Number.isSafeInteger(total) || total <= 0 || total > MAX_AMOUNT_PAISE) {
    throw new RangeError("The payment amount is outside the supported Aurelia UPI limit.");
  }
  return total;
}

export function formatPaise(amountPaise) {
  if (!Number.isSafeInteger(amountPaise) || amountPaise < 0) {
    throw new TypeError("amountPaise must be a non-negative safe integer.");
  }
  return "₹" + (amountPaise / 100).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

export function normalizeVpa(value) {
  const vpa = String(value || "").trim();
  if (vpa.length > 128 || !/^[A-Za-z0-9._-]{2,64}@[A-Za-z0-9.-]{2,64}$/.test(vpa)) {
    throw new TypeError("Enter a valid Aurelia UPI ID (VPA) in name@bank format.");
  }
  return vpa;
}

function safeText(value, max, label) {
  const text = String(value ?? "").trim();
  if (!text || text.length > max || /[\u0000-\u001f\u007f]/.test(text)) {
    throw new TypeError(label + " is invalid.");
  }
  return text;
}

function makeId(prefix) {
  const uuid = globalThis.crypto?.randomUUID?.();
  if (uuid) return prefix + "_" + uuid;
  const bytes = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return prefix + "_" + Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}

export function buildUpiIntent({
  vpa, payeeName, amountPaise, reference, note = "Aurelia UPI payment"
} = {}) {
  const pa = normalizeVpa(vpa);
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0 || amountPaise > MAX_AMOUNT_PAISE) {
    throw new TypeError("A positive integer amount in paise is required.");
  }
  const pn = safeText(payeeName || "Aurelia", 80, "Payee name");
  const tr = safeText(reference, 64, "Aurelia UPI reference");
  const tn = safeText(note, 80, "Payment note");
  const params = new URLSearchParams({
    pa, pn, am: (amountPaise / 100).toFixed(2), cu: "INR", tr, tn
  });
  return "upi://pay?" + params.toString();
}

export function createPaymentSession(input = {}, nowMs = Date.now()) {
  const currencyCode = String(input.currencyCode || input.currency || "INR").trim().toUpperCase();
  if (currencyCode !== "INR") {
    const error = new Error("Aurelia UPI is available only for INR properties.");
    error.code = "UPI_CURRENCY_UNSUPPORTED";
    throw error;
  }
  const amountPaise = Number.isSafeInteger(input.amountPaise)
    ? input.amountPaise : parseMoneyToPaise(input.amount);
  const vpa = normalizeVpa(input.vpa);
  const id = input.id || makeId("aup");
  const reference = safeText(input.reference || ("AUR" + id.replace(/[^A-Za-z0-9]/g, "").slice(-18).toUpperCase()), 64, "Reference");
  const session = {
    id,
    kind: ["folio", "restaurant", "general"].includes(input.kind) ? input.kind : "general",
    bookingId: input.bookingId == null ? null : safeText(input.bookingId, 128, "Booking ID"),
    tableId: input.tableId == null ? null : safeText(input.tableId, 64, "Table ID"),
    guestName: String(input.guestName || "").trim().slice(0, 100),
    guestPhone: (() => {
      const phone = String(input.guestPhone ?? "").trim();
      if (phone.length > 20 || /[\x00-\x1f\x7f]/.test(phone)) {
        throw new TypeError("Guest phone is invalid.");
      }
      return phone;
    })(),
    room: String(input.room || "").trim().slice(0, 64),
    amountPaise,
    currency: "INR",
    rail: "AURELIA_UPI",
    vpa,
    payeeName: safeText(input.payeeName || "Aurelia", 80, "Payee name"),
    reference,
    note: String(input.note || "Aurelia UPI payment").trim().slice(0, 80),
    status: SESSION_STATUS.CREATED,
    createdAt: new Date(nowMs).toISOString(),
    expiresAt: null,
    verificationExpiresAt: null,
    customerMarkedPaidAt: null,
    observedEvidenceId: null,
    confirmedAt: null,
    confirmedBy: null,
    transactionReference: null,
    queuePosition: null,
    previewOnly: false
  };
  session.upiUri = buildUpiIntent({
    vpa: session.vpa, payeeName: session.payeeName,
    amountPaise, reference, note: session.note
  });
  return session;
}

export function transitionSession(session, nextStatus, patch = {}, nowMs = Date.now()) {
  if (!session || !Object.hasOwn(TRANSITIONS, session.status)) {
    throw new TypeError("Unknown Aurelia UPI session state.");
  }
  if (!TRANSITIONS[session.status].has(nextStatus)) {
    const error = new Error("Illegal Aurelia UPI transition: " + session.status + " → " + nextStatus);
    error.code = "AURELIA_UPI_ILLEGAL_TRANSITION";
    throw error;
  }
  if (nextStatus === SESSION_STATUS.CONFIRMED && patch.manualVerified !== true) {
    const error = new Error("Aurelia UPI settlement requires explicit operator verification.");
    error.code = "AURELIA_UPI_MANUAL_VERIFICATION_REQUIRED";
    throw error;
  }
  const protectedFields = new Set([
    "id", "kind", "bookingId", "tableId", "guestName", "guestPhone", "room",
    "amountPaise", "currency", "rail", "vpa", "payeeName", "reference",
    "note", "createdAt", "upiUri"
  ]);
  for (const key of Object.keys(patch)) {
    if (protectedFields.has(key)) throw new TypeError("Immutable Aurelia UPI field: " + key);
  }
  return {
    ...session,
    ...patch,
    status: nextStatus,
    updatedAt: new Date(nowMs).toISOString()
  };
}

export function markCustomerPaid(session, nowMs = Date.now(), verificationWindowMs = DEFAULT_PROCESSING_GRACE_MS) {
  if (!session || session.status !== SESSION_STATUS.ACTIVE) {
    throw new TypeError("Only the active Aurelia UPI request can be marked as customer-reported paid.");
  }
  return transitionSession(session, SESSION_STATUS.PROCESSING, {
    customerMarkedPaidAt: new Date(nowMs).toISOString(),
    verificationExpiresAt: new Date(nowMs + verificationWindowMs).toISOString()
  }, nowMs);
}

export function enqueueSession(sessions, session, {
  nowMs = Date.now(), activeWindowMs = DEFAULT_ACTIVE_WINDOW_MS
} = {}) {
  const rows = (Array.isArray(sessions) ? sessions : []).map(row => ({ ...row }));
  const key = session.vpa.toLowerCase();
  const sameVpa = rows.filter(row => String(row.vpa || "").toLowerCase() === key);
  const hasOwner = sameVpa.some(row =>
    ["ACTIVE", "PROCESSING", "REVIEW_REQUIRED"].includes(row.status)
  );
  const queuedBefore = sameVpa.filter(row => row.status === "QUEUED").length;
  if (hasOwner || queuedBefore > 0) {
    const queued = transitionSession(session, "QUEUED", {
      queuePosition: queuedBefore + 1
    }, nowMs);
    const updated = rows.concat(queued);
    // If the previous owner has just been released, promote the oldest existing
    // request before admitting the new request to the active slot.
    return hasOwner ? updated : promoteNextSession(updated, key, { nowMs, activeWindowMs }).sessions;
  }
  return rows.concat(transitionSession(session, "ACTIVE", {
    expiresAt: new Date(nowMs + activeWindowMs).toISOString(),
    queuePosition: 0
  }, nowMs));
}

export function promoteNextSession(sessions, vpa, {
  nowMs = Date.now(), activeWindowMs = DEFAULT_ACTIVE_WINDOW_MS
} = {}) {
  const rows = (Array.isArray(sessions) ? sessions : []).map(row => ({ ...row }));
  const key = String(vpa || "").toLowerCase();
  if (rows.some(row => row.vpa.toLowerCase() === key && ["ACTIVE", "PROCESSING", "REVIEW_REQUIRED"].includes(row.status))) {
    return { sessions: rows, promoted: null };
  }
  const next = rows
    .filter(row => row.vpa.toLowerCase() === key && row.status === "QUEUED")
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))[0];
  if (!next) return { sessions: rows, promoted: null };
  const promoted = transitionSession(next, "ACTIVE", {
    expiresAt: new Date(nowMs + activeWindowMs).toISOString(),
    queuePosition: 0
  }, nowMs);
  const updated = rows.map(row => row.id === promoted.id ? promoted : row);
  let position = 0;
  for (const row of updated
    .filter(row => row.vpa.toLowerCase() === key && row.status === "QUEUED")
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))) {
    row.queuePosition = ++position;
  }
  return { sessions: updated, promoted };
}

export function matchEvidenceToSessions(evidence, sessions, {
  matchWindowMs = 5 * 60 * 1000,
  processingGraceMs = DEFAULT_PROCESSING_GRACE_MS
} = {}) {
  if (!evidence || !Number.isSafeInteger(evidence.amountPaise) || evidence.amountPaise <= 0) {
    return { decision: "UNMATCHED", reason: "invalid_evidence", candidates: [] };
  }
  const receivedAt = Date.parse(evidence.receivedAt);
  if (!Number.isFinite(receivedAt)) return { decision: "UNMATCHED", reason: "invalid_timestamp", candidates: [] };
  const candidates = (Array.isArray(sessions) ? sessions : []).filter(session => {
    // Alerts are suggested only when they identify the exact named guest and an open folio.
    // Amount-only matches, dining tickets and general collections are never assigned to a room guest.
    if (session.kind !== "folio" || session.bookingId == null || !String(session.guestName || "").trim()) return false;
    const guestName = String(session.guestName).trim().replace(/\s+/g, " ").toLocaleLowerCase();
    const senderName = String(evidence.senderName || "").trim().replace(/\s+/g, " ").toLocaleLowerCase();
    const alertText = String(evidence.rawText || "").replace(/\s+/g, " ").toLocaleLowerCase();
    const identityMatches = senderName
      ? senderName === guestName
      : (() => {
          const index = alertText.indexOf(guestName);
          if (index < 0) return false;
          const word = character => !!character && /[\p{L}\p{N}]/u.test(character);
          return !word(alertText[index - 1]) && !word(alertText[index + guestName.length]);
        })();
    if (!identityMatches) return false;
    if (session.currency !== "INR" || session.rail !== "AURELIA_UPI" ||
        session.amountPaise !== evidence.amountPaise) return false;
    const createdAt = Date.parse(session.createdAt);
    const expiryValues = [session.expiresAt, session.verificationExpiresAt].filter(Boolean).map(Date.parse).filter(Number.isFinite);
    const expiresAt = expiryValues.length ? Math.max(...expiryValues) : createdAt + matchWindowMs;
    if (!Number.isFinite(createdAt) || !Number.isFinite(expiresAt)) return false;
    if (receivedAt < createdAt - 60_000 || receivedAt > expiresAt + processingGraceMs) return false;
    return ["ACTIVE", "PROCESSING", "REVIEW_REQUIRED", "EXPIRED", "CANCELLED"].includes(session.status);
  });
  if (candidates.length > 1) {
    return { decision: "AMBIGUOUS", reason: "multiple_exact_amount_time_candidates", candidates };
  }
  if (candidates.length === 1) {
    const session = candidates[0];
    const exactUtr = !!(evidence.utr && session.customerUtr &&
      evidence.utr.toUpperCase() === String(session.customerUtr).toUpperCase());
    return {
      decision: "REVIEW_REQUIRED",
      reason: exactUtr ? "exact_utr_and_amount" : "unique_amount_time_candidate",
      suggestedSessionId: session.id,
      candidates,
      exactUtr
    };
  }
  return { decision: "UNMATCHED", reason: "no_exact_amount_time_candidate", candidates: [] };
}


export function normalizeGuestName(value) {
  return String(value || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("en-IN").replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
}

export function createRefundRecord({
  paymentId, amountPaise, capturedPaise, alreadyRefundedPaise = 0, reason = ""
} = {}, nowMs = Date.now()) {
  const amount = Number(amountPaise);
  const captured = Number(capturedPaise);
  const alreadyRefunded = Number(alreadyRefundedPaise);
  if (!paymentId || !Number.isSafeInteger(amount) || amount <= 0 ||
      !Number.isSafeInteger(captured) || captured <= 0 ||
      !Number.isSafeInteger(alreadyRefunded) || alreadyRefunded < 0 ||
      amount + alreadyRefunded > captured) {
    throw new TypeError("The cumulative refund amount cannot exceed the confirmed Aurelia UPI payment amount.");
  }
  return {
    id: makeId("ref"),
    paymentId: safeText(paymentId, 128, "Payment ID"),
    amountPaise: amount,
    currency: "INR",
    status: "MANUAL_TRANSFER_REQUIRED",
    reason: String(reason).trim().slice(0, 240),
    transferReference: null,
    confirmedBy: null,
    createdAt: new Date(nowMs).toISOString(),
    rail: "AURELIA_UPI"
  };
}

export function completeRefundRecord(refund, {
  transferReference, manualVerified
} = {}, nowMs = Date.now()) {
  if (!refund || refund.status !== "MANUAL_TRANSFER_REQUIRED") {
    throw new TypeError("Only an outstanding manual Aurelia UPI refund can be completed.");
  }
  if (manualVerified !== true) {
    throw new TypeError("Refund completion requires explicit operator verification.");
  }
  const reference = String(transferReference || "").trim().toUpperCase();
  if (reference && (!/^[A-Z0-9]{8,30}$/.test(reference) || reference.length > 30)) {
    throw new TypeError("Enter a valid UTR / RRN (8–30 letters or digits), or leave it blank.");
  }
  return {
    ...refund,
    status: "REFUND_RECORDED",
    transferReference: reference || null,
    confirmedBy: "LOCAL_OPERATOR",
    manualVerified: true,
    completedAt: new Date(nowMs).toISOString()
  };
}

export function isLegalSessionTransition(from, to) {
  return !!TRANSITIONS[from]?.has(to);
}
