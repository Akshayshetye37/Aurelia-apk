import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { webcrypto } from "node:crypto";
import { createReceiptModel } from "../src/printing/receipt-model.mjs";
import { createPrintService } from "../src/printing/print-service.mjs";
import { PmsPrintQueueRepository } from "../src/printing/print-queue-repository.mjs";
import { createNativePrinterTransports, listPairedBluetoothPrinters } from "../src/printing/native-printer-transport.mjs";
import { validatePmsDomainEntity } from "../src/storage/pms-domain-schemas.mjs";
import { PMS_ENTITY_TYPES } from "../src/storage/pms-repository-contract.mjs";

if (!globalThis.crypto?.randomUUID) globalThis.crypto = webcrypto;
if (!globalThis.btoa) globalThis.btoa = value => Buffer.from(value, "binary").toString("base64");

const printer = {
  id: "bt-001122334455",
  name: "Receipt printer",
  address: "00:11:22:33:44:55",
  modelId: "generic-bt-58mm",
  paperWidthMm: 58
};
const receipt = () => createReceiptModel({
  kind: "guest-invoice",
  billNo: "INV-101",
  dateTime: "04 Dec 2026 12:30",
  hotelName: "Aurelia PMS",
  guest: "Guest Name",
  room: "204",
  currency: "INR",
  items: [{ name: "Room charge", qtyMilli: 1000, unitMinor: 125000 }],
  totals: [{ label: "TOTAL", minor: 125000 }, { label: "PAID", minor: 25000 }, { label: "BALANCE", minor: 100000 }]
});

function fakeBridge() {
  const entities = new Map();
  const key = (type, id) => type + ":" + id;
  const clone = value => structuredClone(value);
  return {
    entities,
    async fetchEntity(type, id) { const row = entities.get(key(type, id)); return row ? clone(row) : null; },
    async listEntities(type) { return [...entities.entries()].filter(([k]) => k.startsWith(type + ":")).map(([, row]) => clone(row)); },
    async mutateEntity({ entityType, entityId, expectedVersion, mutate }) {
      const k = key(entityType, entityId), current = entities.get(k);
      const version = current?.version ?? 0;
      if (version !== expectedVersion) throw new Error("ENTITY_VERSION_CONFLICT");
      const data = current ? clone(current.data) : { id: entityId };
      mutate(data);
      const committed = { data, version: version + 1 };
      entities.set(k, clone(committed));
      return { entity: clone(committed) };
    }
  };
}

test("print jobs are a supported canonical PMS entity with strict state, address and size validation", () => {
  assert.ok(PMS_ENTITY_TYPES.includes("print_job"));
  const job = {
    id: "print_job_1", jobId: "print_job_1", status: "QUEUED", attempts: 0,
    printer, transport: "bluetooth-spp", protocol: "escpos", jobKind: "receipt",
    receipt: receipt()
  };
  assert.equal(validatePmsDomainEntity("print_job", job).status, "QUEUED");
  assert.throws(() => validatePmsDomainEntity("print_job", { ...job, printer: { ...printer, address: "not-a-mac" } }), /paired Bluetooth printer/);
  assert.throws(() => validatePmsDomainEntity("print_job", { ...job, status: "PRINTED" }), /unsupported print job state/);
  assert.throws(() => validatePmsDomainEntity("print_job", { ...job, attempts: 4 }), /between zero and three/);
});

test("print queue refuses browser storage and persists jobs through the native PMS repository bridge", async () => {
  const bridge = fakeBridge();
  const browserRepository = new PmsPrintQueueRepository({ bridge, isNative: () => false });
  await assert.rejects(browserRepository.listRecentJobs(), /PRINT_QUEUE_REQUIRES_ENCRYPTED_NATIVE_STORAGE/);
  const repository = new PmsPrintQueueRepository({ bridge, isNative: () => true });
  const service = createPrintService({
    repository,
    transports: { "bluetooth-spp": async ({ bytes }) => ({ success: true, bytesWritten: bytes.length, code: "DATA_SENT" }) }
  });
  const result = await service.submit({ printer, receipt: receipt() });
  assert.equal(result.status, "SENT_TO_PRINTER");
  assert.equal(result.attempts, 1);
  assert.equal(bridge.entities.size, 2);
  assert.equal((await repository.getJob(result.jobId)).status, "SENT_TO_PRINTER");
  const audit = [...bridge.entities.entries()].find(([key]) => key.startsWith("audit:"))?.[1];
  assert.equal(audit.data.result, "SENT_TO_PRINTER");
});

test("partial writes become UNKNOWN and are never automatically retried", async () => {
  const repository = new PmsPrintQueueRepository({ bridge: fakeBridge(), isNative: () => true });
  let calls = 0;
  const service = createPrintService({
    repository,
    transports: { "bluetooth-spp": async () => { calls++; return { success: false, bytesWritten: 12, code: "PRINT_PARTIAL_WRITE" }; } }
  });
  const result = await service.submit({ printer, receipt: receipt() });
  assert.equal(result.status, "UNKNOWN");
  assert.equal(calls, 1);
  assert.equal((await service.listRecentJobs())[0].status, "UNKNOWN");
});

