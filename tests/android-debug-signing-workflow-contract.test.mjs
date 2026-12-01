import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('Android debug workflow can restore the user-owned stable debug key without committing private signing material', async () => {
  const workflow = await readFile(new URL('../.github/workflows/android-debug-apk.yml', import.meta.url), 'utf8');
  assert.match(workflow, /AURELIA_DEBUG_KEYSTORE_BASE64/);
  assert.match(workflow, /CB0EFED10AC4D4193105EA0CF3C43390E1837EC6C3A8E197008FCA5B5B73C746/i);
  assert.match(workflow, /runner-generated key and cannot update an existing installation/);
  assert.match(workflow, /keytool -list -v/);
  assert.doesNotMatch(workflow, /BEGIN (?:RSA )?PRIVATE KEY/);
});
