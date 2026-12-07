import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('Android signing workflow validates canonical OAuth and signer configuration without packaging an APK', async () => {
  const workflow = await readFile(new URL('../.github/workflows/android-debug-apk.yml', import.meta.url), 'utf8');
  const patcher = await readFile(new URL('../scripts/patch-android.js', import.meta.url), 'utf8');
  assert.match(workflow, /AURELIA_RELEASE_KEYSTORE_BASE64/);
  assert.match(workflow, /AURELIA_RELEASE_KEYSTORE_PASSWORD/);
  assert.match(workflow, /AURELIA_RELEASE_KEY_ALIAS/);
  assert.match(workflow, /AURELIA_RELEASE_KEY_PASSWORD/);
  assert.match(workflow, /aurelia-production-763b7/);
  assert.match(workflow, /8e334d04fbd77f312b742f00231f66a82324922a/);
  assert.match(workflow, /562c833fcb8808b226d6b0c33633c9771a47ec63cca5c42d8ef16c4c7b92bf86/);
  assert.match(workflow, /Exactly one valid Web OAuth client/);
  assert.doesNotMatch(workflow, /assembleDebug|assembleRelease|upload-artifact|npx cap add android/);
  assert.match(patcher, /AURELIA_RELEASE_SIGNING_REQUIRED/);
  assert.match(patcher, /storeType 'PKCS12'/);
  assert.match(patcher, /configureGroovyBuildTypeSigning\(gradle\)/);
  assert.match(patcher, /Could not safely configure the Android release variant with the canonical Aurelia release signer/);
});

test('production Firebase configuration is pinned to the new project and canonical OAuth identity', async () => {
  const config = JSON.parse(await readFile(new URL('../google-services.json', import.meta.url), 'utf8'));
  assert.equal(config.project_info.project_id, 'aurelia-production-763b7');
  const app = config.client.find(c => c.client_info?.android_client_info?.package_name === 'com.aurelia.pms');
  assert.ok(app);
  assert.ok(app.oauth_client.some(c => c.client_type === 3));
  assert.ok(app.oauth_client.some(c => c.client_type === 1 &&
    c.android_info?.certificate_hash === '8e334d04fbd77f312b742f00231f66a82324922a'));
});

test('Google sign-in cancellation and OAuth developer failures have distinct messages', async () => {
  const source = await readFile(new URL('../android/templates/AureliaGoogleIdentityPlugin.java', import.meta.url), 'utf8');
  assert.match(source, /Google sign-in was cancelled\. No account or PMS data was changed\./);
  assert.match(source, /Google sign-in configuration error \(GOOGLE_DEVELOPER_ERROR\)/);
  assert.doesNotMatch(source, /cancelled or could not be authorized/);
});

test('native SQLCipher initialization failures are captured in secure diagnostics', async () => {
  const source = await readFile(new URL('../android/templates/CapacitorPmsStoragePlugin.java', import.meta.url), 'utf8');
  assert.match(source, /saveStorageDiagnostic\("native-sqlite-initialize",e\)/);
});

