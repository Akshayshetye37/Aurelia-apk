import test from "node:test";
import assert from "node:assert/strict";
import { createSecureFolioService } from "../src/folios/secure-folio.mjs";

function harness() {
  const entities = new Map();
  const bridge = {
    async fetchEntity(type, id) { return entities.get(type + ":" + id) || null; },
    async listEntities(type) { return [...entities.values()].filter(row => row.type === type); },
    async mutateEntities(changes) {
      for (const change of changes) {
        const key = change.entityType + ":" + change.entityId;
        const old = entities.get(key);
        assert.equal(old?.version ?? 0, change.expectedVersion);
      }
      for (const change of changes) {
        const key = change.entityType + ":" + change.entityId;
        const old = entities.get(key);
        const data = old ? structuredClone(old.data) : { id: change.entityId };
        change.mutate(data);
        const entity = { id: change.entityId, type: change.entityType, version: (old?.version ?? 0) + 1, data };
        entities.set(key, entity);
      }
      return { entities: changes.map(change => entities.get(change.entityType + ":" + change.entityId)) };
    }
  };
  let authCalls = 0;
  const plugin = {
    async lockDatabase() { authCalls++; },
    async ensureDatabaseUnlocked() { return { unlocked: true, factor: "android-device-credential" }; }
  };
  const service = createSecureFolioService({
    bridge, plugin, identity: { tenantId: "tenant_local", propertyId: "property_local", deviceId: "device_local" },
    ready: async () => true
  });
  return { service, entities, get authCalls() { return authCalls; } };
}

const tax = { supplyType: "INTRA_STATE", rateBps: 500, sacCode: "996331" };
const base = { folioId: "folio:booking-1", bookingId: "booking-1", window: "B" };

test("folio posting uses integer paise and atomically persists folio plus immutable ledger entry", async () => {
  const h = harness();
  const result = await h.service.postCharge({ ...base, bucket: "RESTAURANT", title: "Dinner", idempotencyKey: "kot-509", netPaise: 10001, taxProfile: tax });
  assert.equal(result.entries[0].cgstPaise, 250);
  assert.equal(result.entries[0].sgstPaise, 251);
  assert.equal((await h.service.totals(base.folioId)).totalBalancePaise, 10502);
  assert.ok(h.entities.has("ledger:" + result.entries[0].id));
});

test("payments are restricted to approved methods, require verification and cannot over-settle", async () => {
  const h = harness();
  await h.service.postCharge({ ...base, bucket: "ROOM", title: "Room", idempotencyKey: "room-night-1", netPaise: 10000, taxProfile: { supplyType: "EXEMPT", rateBps: 0 } });
  await assert.rejects(h.service.recordPayment({ ...base, method: "CARD", idempotencyKey: "pay-card", amountPaise: 1000, verified: true }), /Unsupported payment method/);
  await assert.rejects(h.service.recordPayment({ ...base, method: "CASH", idempotencyKey: "pay-unverified", amountPaise: 1000, verified: false }), /explicit staff verification/);
  await assert.rejects(h.service.recordPayment({ ...base, method: "CASH", idempotencyKey: "pay-over", amountPaise: 10001, verified: true }), /exceeds the outstanding balance/);
  await h.service.recordPayment({ ...base, method: "CASH", idempotencyKey: "pay-ok", amountPaise: 10000, verified: true });
  assert.equal((await h.service.totals(base.folioId)).totalBalancePaise, 0);
  assert.equal(h.authCalls, 1);
});

test("transfers and reversals require a fresh native device-authentication challenge", async () => {
  const h = harness();
  const charge = await h.service.postCharge({ ...base, bucket: "ROOM", title: "Room", idempotencyKey: "room-1", netPaise: 10000, taxProfile: { supplyType: "EXEMPT", rateBps: 0 } });
  await h.service.transferEntry({ ...base, entryId: charge.entries[0].id, targetWindow: "A" });
  assert.equal(h.authCalls, 1);
  assert.equal((await h.service.totals(base.folioId)).companyBalancePaise, 10000);
  const second = await h.service.postCharge({ ...base, bucket: "ROOM", title: "Second room charge", idempotencyKey: "room-2", netPaise: 10000, taxProfile: { supplyType: "EXEMPT", rateBps: 0 } });
  await h.service.reverseEntry({ ...base, entryId: second.entries[0].id, reason: "Posting error" });
  assert.equal(h.authCalls, 2);
  assert.equal((await h.service.totals(base.folioId)).totalBalancePaise, 10000);
});

test("night audit is idempotent for a folio and business date", async () => {
  const h = harness();
  const input = { ...base, businessDate: "2026-12-22", netPaise: 10000, taxProfile: { supplyType: "EXEMPT", rateBps: 0 } };
  const first = await h.service.runNightAudit(input);
  const second = await h.service.runNightAudit(input);
  assert.equal(first.alreadyPosted, false);
  assert.equal(second.alreadyPosted, true);
  assert.equal((await h.service.load(base.folioId)).ledger.length, 1);
  assert.equal(h.authCalls, 1);
});

test("native storage and authorization fail closed without browser persistence fallback", async () => {
  const h = harness();
  const noReady = createSecureFolioService({
    bridge: { fetchEntity: async () => null, listEntities: async () => [], mutateEntities: async () => ({}) },
    plugin: h.service && { lockDatabase: async () => {}, ensureDatabaseUnlocked: async () => ({ unlocked: true, factor: "android-device-credential" }) },
    identity: { tenantId: "t", propertyId: "p", deviceId: "d" }, ready: async () => false
  });
  await assert.rejects(noReady.load(base.folioId), /storage is unavailable/);
  const noAuth = createSecureFolioService({
    bridge: { fetchEntity: async () => null, listEntities: async () => [], mutateEntities: async () => ({}) },
    plugin: { lockDatabase: async () => {}, ensureDatabaseUnlocked: async () => ({ unlocked: false }) },
    identity: { tenantId: "t", propertyId: "p", deviceId: "d" }, ready: async () => true
  });
  await assert.rejects(noAuth.authorizeSensitiveAction("folio.reverse"), /did not authorize/);
});
