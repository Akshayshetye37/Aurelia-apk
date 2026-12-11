import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");

test("persisted state sanitization removes literal prototype-control keys without rejecting valid records", () => {
  const start = html.indexOf("function sanitizePersistedRecord(value)");
  const end = html.indexOf("\n  function validatePersistedState", start);
  assert.ok(start >= 0 && end > start, "persisted state sanitizer must be defined before validation");
  const source = html.slice(start, end).trim();
  const helpers = vm.runInNewContext(source + "\n({ sanitizePersistedRecord, safeAssign })");
  const sanitize = helpers.sanitizePersistedRecord;
  const parsed = JSON.parse('{"__proto__":{"polluted":true},"rooms":[{"name":"Room 1","__proto__":{"polluted":true}}],"settings":{"currencyCode":"INR","__proto__":{"polluted":true}}}');
  const safe = sanitize(parsed);
  assert.equal(Object.getPrototypeOf(safe), Object.prototype);
  assert.equal(Object.prototype.polluted, undefined);
  assert.equal(Object.hasOwn(safe, "__proto__"), false);
  assert.equal(Object.hasOwn(safe.rooms[0], "__proto__"), false);
  assert.equal(Object.hasOwn(safe.settings, "__proto__"), false);
  assert.equal(safe.rooms[0].name, "Room 1");
  assert.equal(safe.settings.currencyCode, "INR");
});

test("normalization sanitizes persisted records before validating and merging state", () => {
  const start = html.indexOf("function normalizeLoadedState(value)");
  const end = html.indexOf("\n  function ", start + 20);
  const normalize = html.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(normalize, /value = sanitizePersistedRecord\(value\)/);
  assert.match(normalize, /S = safeAssign\(defaults, value\)/);
  assert.match(normalize, /S\.settings = safeAssign\(defaults\.settings, value\.settings \|\| \{\}\)/);
  assert.doesNotMatch(normalize, /Object\.assign\(defaults, value\)/);
});
