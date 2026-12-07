import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const workflow = await readFile(new URL("../.github/workflows/qualification-apk.yml", import.meta.url), "utf8");

test("device qualification APK is manual, branch-scoped and owner-authorized", () => {
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /authorize_qualification:/);
  assert.match(workflow, /inputs\.authorize_qualification == true/);
  assert.match(workflow, /vars\.AURELIA_RELEASE_BUILD_AUTHORIZED == 'true'/);
  assert.match(workflow, /github\.ref == 'refs\/heads\/feat\/first-launch-property-onboarding-20261203'/);
  assert.match(workflow, /name: aurelia-qualification/);
  assert.match(workflow, /AURELIA_GOOGLE_SIGNIN_QUALIFIED/);
  assert.doesNotMatch(workflow, /AURELIA_GOOGLE_SIGNIN_QUALIFIED == 'true'/);
});

test("release credentials are not materialized until dependencies, tests and web preparation complete", () => {
  const install = workflow.indexOf("npm ci --no-audit --no-fund");
  const tests = workflow.indexOf("npm test");
  const webBuild = workflow.indexOf("npm run build");
  const signing = workflow.indexOf("name: Verify canonical signing key after untrusted build steps");
  const patch = workflow.indexOf("node scripts/patch-android.js");
  assert.ok(install >= 0 && tests > install && webBuild > tests && signing > webBuild && patch > signing);
  assert.match(workflow, /chmod 600 "\$keystore"/);
  assert.match(workflow, /keytool -list -v/);
  assert.match(workflow, /8e334d04fbd77f312b742f00231f66a82324922a/);
  assert.match(workflow, /562c833fcb8808b226d6b0c33633c9771a47ec63cca5c42d8ef16c4c7b92bf86/);
});

test("Firebase package, project, Android signer and Web OAuth client are checked before build", () => {
  assert.match(workflow, /aurelia-production-763b7/);
  assert.match(workflow, /com\.aurelia\.pms/);
  assert.match(workflow, /client_type === 1/);
  assert.match(workflow, /client_type === 3/);
});

test("qualification artifact is canonical-signed, verified and uploaded without changing production authorization", () => {
  assert.match(workflow, /assembleRelease/);
  assert.match(workflow, /apksigner verify --verbose/);
  assert.match(workflow, /apksigner verify --print-certs/);
  assert.match(workflow, /aapt.*dump badging/);
  assert.match(workflow, /aurelia-pms-device-qualification-apk/);
  assert.match(workflow, /app-release\.apk/);
  assert.doesNotMatch(workflow, /merge_pull_request|enable_auto_merge/);
});
