import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('Android debug workflow can restore the user-owned stable debug key without committing private signing material', async () => {
  const workflow = await readFile(new URL('../.github/workflows/android-debug-apk.yml', import.meta.url), 'utf8');
  assert.match(workflow, /AURELIA_DEBUG_KEYSTORE_BASE64/);
  assert.match(workflow, /CB0EFED10AC4D4193105EA0CF3C43390E1837EC6C3A8E197008FCA5B5B73C746/i);
  assert.match(workflow, /runner-generated key and cannot update an existing installation/);
  assert.match(workflow, /keytool -list -v/);
  const restoreStep = workflow.slice(workflow.indexOf('- name: Restore stable Aurelia debug signing key'), workflow.indexOf('- name: Install Android SDK packages'));
  assert.match(restoreStep, /^\s*if: github\.event_name != 'pull_request' && github\.ref_protected$/m, 'stable signing material must never enter pull-request or unprotected branch jobs');
  assert.ok(workflow.indexOf('Report APK signing certificate fingerprint') < workflow.indexOf('Upload installable debug APK'), 'APK signer must be verified before artifact publication');
  assert.match(workflow, /EXPECTED_SHA1="0024e318473fcc56f3acbe83407f5c131790c109"/);
  assert.match(workflow, /::error::Pinned APK signer SHA-1 is not registered in the committed google-services\.json/);
  assert.match(workflow, /ephemeral runner signing key/);
  assert.match(restoreStep, /AURELIA_DEBUG_KEYSTORE_BASE64: \$\{\{ secrets\.AURELIA_DEBUG_KEYSTORE_BASE64 \}\}/);
  assert.doesNotMatch(workflow, /BEGIN (?:RSA )?PRIVATE KEY/);
});
