import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { transform } from 'esbuild';

const root = path.resolve(import.meta.dirname, '..');

test('mobile controls expose comfortable touch targets and immediate feedback', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(html, /@media\s*\(hover:\s*none\)\s*and\s*\(pointer:\s*coarse\)/);
  assert.match(html, /min-height:\s*44px/);
  assert.match(html, /touch-action:\s*manipulation/);
  assert.match(html, /prefers-reduced-motion:\s*reduce/);
});

test('production browser scripts minify and remain valid classic scripts', async () => {
  for (const name of ['stay-extension.js', 'aurelia-safe-storage.js', 'aurelia-pms.js']) {
    const source = fs.readFileSync(path.join(root, 'scripts', name), 'utf8');
    const result = await transform(source, {
      loader: 'js',
      target: 'es2020',
      minify: true,
      legalComments: 'eof',
      charset: 'utf8'
    });
    assert.ok(result.code.length < source.length, name + ' should be smaller after minification');
    assert.doesNotMatch(result.code, /sourceMappingURL=/, name + ' must not emit source maps');
    assert.doesNotThrow(() => new vm.Script(result.code), name + ' must remain syntactically valid');
  }
});

test('production packaging uses the same esbuild minification settings', () => {
  const build = fs.readFileSync(path.join(root, 'scripts', 'prepare-web.js'), 'utf8');
  assert.match(build, /await esbuild\.transform\(source/);
  assert.match(build, /minify:\s*true/);
  assert.match(build, /target:\s*'es2020'/);
});