test("zero-byte failure requires explicit operator confirmation before a controlled retry", async () => {
  const repository = new PmsPrintQueueRepository({ bridge: fakeBridge(), isNative: () => true });
  let calls = 0;
  const service = createPrintService({
    repository,
    transports: { "bluetooth-spp": async ({ bytes }) => (++calls === 1
      ? { success: false, bytesWritten: 0, code: "PRINTER_NOT_REACHED" }
      : { success: true, bytesWritten: bytes.length, code: "DATA_SENT" }) }
  });
  const first = await service.submit({ printer, receipt: receipt() });
  assert.equal(first.status, "RETRY_REQUIRED");
  await assert.rejects(service.retry(first.jobId), /PRINT_RETRY_REQUIRES_OPERATOR_CONFIRMATION/);
  const second = await service.retry(first.jobId, { confirmedNotPrinted: true });
  assert.equal(second.status, "SENT_TO_PRINTER");
  assert.equal(calls, 2);
  assert.equal(second.attempts, 2);
});

test("a process interruption while sending is marked UNKNOWN instead of being auto-printed again", async () => {
  const repository = new PmsPrintQueueRepository({ bridge: fakeBridge(), isNative: () => true });
  const jobId = "print_interrupted";
  await repository.enqueue({
    jobId, billNo: "INV-INT", staffId: "local-operator", staffRole: "property_owner",
    printer, transport: "bluetooth-spp", protocol: "escpos", jobKind: "receipt",
    paper: "58mm", receipt: receipt(), attempts: 1, status: "SENDING",
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
  });
  const recovered = await repository.recoverInterruptedJobs();
  assert.equal(recovered[0].status, "UNKNOWN");
});

test("paired-device transport filters unbonded and malformed devices and sends bounded base64 ESC/POS data", async () => {
  let request;
  const plugin = {
    async listPaired() {
      return { devices: [
        { name: "Printer", address: printer.address, bonded: true },
        { name: "Unpaired", address: "AA:BB:CC:DD:EE:FF", bonded: false },
        { name: "Invalid", address: "not-an-address", bonded: true }
      ] };
    },
    async printBluetooth(value) { request = value; return { success: true, bytesWritten: 3, code: "DATA_SENT" }; }
  };
  const devices = await listPairedBluetoothPrinters(plugin);
  assert.deepEqual(devices, [{ name: "Printer", address: printer.address }]);
  const transport = createNativePrinterTransports(plugin);
  const result = await transport["bluetooth-spp"]({ printer, bytes: Uint8Array.from([27, 64, 10]) });
  assert.equal(result.code, "DATA_SENT");
  assert.deepEqual([...Buffer.from(request.data, "base64")], [27, 64, 10]);
});

test("Android plugin and WebView wiring request BLUETOOTH_CONNECT only and ship printing modules", async () => {
  const [plugin, patch, prepare, html] = await Promise.all([
    readFile(new URL("../android/templates/BluetoothPrinterPlugin.java", import.meta.url), "utf8"),
    readFile(new URL("../scripts/patch-android.js", import.meta.url), "utf8"),
    readFile(new URL("../scripts/prepare-web.js", import.meta.url), "utf8"),
    readFile(new URL("../index.html", import.meta.url), "utf8")
  ]);
  assert.match(plugin, /BLUETOOTH_CONNECT/);
  assert.doesNotMatch(plugin, /BLUETOOTH_SCAN|cancelDiscovery\(|printTcp\(/);
  assert.match(plugin, /ThreadPoolExecutor\(1, 1/);
  assert.match(plugin, /ArrayBlockingQueue<>\(8\)/);
  assert.match(patch, /registerPlugin\(BluetoothPrinterPlugin\.class\)/);
  assert.match(patch, /android\.permission\.BLUETOOTH_CONNECT/);
  assert.doesNotMatch(patch, /BLUETOOTH_SCAN|BLUETOOTH_ADVERTISE|ACCESS_FINE_LOCATION|ACCESS_COARSE_LOCATION/);
  assert.match(prepare, /src', 'printing/);
  assert.match(html, /data-action="printer-configure-bt"/);
  assert.match(html, /data-action="bluetooth-print-thermal"/);
  assert.match(html, /printer-resume-bt/);
  assert.match(html, /printer-retry-bt/);
  assert.match(html, /await recoverInterruptedBluetoothPrintJobs\(\)/);
  const modalStart = html.indexOf("async function openBluetoothPrinterSettingsModal");
  const modalEnd = html.indexOf("async function saveBluetoothPrinterSettings", modalStart);
  assert.ok(modalStart >= 0 && modalEnd > modalStart);
  assert.doesNotMatch(html.slice(modalStart, modalEnd), /recoverInterruptedJobs/);
  assert.match(html, /PmsPrintQueueRepository/);
});

test("an audit-write failure after transport success never misreports the receipt as unsent", async () => {
  const repository = new PmsPrintQueueRepository({ bridge: fakeBridge(), isNative: () => true });
  repository.appendPrintLog = async () => { throw new Error("AUDIT_STORE_UNAVAILABLE"); };
  const service = createPrintService({
    repository,
    transports: { "bluetooth-spp": async ({ bytes }) => ({ success: true, bytesWritten: bytes.length, code: "DATA_SENT" }) }
  });
  const result = await service.submit({ printer, receipt: receipt() });
  assert.equal(result.status, "SENT_TO_PRINTER");
  assert.equal(result.auditLogPending, true);
});

test("invalid ESC/POS receipt layouts are rejected before a queue job is persisted", async () => {
  const repository = new PmsPrintQueueRepository({ bridge: fakeBridge(), isNative: () => true });
  const service = createPrintService({ repository, transports: { "bluetooth-spp": async () => { throw new Error("must not send"); } } });
  await assert.rejects(service.submit({
    printer,
    receipt: { billNo: "INV-BAD", hotelName: "Aurelia", items: [{ name: "Invalid", unitMinor: -1, lineMinor: -1 }], totals: [] }
  }));
  assert.equal((await repository.listRecentJobs()).length, 0);
});
