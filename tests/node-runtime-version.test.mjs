import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const expectedNodeVersion = '26.15.1';
const root = new URL('../', import.meta.url);
const read = (path) => readFile(new URL(path, root), 'utf8');

test('the repository pins one exact Node.js runtime for local and npm environments', async () => {
  const [nvmrc, packageJsonText, packageLockText] = await Promise.all([
    read('.nvmrc'),
    read('package.json'),
    read('package-lock.json')
  ]);
  const packageJson = JSON.parse(packageJsonText);
  const packageLock = JSON.parse(packageLockText);

  assert.equal(nvmrc.trim(), expectedNodeVersion);
  assert.equal(packageJson.engines?.node, expectedNodeVersion);
  assert.equal(packageLock.packages?.['']?.engines?.node, expectedNodeVersion);
});

test('every repository-controlled GitHub Node.js setup uses the pinned .nvmrc', async () => {
  const workflowPaths = [
    '.github/workflows/android-apk.yml',
    '.github/workflows/android-native-compile.yml',
    '.github/workflows/build-apk.yml',
    '.github/workflows/dependency-security-audit.yml',
    '.github/workflows/node-contract-tests.yml',
    '.github/workflows/sentry-runtime-apk.yml',
    '.github/workflows/sentry-sourcemaps.yml',
    '.github/workflows/trusted-release-signing.yml'
  ];
  const workflows = await Promise.all(workflowPaths.map(read));
  let setupCount = 0;

  for (const [index, workflow] of workflows.entries()) {
    const setups = workflow.match(/uses:\s*actions\/setup-node@/g) ?? [];
    setupCount += setups.length;
    assert.ok(setups.length > 0, workflowPaths[index] + ' must configure Node.js explicitly');
    assert.equal((workflow.match(/node-version-file:\s*\.nvmrc/g) ?? []).length, setups.length,
      workflowPaths[index] + ' must pin every setup-node step through .nvmrc');
    assert.doesNotMatch(workflow, /node-version:\s*['"]?2[024]['"]?/,
      workflowPaths[index] + ' must not retain an older Node.js major');
  }

  assert.equal(setupCount, 9, 'all nine repository-controlled setup-node steps must be pinned');
});
