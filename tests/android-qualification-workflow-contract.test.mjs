import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const workflow = await readFile(new URL("../.github/workflows/build-apk.yml", import.meta.url), "utf8");
const androidPatch = await readFile(new URL("../scripts/patch-android.js", import.meta.url), "utf8");
const pageSizeVerifier = await readFile(new URL("../scripts/verify-android-16kb.sh", import.meta.url), "utf8");

test("candidate branch APK workflow is manual, debug-only and has no production signing capability", () => {
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /permissions:\s+contents: read/);
  assert.match(workflow, /assembleDebug/);
  assert.match(workflow, /aurelia-pms-debug-apk/);
  assert.match(workflow, /app-debug\.apk/);
  assert.match(workflow, /npm run build/);
  assert.match(workflow, /AURELIA_SENTRY_DSN: \$\{\{ secrets\.AURELIA_SENTRY_DSN \}\}/);
  assert.doesNotMatch(workflow, /authorize_release|reviewed_commit_sha|assembleRelease|bundleRelease|\n  sign:|secrets\.(?!AURELIA_SENTRY_DSN\b)|AURELIA_RELEASE_KEYSTORE|environment:\s*name:|SENTRY_AUTH_TOKEN/);
});

test("guest government-ID photo preview is protected against screenshots before the dialog is shown", () => {
  const flag = androidPatch.indexOf("dialog.getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)");
  const show = androidPatch.indexOf("dialog.show()", flag);
  assert.ok(flag >= 0 && show > flag);
});

test("release qualification verifier checks APK zip alignment, AAB alignment and every native ELF segment at 16 KB", () => {
  assert.match(pageSizeVerifier, /ZIPALIGN.*-P 16/);
  assert.match(pageSizeVerifier, /PAGE_ALIGNMENT_16K/);
  assert.match(pageSizeVerifier, /PAGE_ALIGNMENT_4K/);
  assert.match(pageSizeVerifier, /llvm-objdump/);
  assert.match(pageSizeVerifier, /align 2/);
  assert.match(pageSizeVerifier, /alignment >= 14/);
});
