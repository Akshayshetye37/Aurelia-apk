import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const plugin = await readFile(new URL("../android/templates/AureliaNativeActionsPlugin.java", import.meta.url), "utf8");
const mainActivity = await readFile(new URL("../scripts/patch-android.js", import.meta.url), "utf8");
const index = await readFile(new URL("../index.html", import.meta.url), "utf8");

test("every MainActivity native action is explicitly allowed by the Capacitor plugin", () => {
  const allowlist = plugin.match(/type\.matches\("([^"]+)"\)/)?.[1]?.split("|") || [];
  assert.ok(allowlist.length > 0, "native action allowlist must exist");
  const handled = [...mainActivity.matchAll(/"([A-Za-z][A-Za-z0-9]+)"\.equals\(type\)/g)].map(match => match[1]);
  for (const action of new Set(handled)) assert.ok(allowlist.includes(action), "native handler action is not allowlisted: " + action);
  const requested = [
    ...[...index.matchAll(/nativeAction\(\{\s*type:\s*"([^"]+)"/g)].map(match => match[1]),
    ...[...index.matchAll(/nativePhotoAction\("([^"]+)"/g)].map(match => match[1])
  ];
  for (const action of new Set(requested)) assert.ok(allowlist.includes(action), "UI action is not allowlisted: " + action);
  assert.ok(!allowlist.some(action => /[*?]|\.\*/.test(action)), "native action allowlist must not contain wildcards");
});
