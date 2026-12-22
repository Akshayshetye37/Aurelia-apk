const WINDOWS = new Set(["A", "B"]);
const PAYMENT_METHODS = new Set(["AURELIA_UPI", "CASH", "BANK_TRANSFER"]);
const CHARGE_BUCKETS = new Set(["ROOM", "RESTAURANT", "SERVICE"]);
const MAX_AMOUNT_PAISE = 100000000000;
const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));
const isSafeAmount = value => Number.isSafeInteger(value) && Math.abs(value) <= MAX_AMOUNT_PAISE;
const requiredText = (value, label, max = 180) => {
  if (typeof value !== "string" || !value.trim() || value.length > max || /[\u0000-\u001f]/.test(value)) {
    throw new TypeError("Invalid " + label + ".");
  }
  return value.trim();
};
const idempotencyId = (prefix, value) => {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(value)) throw new TypeError("A valid idempotency key is required.");
  return prefix + ":" + value;
};
const newId = prefix => {
  if (!globalThis.crypto?.randomUUID) throw new Error("Secure transaction ID generation is unavailable.");
  return prefix + ":" + globalThis.crypto.randomUUID();
};
const emptyWindow = () => ({ balancePaise: 0, chargePaise: 0, paymentPaise: 0 });
const emptyFolio = (folioId, bookingId) => ({
  id: folioId, bookingId, schemaVersion: 1,
  windows: { A: emptyWindow(), B: emptyWindow() },
  createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
});
const grossOf = row => row.netPaise + row.cgstPaise + row.sgstPaise + row.igstPaise;

function validateTaxProfile(profile) {
  if (!profile || !["INTRA_STATE", "INTER_STATE", "EXEMPT"].includes(profile.supplyType)) {
    throw new TypeError("A configured tax supply profile is required.");
  }
  if (!Number.isSafeInteger(profile.rateBps) || profile.rateBps < 0 || profile.rateBps > 2800) {
    throw new TypeError("A valid configured GST rate in basis points is required.");
  }
  if (profile.supplyType === "EXEMPT" && profile.rateBps !== 0) {
    throw new TypeError("Exempt supplies must use a zero tax rate.");
  }
  return profile;
}

function taxFor(netPaise, profile) {
  validateTaxProfile(profile);
  const total = Math.round(netPaise * profile.rateBps / 10000);
  if (profile.supplyType === "EXEMPT") return { cgstPaise: 0, sgstPaise: 0, igstPaise: 0 };
  if (profile.supplyType === "INTER_STATE") return { cgstPaise: 0, sgstPaise: 0, igstPaise: total };
  const cgstPaise = Math.floor(total / 2);
  return { cgstPaise, sgstPaise: total - cgstPaise, igstPaise: 0 };
}

function makeEvent(identity, entityType, entityId, sequence, eventType, payload) {
  return {
    eventId: newId("evt"), tenantId: identity.tenantId, propertyId: identity.propertyId,
    deviceId: identity.deviceId, entityType, entityId, sequence, eventType,
    schemaVersion: 1, occurredAt: new Date().toISOString(), payload
  };
}

/**
 * Native-only folio domain service. It never falls back to localStorage,
 * sessionStorage, IndexedDB or in-memory business persistence.
 *
 * Ledger rows are append-only. A correction is a new reversal row. The folio
 * aggregate and all associated ledger rows are committed in one SQLCipher batch.
 */