test('debug APK and staging remain gated; qualification signing runs only from trusted main', async () => {
  const read = path => readFile(new URL(path, import.meta.url), 'utf8');
  const [legacyApk, qualificationApk, staging] = await Promise.all([
    read('../.github/workflows/android-apk.yml'),
    read('../.github/workflows/build-apk.yml'),
    read('../.github/workflows/gate-3-real-sms-staging.yml')
  ]);

  for (const workflow of [legacyApk, staging]) {
    assert.match(workflow, /AURELIA_GOOGLE_SIGNIN_QUALIFIED == 'true'/);
    assert.match(workflow, /AURELIA_RELEASE_SIGNING_QUALIFIED == 'true'/);
    assert.match(workflow, /AURELIA_RELEASE_BUILD_AUTHORIZED == 'true'/);
  }

  assert.ok(qualificationApk.includes("workflow_dispatch:"));
  assert.ok(qualificationApk.includes("authorize_release:"));
  assert.ok(qualificationApk.includes("required: true"));
  assert.ok(qualificationApk.includes("type: boolean"));
  assert.ok(qualificationApk.includes("default: false"));
  assert.ok(qualificationApk.includes("github.ref == 'refs/heads/main'"));
  assert.ok(qualificationApk.includes("inputs.authorize_release == true"));
  assert.ok(qualificationApk.includes("vars.AURELIA_RELEASE_BUILD_AUTHORIZED == 'true'"));
  assert.ok(qualificationApk.includes("name: aurelia-qualification"));
  assert.ok(qualificationApk.includes("vars.AURELIA_GOOGLE_SIGNIN_QUALIFIED == 'true'"));
  assert.ok(qualificationApk.includes("vars.AURELIA_RELEASE_SIGNING_QUALIFIED == 'true'"));
  assert.ok(qualificationApk.includes("reviewed_commit_sha:"));
  assert.ok(qualificationApk.includes("ref: ${{ inputs.reviewed_commit_sha }}"));
  assert.ok(qualificationApk.includes("current_pr_branch"));
  assert.ok(!qualificationApk.includes("github.sha == inputs.reviewed_commit_sha"));
  assert.ok(qualificationApk.includes("github.ref_protected == true"));
  assert.ok(qualificationApk.includes("PR #118 head moved after review"));
  assert.ok(!qualificationApk.includes("\n  push:"));
  const buildJob = qualificationApk.slice(qualificationApk.indexOf("  build:"), qualificationApk.indexOf("  sign:"));
  const signJob = qualificationApk.slice(qualificationApk.indexOf("  sign:"));
  for (const secret of [
    'AURELIA_RELEASE_KEYSTORE_BASE64',
    'AURELIA_RELEASE_KEYSTORE_PASSWORD',
    'AURELIA_RELEASE_KEY_ALIAS',
    'AURELIA_RELEASE_KEY_PASSWORD'
  ]) {
    assert.ok(signJob.includes(secret), `missing protected signing secret reference: ${secret}`);
    assert.ok(!buildJob.includes(secret), `candidate build must not receive signing secret reference: ${secret}`);
  }
  assert.doesNotMatch(buildJob, /environment:\s*name: aurelia-qualification|secrets\./);
  assert.ok(buildJob.includes("Apply Aurelia native Android configuration without signing credentials"));
  assert.ok(buildJob.includes("assembleRelease"));
  assert.ok(signJob.includes("actions/download-artifact@v4"));
  assert.ok(signJob.includes("Revalidate reviewed PR head immediately before signing"));
  assert.ok(signJob.includes("github.token"));
  assert.ok(signJob.includes("PR #118 changed after build approval"));
  assert.match(signJob, /Checkout trusted main workflow source, not candidate code/);
  assert.match(signJob, /actions\/checkout@v4/);
  assert.match(signJob, /ref: \\$\{\{ github\.sha \}\}/);
  assert.doesNotMatch(signJob, /ref: \\$\{\{ inputs\.reviewed_commit_sha \}\}/);
  assert.doesNotMatch(signJob, /gradlew|npm |node scripts\//);
  assert.ok(signJob.includes('"$APKSIGNER" sign'));
  assert.ok(signJob.includes('"$APKSIGNER" verify --verbose "$signed_apk"'));
  assert.ok(signJob.includes("aurelia-pms-device-qualification-release"));
  assert.ok(signJob.includes("app-release.aab"));
  assert.ok(signJob.includes("bundletool-all-1.18.2.jar"));
  assert.ok(signJob.includes("verify-android-16kb.sh"));
  assert.ok(signJob.includes("8e334d04fbd77f312b742f00231f66a82324922a"));
  assert.ok(signJob.includes("562c833fcb8808b226d6b0c33633c9771a47ec63cca5c42d8ef16c4c7b92bf86"));
});
