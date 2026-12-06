import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(resolve(root, "index.html"), "utf8");
const require = createRequire(import.meta.url);
const { applyProductionScriptNonce } = require("../scripts/minify-web-assets.js");

test("source CSP blocks inline script execution and authorizes only exact shipped inline scripts", () => {
  const meta = html.match(/<meta\s+http-equiv=["']Content-Security-Policy["']\s+content="([^"]*)"[^>]*>/i);
  assert.ok(meta, "index.html must declare a Content-Security-Policy");
  const directives = new Map(meta[1].split(";").map(part => {
    const [name, ...values] = part.trim().split(/\s+/);
    return [name, values];
  }));
  const scriptPolicy = directives.get("script-src") || [];
  assert.ok(scriptPolicy.length, "CSP must define script-src");
  assert.ok(!scriptPolicy.includes("'unsafe-inline'"), "script-src must not allow unsafe inline scripts");

  const inlineScripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)]
    .filter(([, attributes]) => !/\bsrc\s*=/.test(attributes));
  assert.ok(inlineScripts.length > 0, "expected the application inline scripts to be covered");
  const expectedHashes = inlineScripts.map(([, , body]) =>
    "'sha256-" + createHash("sha256").update(body, "utf8").digest("base64") + "'");
  assert.deepEqual(
    scriptPolicy.filter(value => value.startsWith("'sha256-")),
    expectedHashes,
    "CSP must authorize exactly the shipped inline scripts and no stale script hashes"
  );
});

test("production build replaces source script hashes with a fresh nonce and blocks inline handlers", () => {
  const nonce = "aurelia-test-nonce-1234567890";
  const output = applyProductionScriptNonce(html, nonce);
  const meta = output.match(/<meta\s+http-equiv=["']Content-Security-Policy["']\s+content="([^"]*)"[^>]*>/i);
  assert.ok(meta, "production HTML must retain its CSP");
  const scriptDirective = meta[1].split(";").find(part => /^\s*script-src\s/i.test(part)) || "";
  assert.match(scriptDirective, /'nonce-aurelia-test-nonce-1234567890'/);
  assert.doesNotMatch(scriptDirective, /'unsafe-inline'|'unsafe-eval'|'sha256-/);
  assert.match(meta[1], /script-src-attr\s+'none'/);
  assert.equal((meta[1].match(/script-src-attr/g) || []).length, 1, "production CSP must contain one unambiguous script-src-attr directive");
  const inlineScripts = [...output.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)]
    .filter(([, attributes, body]) => !/\bsrc\s*=/.test(attributes) && body.trim());
  assert.ok(inlineScripts.length > 0);
  for (const [, attributes] of inlineScripts) assert.match(attributes, new RegExp('nonce="' + nonce + '"'));
});

test("external URL launcher only opens validated WhatsApp HTTPS links", () => {
  assert.match(html, /parsed\.protocol\s*!==\s*"https:"/);
  assert.match(html, /parsed\.hostname\s*!==\s*"wa\.me"/);
  assert.match(html, /parsed\.port/);
  assert.match(html, /parsed\.pathname/);
  assert.match(html, /10,15/);
});

test("native openUrl bridge rejects arbitrary HTTPS destinations", async () => {
  const patchAndroid = readFileSync(resolve(root, "scripts/patch-android.js"), "utf8");
  assert.match(patchAndroid, /"wa\.me"\.equals\(target\.getHost\(\)\)/);
  assert.match(patchAndroid, /Unsupported URL scheme/);
  assert.match(patchAndroid, /Invalid Aurelia UPI payment intent/);
});

test("UPI intent launch validates scheme, recipient, exact INR amount and payload length before navigation", () => {
  assert.match(html, /parsed\.protocol\s*!==\s*"upi:"/);
  assert.match(html, /parsed\.hostname\s*!==\s*"pay"/);
  assert.match(html, /parsed\.searchParams\.get\("pa"\)/);
  assert.match(html, /parsed\.searchParams\.get\("am"\)/);
  assert.match(html, /currency\s*!==\s*"INR"/);
  assert.match(html, /safeUri\.length\s*>\s*2048/);
});
