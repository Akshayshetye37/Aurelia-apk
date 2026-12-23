import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));

test('plist is pinned to the first release fixing both known binary parser DoS advisories', () => {
  assert.equal(manifest.overrides?.plist, '5.1.2');
  const plist = lock.packages['node_modules/plist'];
  assert.equal(plist.version, '5.1.2');
  assert.equal(plist.resolved, 'https://registry.npmjs.org/plist/-/plist-5.1.2.tgz');
  assert.equal(plist.integrity, 'sha512-sAsRKAzFGIdewBCE1IptS7Ncvi0JTjTkFrhjwjT6dDS+R3PIrSLosErSJCfpfnpJ1v5lRh7ZLQnERZnEiUDj/A==');
  assert.equal(plist.engines.node, '>=18');
  assert.deepEqual(plist.dependencies, {
    '@xmldom/xmldom': '^0.9.10',
    xmlbuilder: '^15.1.1'
  });
  assert.equal(lock.packages['node_modules/base64-js'], undefined);
});

test('Capacitor CLI and native-run transitive plist ranges are overridden by the root security pin', () => {
  assert.equal(lock.packages['node_modules/@capacitor/cli'].dependencies.plist, '^3.1.0');
  assert.equal(lock.packages['node_modules/native-run'].dependencies.plist, '^3.1.0');
  assert.equal(manifest.engines.node, '26.15.1');
  assert.equal(manifest.overrides.plist, '5.1.2');
});
