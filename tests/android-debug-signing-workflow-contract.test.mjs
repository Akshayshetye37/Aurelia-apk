import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('protected APK builds use only the canonical user-owned PKCS12 release signer', async () => {
  const workflow = await readFile(new URL('../.github/workflows/android-debug-apk.yml', import.meta.url), 'utf8');
  const patcher = await readFile(new URL('../scripts/patch-android.js', import.meta.url), 'utf8');
  assert.match(workflow, /AURELIA_RELEASE_KEYSTORE_BASE64/);
  assert.match(workflow, /AURELIA_RELEASE_KEYSTORE_PASSWORD/);
  assert.match(workflow, /AURELIA_RELEASE_KEY_ALIAS/);
  assert.match(workflow, /AURELIA_RELEASE_KEY_PASSWORD/);
  assert.match(workflow, /aurelia-production-763b7/);
  assert.match(workflow, /storetype PKCS12/);
  assert.match(workflow, /8e334d04fbd77f312b742f00231f66a82324922a/);
  assert.match(workflow, /562c833fcb8808b226d6b0c33633c9771a47ec63cca5c42d8ef16c4c7b92bf86/);
  assert.match(workflow, /APK signer does not match the canonical Aurelia release keystore/);
  assert.match(workflow, /canonical Android SHA-1 OAuth clients/);
  assert.doesNotMatch(workflow, /AURELIA_DEBUG_KEYSTORE_BASE64|0024e318473fcc56f3acbe83407f5c131790c109|cb0efed10ac4d4193105ea0cf3c43390e1837ec6c3a8e197008fca5b5b73c746/);
  assert.match(patcher, /AURELIA_RELEASE_SIGNING_REQUIRED/);
  assert.match(patcher, /storeType 'PKCS12'/);
  assert.match(patcher, /configureGroovyBuildTypeSigning\(gradle\)/);
  assert.match(patcher, /Could not safely configure the Android release variant with the canonical Aurelia release signer/);
  assert.match(workflow, /Validate checked-in Aurelia Production Firebase configuration/);
  assert.doesNotMatch(workflow, /FIREBASE_GOOGLE_SERVICES_JSON|Restore protected Firebase configuration/);
  assert.match(workflow, /Apply Aurelia native templates without signing secrets/);
  assert.match(workflow, /Restore and verify canonical Aurelia release keystore[\s\S]*?if: github\.event_name != 'pull_request' && github\.ref_protected/);
  assert.doesNotMatch(workflow, /pull_request_target/);
  assert.match(workflow, /Upload protected installable release APK[\s\S]*?if: github\.event_name != 'pull_request' && github\.ref_protected/);
  assert.match(workflow, /:app:assembleRelease/);
  assert.match(workflow, /aurelia-release-apk-/);
  assert.match(workflow, /Upload untrusted debug APK/);
  assert.match(workflow, /:app:assembleDebug/);
  assert.match(workflow, /Upload protected installable release APK[\s\S]*?if: github\.event_name != 'pull_request' && github\.ref_protected/);
  assert.doesNotMatch(patcher, /debug \\{ signingConfig signingConfigs\\.aureliaRelease \\}/);
  assert.doesNotMatch(workflow, /BEGIN (?:RSA )?PRIVATE KEY/);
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

test('Google sign-in provider failures are not mislabeled as user cancellation', async () => {
  const source = await readFile(new URL('../android/templates/AureliaGoogleIdentityPlugin.java', import.meta.url), 'utf8');
  assert.match(source, /Google account selection was cancelled or could not be authorized/);
  assert.doesNotMatch(source, /Google sign-in was cancelled/);
});

test('native SQLCipher initialization failures are captured in secure diagnostics', async () => {
  const source = await readFile(new URL('../android/templates/CapacitorPmsStoragePlugin.java', import.meta.url), 'utf8');
  assert.match(source, /saveStorageDiagnostic\("native-sqlite-initialize",e\)/);
});
