import test from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = await readFile(path.join(root, 'index.html'), 'utf8');
const prepareWeb = await readFile(path.join(root, 'scripts', 'prepare-web.js'), 'utf8');

function localModuleSpecifiers(source) {
  const found = [];
  const pattern = /\b(?:import|export)\s+(?:[^'"]*?\s+from\s*)?['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  for (const match of source.matchAll(pattern)) {
    const specifier = match[1] || match[2];
    if (specifier.startsWith('.')) found.push(specifier);
  }
  return found;
}

async function assertModuleGraphExists(entryFiles) {
  const visited = new Set();
  const pending = [...entryFiles];
  while (pending.length) {
    const file = path.resolve(root, pending.pop());
    assert.ok(file.startsWith(root + path.sep), 'module path must remain inside the repository');
    if (visited.has(file)) continue;
    visited.add(file);
    await access(file);
    const source = await readFile(file, 'utf8');
    for (const specifier of localModuleSpecifiers(source)) {
      const dependency = path.resolve(path.dirname(file), specifier);
      assert.ok(dependency.startsWith(root + path.sep), 'relative module dependency must remain inside the repository');
      pending.push(path.relative(root, dependency));
    }
  }
  return [...visited].map(file => path.relative(root, file)).sort();
}

test('every literal module imported by the HTML shell and its local dependency graph exists', async () => {
  const entries = [...html.matchAll(/\bimport\s*\(\s*['"](.+?)['"]\s*\)/g)]
    .map(match => match[1])
    .filter(specifier => specifier.startsWith('.'))
    .map(specifier => path.normalize(specifier));
  assert.ok(entries.length > 0, 'HTML shell must declare its local module entry points');
  const graph = await assertModuleGraphExists(entries);
  assert.ok(graph.includes('src/performance/dirty-state.mjs'));
  assert.ok(graph.includes('src/onboarding/property-setup.mjs'));
  assert.ok(graph.includes('src/dining/calculations.mjs'));
});

test('production web preparation copies every local module family referenced by the HTML shell', () => {
  const directories = new Set(
    [...html.matchAll(/\bimport\s*\(\s*['"](.+?)['"]\s*\)/g)]
      .map(match => path.normalize(match[1]))
      .filter(specifier => specifier.startsWith('.'))
      .map(specifier => specifier.split(path.sep)[1])
  );
  const copyRules = {
    storage: /copyDirectory\(path\.join\(root, 'src', 'storage'\)/,
    performance: /copyDirectory\(path\.join\(root, 'src', 'performance'\)/,
    folios: /copyDirectory\(path\.join\(root, 'src', 'folios'\)/,
    onboarding: /copyDirectory\(path\.join\(root, 'src', 'onboarding'\)/,
    dining: /sourceDining, path\.join\(outputDir, 'src', 'dining'\)/,
    printing: /copyDirectory\(path\.join\(root, 'src', 'printing'\)/,
    reports: /copyDirectory\(path\.join\(root, 'src', 'reports'\)/,
    'aurelia-upi': /sourceUpi, path\.join\(outputDir, 'src', 'aurelia-upi'\)/
  };
  for (const directory of directories) {
    assert.ok(copyRules[directory], 'test must define a production-copy rule for ' + directory);
    assert.match(prepareWeb, copyRules[directory], 'production preparation must copy src/' + directory);
  }
});

test('startup failures are not mislabeled as SQLCipher failures before SQLCipher initialization', () => {
  assert.match(html, /let startupFailureStage = "property setup module loading"/);
  assert.match(html, /startupFailureStage = "dirty-state module loading"/);
  assert.match(html, /startupFailureStage = "workspace storage initialization"/);
  assert.match(html, /failureTitle \+ " — initialization stopped at "/);
  assert.match(html, /AURELIA PMS MODULE LOAD FAILED/);
  assert.match(html, /AURELIA PMS STARTUP FAILED/);
  assert.doesNotMatch(html, /NATIVE_SQLCIPHER BOOT FAILED — existing records were not modified/);
});

test('eager dynamic-import promises are observed immediately while remaining rejectable to startup consumers', () => {
  for (const name of ['folioDocumentModelPromise', 'propertySetupPromise', 'dirtyStateReady', 'diningCalculatorPromise']) {
    assert.ok(html.includes('void ' + name + '.catch(() => {})'), name + ' must have an immediate rejection observer');
  }
});

test('missing project modules are diagnosed separately from SQLCipher authentication failures', () => {
  assert.match(html, /function withModuleLoadContext/);
  assert.match(html, /AURELIA_MODULE_LOAD_FAILED/);
  assert.match(html, /single-file HTML preview cannot load project modules/);
  assert.match(html, /AURELIA PMS MODULE LOAD FAILED/);
  assert.match(html, /const moduleLoadFailure = nativeError && nativeError.code === "AURELIA_MODULE_LOAD_FAILED"/);
});


test('retired KMS implementation is not a required production web bundle directory', () => {
  assert.doesNotMatch(prepareWeb, /copyDirectory\\(path\\.join\\(root, 'src', 'security'\\)/);
});
