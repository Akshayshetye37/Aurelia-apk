import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [html, nativeBootstrap] = await Promise.all([
  readFile(new URL("../index.html", import.meta.url), "utf8"),
  readFile(new URL("../src/storage/pms-native-domain-bootstrap.mjs", import.meta.url), "utf8")
]);

test("Android boot keeps the verified SQLCipher workspace operational when the secondary projection fails", () => {
  assert.match(html, /bootstrapNativePmsDomains\(\{ plugin: nativePmsPlugin, state: JSON\.parse\(JSON\.stringify\(S\)\) \}\)/);
  assert.match(html, /nativeDomainSyncPending = true/);
  assert.match(html, /SQLCipher workspace is active and remains authoritative/);
  assert.doesNotMatch(html, /nativeDomainBootstrapFailed/);
  assert.doesNotMatch(html, /getDomainRepositories/);
  assert.doesNotMatch(html, /AureliaPmsDomainPersistence/);
});

test("every native workspace save attempts a domain/outbox synchronization without browser fallback", () => {
  const start = html.indexOf('const result = await nativePmsPlugin.saveWorkspace');
  const end = html.indexOf('return true;', start);
  const block = html.slice(start, end);
  assert.match(block, /nativeDomainPersistence\.syncSnapshot\(JSON\.parse\(serialized\)\)/);
  assert.match(block, /nativeDomainSyncPending = true/);
  assert.match(block, /SQLCipher workspace remains authoritative/);
  assert.doesNotMatch(block, /localStorage|IndexedDB|setItem/);
});

test("storage status no longer recommends plaintext JSON backup export", () => {
  assert.doesNotMatch(html, /export regular JSON backups|export a JSON backup/);
  assert.match(html, /Browser storage may be cleared by the browser or operating system/);
  assert.doesNotMatch(html, /authenticated Google owner session|server-managed key recovery service/);
});


test("append-only audit synchronization uses stable IDs and never aliases legacy array positions", () => {
  assert.ok(html.includes('S.audit.unshift({ id: "audit-"'));
  assert.ok(nativeBootstrap.includes('next.aud.filter(row =>'));
  assert.ok(nativeBootstrap.includes('row.id.startsWith("audit-")'));
  assert.ok(nativeBootstrap.includes('idFor: row => row.id'));
  assert.ok(!nativeBootstrap.includes('idFor: (row, index) => "legacy-audit-" + index'));
});
