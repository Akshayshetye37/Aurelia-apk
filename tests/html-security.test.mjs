import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const read = path => readFile(new URL(path, root), "utf8");
const [html, app, safeStorage, build] = await Promise.all([
  read("index.html"),
  read("scripts/aurelia-pms.js"),
  read("scripts/aurelia-safe-storage.js"),
  read("scripts/prepare-web.js")
]);

test("HTML executes no inline scripts and CSP blocks inline script execution", () => {
  assert.doesNotMatch(html, /<script\b(?![^>]*\bsrc=)[^>]*>/i);
  assert.match(html, /script-src 'self';/);
  assert.match(html, /script-src-attr 'none';/);
  assert.doesNotMatch(html, /script-src[^;]*'unsafe-inline'/);
  assert.match(html, /src="\.\/scripts\/aurelia-safe-storage\.js" defer/);
  assert.match(html, /src="\.\/scripts\/aurelia-pms\.js" defer/);
});

test("production web preparation copies every CSP-allowed application script", () => {
  for (const name of ["stay-extension.js", "aurelia-safe-storage.js", "aurelia-pms.js"]) {
    assert.match(build, new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
  assert.match(safeStorage, /__aureliaStorage/);
  assert.match(app, /loadState\(\)\.finally/);
});

test("modal text is escaped before reaching the HTML sink", () => {
  assert.match(app, /esc\(title\)/);
  assert.match(app, /esc\(subtitle\)/);
});

test("dynamic booking identifiers are escaped in HTML attributes", () => {
  assert.doesNotMatch(app, /data-id="\$\{(?!esc\()[^}]+\}"/);
});

test("external navigation only permits HTTPS and the explicit UPI scheme", () => {
  assert.match(app, /target\.protocol !== "upi:" && target\.protocol !== "https:"/);
  assert.match(app, /if \(target\.protocol !== "https:"\) return false/);
  assert.match(app, /"noopener,noreferrer"/);
});

test("modal dialog exposes a label, traps keyboard focus and restores prior focus", () => {
  assert.match(html, /role="dialog" aria-modal="true" aria-labelledby="modal-title"/);
  assert.match(app, /if \(e\.key === "Tab"\)/);
  assert.match(app, /returnTarget\.focus/);
  assert.match(html, /:focus-visible/);
  assert.match(html, /prefers-reduced-motion: reduce/);
});
