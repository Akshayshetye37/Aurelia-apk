import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const monitor = await readFile(new URL("../android/templates/PmsPerformanceMonitor.java", import.meta.url), "utf8");
const patch = await readFile(new URL("../scripts/patch-android.js", import.meta.url), "utf8");
const repository = await readFile(new URL("../android/templates/LocalPmsRepository.java", import.meta.url), "utf8");
const backup = await readFile(new URL("../android/templates/PmsBackupService.java", import.meta.url), "utf8");
const plugin = await readFile(new URL("../android/templates/AureliaNativeActionsPlugin.java", import.meta.url), "utf8");
const index = await readFile(new URL("../index.html", import.meta.url), "utf8");
test("performance monitoring is bounded, local-only and excludes business data", () => {
  assert.match(monitor, /MAX_EVENTS = 256/);
  assert.match(monitor, /SharedPreferences/);
  assert.match(monitor, /CATEGORIES/);
  assert.match(monitor, /item\.put\("category"/);
  assert.match(monitor, /item\.put\("value"/);
  assert.match(monitor, /item\.put\("at"/);
  assert.doesNotMatch(monitor, /HttpURLConnection|OkHttpClient|FirebasePerformance|guestName|phoneNumber|paymentReference/);
});
test("native performance instrumentation uses JankStats and debug-only diagnostics", () => {
  assert.match(patch, /metrics-performance:1\.0\.0/);
  assert.match(patch, /debugImplementation 'com\.squareup\.leakcanary:leakcanary-android:2\.14'/);
  assert.match(patch, /JankStats\.createAndTrack/);
  assert.match(patch, /StrictMode\.setThreadPolicy/);
  assert.match(patch, /ApplicationInfo\.FLAG_DEBUGGABLE/);
  assert.doesNotMatch(patch, /@Override protected void onResume\(\)|@Override protected void onPause\(\)|@Override protected void onDestroy\(\)/);
});
test("SQLCipher query and backup durations feed the local ring buffer", () => {
  assert.match(repository, /PmsPerformanceMonitor\.recordSlowQuery/);
  assert.match(backup, /PmsPerformanceMonitor\.record\(context, "backup"/);
});
test("every native handler and UI request is explicitly allowlisted", () => {
  const allowlist = plugin.match(/type\.matches\("([^"]+)"\)/)?.[1]?.split("|") || [];
  const handled = [...patch.matchAll(/"([A-Za-z][A-Za-z0-9]+)"\.equals\(type\)/g)].map(match => match[1]);
  for (const action of new Set(handled)) assert.ok(allowlist.includes(action), "native handler not allowlisted: " + action);
  const requested = [
    ...[...index.matchAll(/nativeAction\(\{\s*type:\s*"([^"]+)"/g)].map(match => match[1]),
    ...[...index.matchAll(/nativePhotoAction\("([^"]+)"/g)].map(match => match[1])
  ];
  for (const action of new Set(requested)) assert.ok(allowlist.includes(action), "UI request not allowlisted: " + action);
  assert.ok(!allowlist.some(action => /[*?]|\.\*/.test(action)), "wildcards are forbidden");
  assert.match(index, /data-action="performance-view"/);
  assert.match(index, /data-action="performance-clear"/);
  assert.match(index, /window\.aureliaNativePerformanceResult/);
  assert.match(index, /recordLocalPerformance\("workspace_save"/);
  assert.match(patch, /PmsPerformanceMonitor\.record\(this, "photo_backup"/);
});
