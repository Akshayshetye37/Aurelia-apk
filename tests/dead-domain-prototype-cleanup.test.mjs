import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const removedPrototypes = [
  "../src/storage/pms-room-read-cutover.mjs",
  "../src/storage/repository-operational-mutation-service.mjs",
  "../src/storage/repository-reservation-service.mjs",
  "../src/storage/pms-local-first-write-coordinator.mjs",
  "./pms-local-first-write-coordinator.test.mjs"
];

test("unwired experimental domain command/read paths are removed from the live product", () => {
  for (const path of removedPrototypes) {
    assert.equal(existsSync(new URL(path, import.meta.url)), false, path + " must not remain as dead code");
  }
  assert.equal(html.includes("getDomainRepositories"), false);
  assert.equal(html.includes("AureliaPmsDomainPersistence"), false);
});

test("SQLCipher workspace saves remain canonical when the secondary projection is pending", () => {
  assert.ok(html.includes("nativeDomainPersistence || nativeDomainSyncPending"));
  assert.ok(html.includes("SQLCipher workspace remains authoritative"));
  assert.ok(html.includes("retry will occur on the next save"));
  assert.equal(html.includes("nativeDomainBootstrapFailed"), false);
});
