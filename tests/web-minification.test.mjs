import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const esbuild = require("esbuild");
const { minifyWebAssets } = require("../scripts/minify-web-assets.js");
test("production WebView minification transforms inline scripts and shipped modules without source maps", async () => {
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), "aurelia-web-minify-"));
  try {
    fs.mkdirSync(path.join(outputDir, "src"), { recursive: true });
    fs.mkdirSync(path.join(outputDir, "scripts"), { recursive: true });
    fs.writeFileSync(path.join(outputDir, "index.html"),
      '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'self\'; script-src \'self\' \'unsafe-inline\'; style-src \'self\' \'unsafe-inline\'">' +
      '<script>(()=>{const longVariableName=1+2;window.__minifyCheck=longVariableName})()</script>' +
      '<script src="./assets/qrcode.min.js"></script>' +
      '<script type="application/json" id="manifest">{"keep":"as-json"}</script>');
    fs.writeFileSync(path.join(outputDir, "src", "calculation.mjs"),
      'export function calculateLongName(longArgument){const internalLongName=longArgument+1;return internalLongName}');
    fs.writeFileSync(path.join(outputDir, "scripts", "stay-extension.js"),
      '(()=>{const stayExtensionLongName=()=>{window.__stayExtensionCheck=true};stayExtensionLongName()})()');
    const scriptNonce = 'A'.repeat(24);
    const stats = await minifyWebAssets({ outputDir, esbuild, scriptNonce });
    assert.equal(stats.inlineScriptsMinified, 1);
    assert.equal(stats.modulesMinified, 2);
    assert.equal(stats.scriptNonceApplied, true);
    const html = fs.readFileSync(path.join(outputDir, "index.html"), "utf8");
    assert.match(html, /src="\.\/assets\/qrcode\.min\.js"/);
    assert.match(html, /type="application\/json" id="manifest">\{"keep":"as-json"\}/);
    assert.doesNotMatch(html, /longVariableName|sourceMappingURL/);
    assert.ok(html.includes("script-src 'self' 'nonce-" + scriptNonce + "'; script-src-attr 'none'"));
    assert.ok(html.includes('<script nonce="' + scriptNonce + '"'));
    assert.doesNotMatch(html, /script-src 'self' 'unsafe-inline'/);
    const inlineCode = html.match(/<script\b[^>]*>([\s\S]*?)<\/script>/)[1];
    const sandbox = { window: {} };
    vm.runInNewContext(inlineCode, sandbox);
    assert.equal(sandbox.window.__minifyCheck, 3);
    const modulePath = path.join(outputDir, "src", "calculation.mjs");
    const moduleCode = fs.readFileSync(modulePath, "utf8");
    assert.doesNotMatch(moduleCode, /longArgument|internalLongName|sourceMappingURL/);
    const module = await import(pathToFileURL(modulePath).href + "?test=1");
    assert.equal(module.calculateLongName(5), 6);
    const extension = fs.readFileSync(path.join(outputDir, "scripts", "stay-extension.js"), "utf8");
    assert.doesNotMatch(extension, /stayExtensionLongName|sourceMappingURL/);
    assert.deepEqual(fs.readdirSync(path.join(outputDir, "src")), ["calculation.mjs"]);
    assert.equal(fs.readdirSync(outputDir, { recursive: true }).some(file => String(file).endsWith(".map")), false);
  } finally { fs.rmSync(outputDir, { recursive: true, force: true }); }
});
