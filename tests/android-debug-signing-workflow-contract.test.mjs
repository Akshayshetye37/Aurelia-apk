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
  assert.match(workflow, /FIREBASE_GOOGLE_SERVICES_JSON/);
  assert.match(workflow, /storetype PKCS12/);
  assert.match(workflow, /8e334d04fbd77f312b742f00231f66a82324922a/);
  assert.match(workflow, /562c833fcb8808b226d6b0c33633c9771a47ec63cca5c42d8ef16c4c7b92bf86/);
  assert.match(workflow, /APK signer does not match the canonical Aurelia release keystore/);
  assert.match(workflow, /Firebase secret does not register the canonical release certificate SHA-1/);
  assert.doesNotMatch(workflow, /AURELIA_DEBUG_KEYSTORE_BASE64|0024e318473fcc56f3acbe83407f5c131790c109|cb0efed10ac4d4193105ea0cf3c43390e1837ec6c3a8e197008fca5b5b73c746/);
  assert.match(patcher, /AURELIA_RELEASE_SIGNING_REQUIRED/);
  assert.match(patcher, /storeType 'PKCS12'/);
  assert.match(patcher, /debug \{ signingConfig signingConfigs\.aureliaRelease \}/);
  assert.match(patcher, /release \{ signingConfig signingConfigs\.aureliaRelease \}/);
  const protectedRestore = workflow.slice(workflow.indexOf('- name: Restore and verify canonical Aurelia release keystore'), workflow.indexOf('- name: Restore protected Firebase configuration'));
  assert.match(protectedRestore, /if: github\.event_name != 'pull_request' && github\.ref_protected/);
  assert.match(workflow, /Apply Aurelia native templates without signing secrets/);
  assert.ok(workflow.indexOf('Verify APK signer before publication') < workflow.indexOf('Upload installable debug APK'));
  assert.doesNotMatch(workflow, /BEGIN (?:RSA )?PRIVATE KEY/);
});