export function createSecureFolioService({ bridge, plugin, identity, ready } = {}) {
  if (!bridge || typeof bridge.fetchEntity !== "function" || typeof bridge.listEntities !== "function" ||
      typeof bridge.mutateEntities !== "function") throw new TypeError("A verified native PMS repository bridge is required.");
  if (!plugin || typeof plugin.lockDatabase !== "function" ||
      typeof plugin.ensureDatabaseUnlocked !== "function") throw new TypeError("Native device authentication is required.");
  if (!identity?.tenantId || !identity?.propertyId || !identity?.deviceId) throw new TypeError("A native device identity is required.");

  async function assertReady() {
    const value = typeof ready === "function" ? await ready() : await ready;
    if (value !== true) throw new Error("Secure folio storage is unavailable. No transaction was recorded.");
  }

  async function authorizeSensitiveAction(action) {
    await assertReady();
    requiredText(action, "authorization action", 80);
    // Force a fresh Android device-credential / strong-biometric challenge.
    // No PIN, password, token or credential is accepted from WebView JavaScript.
    await plugin.lockDatabase();
    const result = await plugin.ensureDatabaseUnlocked();
    if (result?.unlocked !== true || result?.factor !== "android-device-credential") {
      throw new Error("Android device authentication did not authorize this folio action.");
    }
    return true;
  }

  async function load(folioId) {
    await assertReady();
    requiredText(folioId, "folio ID");
    const [folioRow, ledgerRows] = await Promise.all([
      bridge.fetchEntity("folio", folioId),
      bridge.listEntities("ledger")
    ]);
    const ledger = ledgerRows.filter(row => row?.data?.folioId === folioId).map(row => clone(row.data));
    const folio = folioRow ? clone(folioRow.data) : emptyFolio(folioId, "");
    return { folio, ledger, version: folioRow?.version ?? 0 };
  }

  async function commit(folioId, bookingId, entries, mutateFolio, operation) {
    await assertReady();
    const current = await bridge.fetchEntity("folio", folioId);
    const folio = current ? clone(current.data) : emptyFolio(folioId, bookingId);
    if (folio.bookingId && folio.bookingId !== bookingId) throw new Error("Folio and reservation binding mismatch.");
    folio.bookingId = bookingId;
    folio.windows = folio.windows || { A: emptyWindow(), B: emptyWindow() };
    for (const key of ["A", "B"]) {
      folio.windows[key] = { ...emptyWindow(), ...(folio.windows[key] || {}) };
      for (const field of ["balancePaise", "chargePaise", "paymentPaise"]) {
        if (!Number.isSafeInteger(folio.windows[key][field])) throw new Error("Stored folio balance failed integrity validation.");
      }
    }
    mutateFolio(folio);
    folio.updatedAt = new Date().toISOString();
    const changes = [{
      entityType: "folio", entityId: folioId, expectedVersion: current?.version ?? 0,
      eventType: "folio." + operation,
      eventPayload: { operation, entryCount: entries.length },
      mutate: entity => { Object.assign(entity, folio); }
    }];
    for (const entry of entries) {
      if (await bridge.fetchEntity("ledger", entry.id)) throw new Error("Duplicate ledger entry rejected.");
      changes.push({
        entityType: "ledger", entityId: entry.id, expectedVersion: 0,
        eventType: "ledger." + operation,
        eventPayload: { operation, folioId, amountPaise: Math.abs(grossOf(entry)), bucket: entry.bucket },
        mutate: entity => { Object.assign(entity, entry); }
      });
    }
    await bridge.mutateEntities(changes);
    return { folio, entries: clone(entries) };
  }

  function makeEntry({ id = newId("entry"), folioId, bookingId, window, bucket, title, reference,
    netPaise, cgstPaise = 0, sgstPaise = 0, igstPaise = 0, taxRateBps = 0,
    sacCode = "", method = null, relatedEntryId = null, reason = null }) {
    if (!WINDOWS.has(window)) throw new TypeError("Invalid folio window.");
    if (!isSafeAmount(netPaise) || !isSafeAmount(cgstPaise) || !isSafeAmount(sgstPaise) || !isSafeAmount(igstPaise)) {
      throw new TypeError("Folio amounts must be safe integer paise values.");
    }
    const row = {
      id, folioId, bookingId, window, bucket, title: requiredText(title, "description", 160),
      reference: reference ? requiredText(reference, "reference", 120) : "",
      netPaise, cgstPaise, sgstPaise, igstPaise, taxRateBps,
      grossPaise: netPaise + cgstPaise + sgstPaise + igstPaise,
      sacCode: sacCode ? requiredText(sacCode, "SAC code", 16) : "",
      method, relatedEntryId, reason,
      postedAt: new Date().toISOString(), schemaVersion: 1
    };
    if (!isSafeAmount(row.grossPaise)) throw new TypeError("Folio gross amount is outside the supported range.");
    return row;
  }

  async function postCharge(input) {
    await assertReady();
    const folioId = requiredText(input?.folioId, "folio ID");
    const bookingId = requiredText(input?.bookingId, "reservation ID");
    const window = input?.window;
    const bucket = input?.bucket;
    if (!CHARGE_BUCKETS.has(bucket)) throw new TypeError("Unsupported charge category.");
    if (!isSafeAmount(input?.netPaise) || input.netPaise <= 0) throw new TypeError("Charge must be a positive integer paise amount.");
    const profile = validateTaxProfile(input.taxProfile);
    const tax = taxFor(input.netPaise, profile);
    const entry = makeEntry({
      id: idempotencyId("charge", input.idempotencyKey),
      folioId, bookingId, window, bucket, title: input.title, reference: input.reference,
      netPaise: input.netPaise, ...tax, taxRateBps: profile.rateBps, sacCode: profile.sacCode || ""
    });
    return commit(folioId, bookingId, [entry], folio => {
      const target = folio.windows[window];
      target.balancePaise += entry.grossPaise;
      target.chargePaise += entry.grossPaise;
    }, "charge_posted");
  }

  async function recordPayment(input) {
    await authorizeSensitiveAction("folio.payment");
    const folioId = requiredText(input?.folioId, "folio ID");
    const bookingId = requiredText(input?.bookingId, "reservation ID");
    const window = input?.window;
    const method = input?.method;
    if (!PAYMENT_METHODS.has(method)) throw new TypeError("Unsupported payment method. Card pre-authorisation is not enabled.");
    if (input?.verified !== true) throw new Error("Payment requires explicit staff verification before posting.");
    if (!isSafeAmount(input?.amountPaise) || input.amountPaise <= 0) throw new TypeError("Payment must be a positive integer paise amount.");
    if (!WINDOWS.has(window)) throw new TypeError("Invalid folio window.");
    const entry = makeEntry({
      id: idempotencyId("payment", input.idempotencyKey),
      folioId, bookingId, window, bucket: "PAYMENT",
      title: method + " Settlement", reference: input.reference,
      netPaise: -input.amountPaise, method
    });
    return commit(folioId, bookingId, [entry], folio => {
      const balance = folio.windows[window].balancePaise;
      if (balance <= 0 || input.amountPaise > balance) throw new RangeError("Payment exceeds the outstanding balance for this folio window.");
      folio.windows[window].balancePaise -= input.amountPaise;
      folio.windows[window].paymentPaise += input.amountPaise;
    }, "payment_recorded");
  }

  async function transferEntry({ folioId, bookingId, entryId, targetWindow }) {
    await authorizeSensitiveAction("folio.transfer");
    const state = await load(folioId);
    const original = state.ledger.find(row => row.id === entryId);
    if (!original || original.bucket === "PAYMENT" || original.bucket.startsWith("TRANSFER") || original.bucket === "VOID") {
      throw new Error("Only an active charge can be transferred.");
    }
    if (!WINDOWS.has(targetWindow) || targetWindow === original.window) throw new TypeError("Invalid transfer target.");
    if (state.ledger.some(row => row.bucket === "TRANSFER_OUT" && row.relatedEntryId === entryId)) {
      throw new Error("This charge has already been transferred. Transfer it back before reversing.");
    }
    const out = makeEntry({
      folioId, bookingId, window: original.window, bucket: "TRANSFER_OUT",
      title: "Transfer out: " + original.title, reference: "Transfer " + original.id,
      netPaise: -original.netPaise, cgstPaise: -original.cgstPaise,
      sgstPaise: -original.sgstPaise, igstPaise: -original.igstPaise,
      taxRateBps: original.taxRateBps, sacCode: original.sacCode,
      relatedEntryId: original.id
    });
    const into = makeEntry({
      folioId, bookingId, window: targetWindow, bucket: "TRANSFER_IN",
      title: "Transfer in: " + original.title, reference: "Transfer " + original.id,
      netPaise: original.netPaise, cgstPaise: original.cgstPaise,
      sgstPaise: original.sgstPaise, igstPaise: original.igstPaise,
      taxRateBps: original.taxRateBps, sacCode: original.sacCode,
      relatedEntryId: original.id
    });
    return commit(folioId, bookingId, [out, into], folio => {
      folio.windows[original.window].balancePaise -= original.grossPaise;
      folio.windows[targetWindow].balancePaise += original.grossPaise;
    }, "charge_transferred");
  }

  async function reverseEntry({ folioId, bookingId, entryId, reason }) {
    await authorizeSensitiveAction("folio.reverse");
    const state = await load(folioId);
    const original = state.ledger.find(row => row.id === entryId);
    if (!original || original.bucket === "PAYMENT" || original.bucket.startsWith("TRANSFER") || original.bucket === "VOID") {
      throw new Error("Only an active charge can be reversed.");
    }
    if (state.ledger.some(row => row.bucket === "TRANSFER_OUT" && row.relatedEntryId === entryId)) {
      throw new Error("A transferred charge must be returned to its original window before reversal.");
    }
    if (state.ledger.some(row => row.bucket === "VOID" && row.relatedEntryId === entryId)) {
      throw new Error("This charge has already been reversed.");
    }
    const why = requiredText(reason, "reversal reason", 120);
    const reversal = makeEntry({
      id: "reversal:" + original.id, folioId, bookingId, window: original.window,
      bucket: "VOID", title: "Reversal: " + original.title, reference: "Reversal " + original.id,
      netPaise: -original.netPaise, cgstPaise: -original.cgstPaise,
      sgstPaise: -original.sgstPaise, igstPaise: -original.igstPaise,
      taxRateBps: original.taxRateBps, sacCode: original.sacCode,
      relatedEntryId: original.id, reason: why
    });
    return commit(folioId, bookingId, [reversal], folio => {
      folio.windows[original.window].balancePaise -= original.grossPaise;
    }, "charge_reversed");
  }

  async function runNightAudit({ folioId, bookingId, businessDate, window = "A", netPaise, taxProfile, description = "Room tariff" }) {
    await authorizeSensitiveAction("folio.night_audit");
    const date = requiredText(businessDate, "business date", 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new TypeError("Business date must use YYYY-MM-DD.");
    if (!isSafeAmount(netPaise) || netPaise <= 0) throw new TypeError("Night audit charge must be positive integer paise.");
    const id = "night-audit:" + requiredText(folioId, "folio ID") + ":" + date;
    if (await bridge.fetchEntity("ledger", id)) return { alreadyPosted: true };
    const tax = taxFor(netPaise, taxProfile);
    const entry = makeEntry({
      id, folioId, bookingId, window, bucket: "ROOM", title: description,
      reference: "NIGHT-AUDIT-" + date, netPaise, ...tax,
      taxRateBps: taxProfile.rateBps, sacCode: taxProfile.sacCode || ""
    });
    const result = await commit(folioId, bookingId, [entry], folio => {
      folio.windows[window].balancePaise += entry.grossPaise;
      folio.windows[window].chargePaise += entry.grossPaise;
    }, "night_audit_posted");
    return { ...result, alreadyPosted: false };
  }

  async function totals(folioId) {
    const { folio } = await load(folioId);
    const a = folio.windows.A.balancePaise, b = folio.windows.B.balancePaise;
    return { companyBalancePaise: a, guestBalancePaise: b, totalBalancePaise: a + b };
  }

  return Object.freeze({
    load, totals, postCharge, recordPayment, transferEntry, reverseEntry, runNightAudit,
    authorizeSensitiveAction
  });
}

export async function bootstrapSecureFolio() {
  const ready = globalThis.AureliaPmsStorageReady;
  if (!ready || typeof ready.then !== "function" || await ready !== true) {
    throw new Error("Aurelia SQLCipher storage is not ready. Folio access is blocked.");
  }
  const capacitor = globalThis.Capacitor;
  if (!capacitor || typeof capacitor.registerPlugin !== "function") throw new Error("Native PMS storage is unavailable.");
  const plugin = capacitor.registerPlugin("CapacitorPmsStorage");
  const identityResult = await plugin.getOrCreateLocalIdentity();
  const identity = identityResult?.identity;
  if (!identity?.tenantId || !identity?.propertyId || !identity?.deviceId) throw new Error("Native PMS identity is invalid.");
  const { CapacitorPmsStorageClient } = await import("../storage/capacitor-pms-storage.mjs");
  const { PmsRepositoryBridge } = await import("../storage/pms-repository-bridge.mjs");
  const storage = new CapacitorPmsStorageClient(plugin);
  const bridge = new PmsRepositoryBridge({
    tenantId: identity.tenantId, propertyId: identity.propertyId, deviceId: identity.deviceId
  }).bindActiveEngine(storage, identity);
  const service = createSecureFolioService({ bridge, plugin, identity, ready: () => globalThis.AureliaPmsStorageReady });
  return service;
}
