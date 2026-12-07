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

test('debug APK and staging remain gated; qualification APK uses the protected reviewed-branch path', async () => {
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
  assert.ok(qualificationApk.includes("github.ref == 'refs/heads/feat/first-launch-property-onboarding-20261203'"));
  assert.ok(qualificationApk.includes("inputs.authorize_release == true"));
  assert.ok(qualificationApk.includes("vars.AURELIA_RELEASE_BUILD_AUTHORIZED == 'true'"));
  assert.ok(qualificationApk.includes("name: aurelia-qualification"));
  assert.doesNotMatch(qualificationApk, /AURELIA_GOOGLE_SIGNIN_QUALIFIED|AURELIA_RELEASE_SIGNING_QUALIFIED/);
  assert.ok(!qualificationApk.includes("\n  push:"));
  for (const secret of [
    'AURELIA_RELEASE_KEYSTORE_BASE64',
    'AURELIA_RELEASE_KEYSTORE_PASSWORD',
    'AURELIA_RELEASE_KEY_ALIAS',
    'AURELIA_RELEASE_KEY_PASSWORD'
  ]) assert.ok(qualificationApk.includes(secret), `missing required signing secret reference: ${secret}`);

  assert.ok(qualificationApk.includes("AURELIA_RELEASE_SIGNING_REQUIRED: 'true'"));
  assert.ok(qualificationApk.includes("assembleRelease"));
  const buildStep = qualificationApk.slice(qualificationApk.indexOf("- name: Build canonical-signed qualification APK"));
  assert.ok(buildStep.includes("AURELIA_RELEASE_KEYSTORE_PATH: ${{ runner.temp }}/aurelia-release.p12"));
  assert.ok(buildStep.includes("AURELIA_RELEASE_KEYSTORE_PASSWORD: ${{ secrets.AURELIA_RELEASE_KEYSTORE_PASSWORD }}"));
  assert.ok(buildStep.includes("AURELIA_RELEASE_KEY_ALIAS: ${{ secrets.AURELIA_RELEASE_KEY_ALIAS }}"));
  assert.ok(buildStep.includes("AURELIA_RELEASE_KEY_PASSWORD: ${{ secrets.AURELIA_RELEASE_KEY_PASSWORD }}"));
  assert.ok(buildStep.includes("assembleRelease"));
  assert.ok(qualificationApk.includes('"$APKSIGNER" verify --verbose "$apk"'));
  assert.ok(qualificationApk.includes('"$APKSIGNER" verify --print-certs "$apk"'));
  assert.ok(qualificationApk.includes("aurelia-pms-device-qualification-apk"));
  assert.ok(qualificationApk.includes("8e334d04fbd77f312b742f00231f66a82324922a"));
  assert.ok(qualificationApk.includes("562c833fcb8808b226d6b0c33633c9771a47ec63cca5c42d8ef16c4c7b92bf86"));
});
