import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Android OAuth metadata workflow validates public configuration without accessing signing secrets", async () => {
  const workflow = await readFile(new URL("../.github/workflows/android-debug-apk.yml", import.meta.url), "utf8");
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /google-services\.json/);
  assert.match(workflow, /aurelia-production-763b7/);
  assert.match(workflow, /com\.aurelia\.pms/);
  assert.match(workflow, /8e334d04fbd77f312b742f00231f66a82324922a/);
  assert.match(workflow, /client_type === 3/);
  assert.match(workflow, /client_type === 1/);
  assert.doesNotMatch(workflow, /secrets\.|AURELIA_RELEASE_KEYSTORE|assembleDebug|assembleRelease|upload-artifact/);
});

test("production Firebase configuration is pinned to the new project and canonical OAuth identity", async () => {
  const config = JSON.parse(await readFile(new URL("../google-services.json", import.meta.url), "utf8"));
  assert.equal(config.project_info.project_id, "aurelia-production-763b7");
  const app = config.client.find(c => c.client_info?.android_client_info?.package_name === "com.aurelia.pms");
  assert.ok(app);
  assert.ok(app.oauth_client.some(c => c.client_type === 3));
  assert.ok(app.oauth_client.some(c =>
    c.client_type === 1 &&
    c.android_info?.certificate_hash?.toLowerCase() === "8e334d04fbd77f312b742f00231f66a82324922a"
  ));
});

test("Google sign-in cancellation and OAuth developer failures have distinct messages", async () => {
  const source = await readFile(new URL("../android/templates/AureliaGoogleIdentityPlugin.java", import.meta.url), "utf8");
  assert.match(source, /Google sign-in was cancelled\. No account or PMS data was changed\./);
  assert.match(source, /Google sign-in configuration error \(GOOGLE_DEVELOPER_ERROR\)/);
  assert.doesNotMatch(source, /cancelled or could not be authorized/);
});

test("native SQLCipher initialization failures are captured in secure diagnostics", async () => {
  const source = await readFile(new URL("../android/templates/CapacitorPmsStoragePlugin.java", import.meta.url), "utf8");
  assert.match(source, /saveStorageDiagnostic\("native-sqlite-initialize",e\)/);
});

test("debug APK and staging workflows remain gated; candidate qualification workflow has no signing path", async () => {
  const read = path => readFile(new URL(path, import.meta.url), "utf8");
  const [legacyApk, candidateBuild, staging] = await Promise.all([
    read("../.github/workflows/android-apk.yml"),
    read("../.github/workflows/build-apk.yml"),
    read("../.github/workflows/gate-3-real-sms-staging.yml")
  ]);

  for (const workflow of [legacyApk, staging]) {
    assert.match(workflow, /AURELIA_GOOGLE_SIGNIN_QUALIFIED == 'true'/);
    assert.match(workflow, /AURELIA_RELEASE_SIGNING_QUALIFIED == 'true'/);
    assert.match(workflow, /AURELIA_RELEASE_BUILD_AUTHORIZED == 'true'/);
  }

  assert.match(candidateBuild, /workflow_dispatch:/);
  assert.match(candidateBuild, /assembleDebug/);
  assert.match(candidateBuild, /aurelia-pms-debug-apk/);
  assert.match(candidateBuild, /AURELIA_SENTRY_DSN: \$\{\{ secrets\.AURELIA_SENTRY_DSN \}\}/);
  assert.doesNotMatch(candidateBuild, /secrets\.(?!AURELIA_SENTRY_DSN\b)|AURELIA_RELEASE_KEYSTORE|authorize_release|reviewed_commit_sha|assembleRelease|bundleRelease|\n  sign:|SENTRY_AUTH_TOKEN/);
});
