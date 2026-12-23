import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const workflow = await readFile(new URL('../.github/workflows/android-native-compile.yml', import.meta.url), 'utf8');

test('PR 118 receives native Java compilation without assembling an APK', () => {
  assert.match(workflow, /push:[\s\S]*?branches:[\s\S]*?- feat\/first-launch-property-onboarding-20261203/);
  assert.match(workflow, /push:[\s\S]*?branches:[\s\S]*?- feat\/secure-master-folio-v2-20261222/);
  assert.match(workflow, /pull_request:[\s\S]*?branches:[\s\S]*?- feat\/optional-provider-backup-onboarding-20261202/);
  assert.doesNotMatch(workflow, /if:\s*github\.head_ref\s*!=\s*'feat\/first-launch-property-onboarding-20261203'/);
  assert.match(workflow, /compileDebugJavaWithJavac/);
  assert.doesNotMatch(workflow, /assemble(?:Debug|Release)|bundle(?:Debug|Release)|package(?:Debug|Release)/i);
});


test("native Gradle dependency insertion preserves a newline after every injected dependency", async () => {
  const patch = await readFile(new URL("../scripts/patch-android.js", import.meta.url), "utf8");
  assert.match(patch, /dependencyInsertAt \+= dependency\.length \+ 5;/);
  assert.doesNotMatch(patch, /dependencyInsertAt \+= dependency\.length \+ 6;/);
});
