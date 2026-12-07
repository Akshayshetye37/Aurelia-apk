import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const workflow = await readFile(new URL("../.github/workflows/build-apk.yml", import.meta.url), "utf8");
const androidPatch = await readFile(new URL("../scripts/patch-android.js", import.meta.url), "utf8");
const pageSizeVerifier = await readFile(new URL("../scripts/verify-android-16kb.sh", import.meta.url), "utf8");

test("device qualification APK is manual, commit-pinned and owner-authorized", () => {
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /authorize_release:/);
  assert.match(workflow, /inputs\.authorize_release == true/);
  assert.match(workflow, /vars\.AURELIA_RELEASE_BUILD_AUTHORIZED == 'true'/);
  assert.match(workflow, /github\.ref == 'refs\/heads\/main'/);
  assert.match(workflow, /name: aurelia-qualification/);
  assert.match(workflow, /Google Sign-In remains unqualified/);
  assert.match(workflow, /vars\.AURELIA_GOOGLE_SIGNIN_QUALIFIED == 'true'/);
  assert.match(workflow, /vars\.AURELIA_RELEASE_SIGNING_QUALIFIED == 'true'/);
  assert.match(workflow, /reviewed_commit_sha:/);
  assert.match(workflow, /ref: \$\{\{ inputs\.reviewed_commit_sha \}\}/);
  assert.match(workflow, /current_pr_branch=.*head\.ref/);
  assert.doesNotMatch(workflow, /github\.sha == inputs\.reviewed_commit_sha/);
  assert.match(workflow, /github\.ref_protected == true/);
});

