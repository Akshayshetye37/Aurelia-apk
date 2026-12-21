import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [html, css] = await Promise.all([
  readFile(new URL('../index.html', import.meta.url), 'utf8'),
  readFile(new URL('../assets/aurelia-horizon.css', import.meta.url), 'utf8')
]);

test('Horizon is the only active design stylesheet', () => {
  assert.match(html, /href="\.\/assets\/aurelia-horizon\.css"/);
  assert.doesNotMatch(html, /aurelia-prism-atelier\.css/);
  assert.doesNotMatch(html, /aurelia-ultra-theme\.css/);
});

test('Horizon provides dark and light semantic surfaces and readable accents', () => {
  assert.match(css, /--h-canvas:\s*#0b1220/i);
  assert.match(css, /--h-surface:\s*#121c2d/i);
  assert.match(css, /--h-accent:\s*#9aa9ff/i);
  assert.match(css, /body\[data-theme="light"\]/);
  assert.match(css, /--h-canvas:\s*#f4f6fa/i);
  assert.match(css, /--h-ink:\s*#182235/i);
});

test('Horizon controls, navigation and accessibility affordances are consistent', () => {
  assert.match(css, /\.btn\s*\{[^}]*min-height:48px/s);
  assert.match(css, /\.icon-btn\s*\{[^}]*min-height:48px/s);
  assert.match(css, /\.dock-btn svg\s*\{[^}]*width:24px/s);
  assert.match(css, /\.dock-btn\s*\{[^}]*font-size:11px/s);
  assert.match(css, /:focus-visible/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.match(css, /forced-colors:\s*active/);
  assert.match(css, /contain:\s*layout style/);
  assert.doesNotMatch(css, /contain:\s*layout paint/);
});
