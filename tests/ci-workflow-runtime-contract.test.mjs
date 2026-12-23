import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const workflowPaths = [
  '../.github/workflows/node-contract-tests.yml',
  '../.github/workflows/android-native-compile.yml',
  '../.github/workflows/dependency-security-audit.yml'
];

test('CI workflows use supported GitHub Actions runtimes', async () => {
  const workflows = await Promise.all(workflowPaths.map(path =>
    readFile(new URL(path, import.meta.url), 'utf8')
  ));

  for (const workflow of workflows) {
    assert.match(workflow, /actions\/checkout@v7/);
    assert.match(workflow, /actions\/setup-node@v7/);
    assert.doesNotMatch(workflow, /actions\/(?:checkout|setup-node)@v4/);
  }

  assert.match(workflows[1], /actions\/setup-java@v6/);
  assert.doesNotMatch(workflows[1], /actions\/setup-java@v4/);
});