test("candidate build runs without signing secrets; only the isolated trusted signing job receives them", () => {
  const buildEnd = workflow.indexOf("\n  sign:");
  const buildJob = workflow.slice(0, buildEnd);
  const signJob = workflow.slice(buildEnd);
  assert.ok(buildJob.includes("npm ci --no-audit --no-fund"));
  assert.ok(buildJob.includes("npm test"));
  assert.ok(buildJob.includes("npm run build"));
  assert.ok(buildJob.includes("node scripts/patch-android.js"));
  assert.ok(buildJob.includes("assembleRelease bundleRelease"));
  assert.ok(buildJob.includes("app-release.aab"));
  assert.ok(buildJob.includes("reviewed_commit_sha:"));
  assert.ok(buildJob.includes("github.ref == 'refs/heads/main'"));
  assert.ok(buildJob.includes("github.ref_protected == true"));
  assert.ok(buildJob.includes("vars.AURELIA_GOOGLE_SIGNIN_QUALIFIED == 'true'"));
  assert.ok(buildJob.includes("vars.AURELIA_RELEASE_SIGNING_QUALIFIED == 'true'"));
  assert.ok(buildJob.includes("vars.AURELIA_RELEASE_BUILD_AUTHORIZED == 'true'"));
  assert.ok(buildJob.includes("ref: ${{ inputs.reviewed_commit_sha }}"));
  assert.ok(buildJob.includes("gh api repos/Akshayshetye37/Aurelia-apk/pulls/118 --jq .head.sha"));
  assert.ok(buildJob.includes("PR #118 head moved after review"));
  assert.doesNotMatch(buildJob, /environment:\\s*name: aurelia-qualification/);
  assert.doesNotMatch(buildJob, /secrets\./);
  assert.doesNotMatch(buildJob, /AURELIA_RELEASE_KEYSTORE_(?:BASE64|PASSWORD)/);
  assert.match(signJob, /needs: build/);
  assert.match(signJob, /if: github\.ref == 'refs\/heads\/main'/);
  assert.match(signJob, /environment:\n      name: aurelia-qualification/);
  assert.match(signJob, /Revalidate reviewed PR head immediately before signing/);
  assert.match(signJob, /github\.token/);
  assert.match(signJob, /PR #118 changed after build approval/);
  assert.match(signJob, /current_pr_branch=.*head\.ref/);
  assert.doesNotMatch(signJob, /GITHUB_SHA.*REVIEWED_COMMIT_SHA/);
  assert.match(signJob, /actions\/download-artifact@v4/);
  assert.ok(signJob.includes("verify-android-16kb.sh"));
  assert.match(signJob, /Checkout trusted main workflow source, not candidate code/);
  assert.match(signJob, /actions\/checkout@v4/);
  assert.ok(signJob.includes("ref: ${{ github.sha }}"));
  assert.match(signJob, /path: trusted/);
  assert.ok(!signJob.includes("ref: ${{ inputs.reviewed_commit_sha }}"));
  assert.doesNotMatch(signJob, /gradlew|npm |node scripts\//);
  assert.match(signJob, /\$APKSIGNER" sign/);
  assert.match(signJob, /secrets\.AURELIA_RELEASE_KEYSTORE_BASE64/);
  assert.match(signJob, /secrets\.AURELIA_RELEASE_KEY_PASSWORD/);
  assert.match(signJob, /PKCS12 release keystores require matching store and private-key passwords/);
  assert.match(signJob, /\$APKSIGNER" verify --verbose "\$signed_apk"/);
  assert.match(signJob, /jarsigner -verify "\$signed_aab"/);
  assert.match(signJob, /ndk;28\.2\.13676358/);
  assert.match(signJob, /bundletool-all-1\.18\.2\.jar/);
  assert.match(signJob, /562c833fcb8808b226d6b0c33633c9771a47ec63cca5c42d8ef16c4c7b92bf86/);
});

test("Firebase package, project, Android signer and Web OAuth client are checked before build", () => {
  assert.match(workflow, /aurelia-production-763b7/);
  assert.match(workflow, /com\.aurelia\.pms/);
  assert.match(workflow, /client_type === 1/);
  assert.match(workflow, /client_type === 3/);
});

test("qualification artifact is canonical-signed, verified and uploaded without changing production authorization", () => {
  assert.match(workflow, /assembleRelease/);
  assert.match(workflow, /APKSIGNER.*verify --verbose/);
  assert.match(workflow, /APKSIGNER.*verify --print-certs/);
  assert.match(workflow, /aapt.*dump badging/);
  assert.match(workflow, /aurelia-pms-device-qualification-release/);
  assert.match(workflow, /app-release\.apk/);
  assert.doesNotMatch(workflow, /merge_pull_request|enable_auto_merge/);
});


test("guest government-ID photo preview is protected against screenshots before the dialog is shown", () => {
  const flag = androidPatch.indexOf("dialog.getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)");
  const show = androidPatch.indexOf("dialog.show()", flag);
  assert.ok(flag >= 0 && show > flag);
});

 
test("release qualification verifies APK zip alignment, AAB alignment and every native ELF segment at 16 KB", () => {
  assert.match(pageSizeVerifier, /ZIPALIGN.*-P 16/);
  assert.match(pageSizeVerifier, /PAGE_ALIGNMENT_16K/);
  assert.match(pageSizeVerifier, /PAGE_ALIGNMENT_4K/);
  assert.match(pageSizeVerifier, /llvm-objdump/);
  assert.match(pageSizeVerifier, /align 2/);
  assert.match(pageSizeVerifier, /alignment >= 14/);
});


test("release build and sign jobs require a successful Strix check on the exact candidate SHA", () => {
  assert.equal((workflow.match(/No successful Strix Security Review check exists/g) || []).length, 2);
  assert.equal((workflow.match(/name == "Strix Security Review"/g) || []).length, 2);
  assert.equal((workflow.match(/app\.id == 2749804/g) || []).length, 2);
  assert.equal((workflow.match(/\.head_sha == \$sha/g) || []).length, 2);
  assert.equal((workflow.match(/\.conclusion == "success"/g) || []).length, 2);
  assert.equal((workflow.match(/checks: read/g) || []).length, 2);
});
