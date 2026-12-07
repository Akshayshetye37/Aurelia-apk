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

test('legacy APK and staging gates retain both qualification flags; qualification APK uses verified signing and explicit authorization', async () => {
  const read = path => readFile(new URL(path, import.meta.url), 'utf8');
  const [legacyApk, qualificationApk, staging] = await Promise.all([
    read('../.github/workflows/android-apk.yml'),
    read('../.github/workflows/build-apk.yml'),
    read('../.github/workflows/gate-3-real-sms-staging.yml')
  ]);

  assert.match(staging, /AURELIA_GOOGLE_SIGNIN_QUALIFIED == 'true'/);
  assert.match(staging, /AURELIA_RELEASE_SIGNING_QUALIFIED == 'true'/);
  assert.match(staging, /AURELIA_RELEASE_BUILD_AUTHORIZED == 'true'/);

  assert.match(legacyApk, /workflow_dispatch/);
  assert.ok(legacyApk.includes("authorize_qualification:"));
  assert.ok(legacyApk.includes("required: true"));
  assert.ok(legacyApk.includes("default: false"));
  assert.ok(legacyApk.includes("github.ref == 'refs/heads/feat/first-launch-property-onboarding-20261203'"));
  assert.ok(legacyApk.includes("vars.AURELIA_RELEASE_BUILD_AUTHORIZED == 'true'"));
  assert.ok(legacyApk.includes("name: aurelia-qualification"));
  assert.ok(legacyApk.includes("AURELIA_RELEASE_SIGNING_REQUIRED: 'true'"));
  assert.doesNotMatch(legacyApk, /AURELIA_GOOGLE_SIGNIN_QUALIFIED|AURELIA_RELEASE_SIGNING_QUALIFIED/);

  assert.match(qualificationApk, /workflow_dispatch/);
  assert.match(qualificationApk, /authorize_release:[\s\S]*required: true[\s\S]*type: boolean[\s\S]*default: false/);
  assert.doesNotMatch(qualificationApk, /\n  push:/);
  assert.match(qualificationApk, /if: github\.ref == 'refs\/heads\/main' && inputs\.authorize_release == true && vars\.AURELIA_RELEASE_BUILD_AUTHORIZED == 'true'/);
  assert.match(qualificationApk, /environment:\s*\n\s+name: aurelia-production-release/);
  assert.doesNotMatch(qualificationApk, /AURELIA_GOOGLE_SIGNIN_QUALIFIED|AURELIA_RELEASE_SIGNING_QUALIFIED/);
  for (const secret of [
    'AURELIA_RELEASE_KEYSTORE_BASE64',
    'AURELIA_RELEASE_KEYSTORE_PASSWORD',
    'AURELIA_RELEASE_KEY_ALIAS',
    'AURELIA_RELEASE_KEY_PASSWORD'
  ]) assert.ok(qualificationApk.includes(secret), `missing required signing secret reference: ${secret}`);

  assert.match(qualificationApk, /AURELIA_RELEASE_SIGNING_REQUIRED: 'true'/);
  assert.match(qualificationApk, /assembleRelease/);
  assert.match(qualificationApk, /- name: Build canonical-signed qualification APK[\s\S]*?AURELIA_RELEASE_KEYSTORE_PATH: \$\{\{ runner\.temp \}\}\/aurelia-release\.p12[\s\S]*?AURELIA_RELEASE_KEYSTORE_PASSWORD: \$\{\{ secrets\.AURELIA_RELEASE_KEYSTORE_PASSWORD \}\}[\s\S]*?AURELIA_RELEASE_KEY_ALIAS: \$\{\{ secrets\.AURELIA_RELEASE_KEY_ALIAS \}\}[\s\S]*?AURELIA_RELEASE_KEY_PASSWORD: \$\{\{ secrets\.AURELIA_RELEASE_KEY_PASSWORD \}\}[\s\S]*?assembleRelease/);
  assert.match(qualificationApk, /APKSIGNER=.*\/apksigner[\s\S]*APKSIGNER" verify --verbose/);
  assert.match(qualificationApk, /aurelia-pms-qualification-apk/);
  assert.match(qualificationApk, /8e334d04fbd77f312b742f00231f66a82324922a/);
  assert.match(qualificationApk, /562c833fcb8808b226d6b0c33633c9771a47ec63cca5c42d8ef16c4c7b92bf86/);
});
