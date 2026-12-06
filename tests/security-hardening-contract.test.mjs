import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(resolve(root, "index.html"), "utf8");

test("CSP blocks inline script execution and authorizes only the exact shipped inline scripts", () => {
  const meta = html.match(/<meta\\s+http-equiv=["']Content-Security-Policy["']\\s+content=["']([^"']*)["'][^>]*>/i);
  assert.ok(meta, "index.html must declare a Content-Security-Policy");
  const directives = new Map(meta[1].split(";").map(part => {
    const [name, ...values] = part.trim().split(/\\s+/);
    return [name, values];
  }));
  const scriptPolicy = directives.get("script-src") || [];
  assert.ok(scriptPolicy.length, "CSP must define script-src");
  assert.ok(!scriptPolicy.includes("'unsafe-inline'"), "script-src must not allow unsafe inline scripts");

  const inlineScripts = [...html.matchAll(/<script\\b([^>]*)>([\\s\\S]*?)<\\/script\\s*>/gi)]
    .filter(([, attributes]) => !/\\bsrc\\s*=/.test(attributes));
  assert.ok(inlineScripts.length > 0, "expected the application inline scripts to be covered");
  for (const [, , body] of inlineScripts) {
    const digest = "sha256-" + createHash("sha256").update(body, "utf8").digest("base64");
    assert.ok(scriptPolicy.includes("'" + digest + "'"), "CSP is missing the SHA-256 authorization for an inline script");
  }
});
