import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const theme = await readFile(new URL('../assets/aurelia-ultra-theme.css', import.meta.url), 'utf8');

test('Aurelia ultra theme is linked locally after the inline base theme', () => {
  const link = html.indexOf('./assets/aurelia-ultra-theme.css');
  const headEnd = html.indexOf('</head>');
  assert.ok(link > 0 && link < headEnd, 'theme stylesheet must load in the document head');
  assert.match(html, /<link rel="stylesheet" href="\.\/assets\/aurelia-ultra-theme\.css">/);
});

test('premium visual tokens define dark and light themes without replacing app logic', () => {
  assert.match(theme, /--aurelia-canvas:\s*#071b23/i);
  assert.match(theme, /--aurelia-lagoon:\s*#62d8cf/i);
  assert.match(theme, /--aurelia-champagne:\s*#e9c58c/i);
  assert.match(theme, /body\[data-theme="light"\]/);
  assert.match(theme, /body:not\(\[data-theme="light"\]\)/);
  assert.match(theme, /\.hero::before/);
  assert.match(theme, /\.kpi-card::after/);
});

test('operational components retain responsive, touch-friendly visual states', () => {
  assert.match(theme, /\.mobile-dock/);
  assert.match(theme, /\.mobile-new-booking/);
  assert.match(theme, /\.modal-panel/);
  assert.match(theme, /min-height:\s*44px/);
  assert.match(theme, /@media\s*\(max-width:\s*640px\)/);
});

test('theme preserves keyboard focus, disabled states, reduced motion and forced-colour support', () => {
  assert.match(theme, /:focus-visible/);
  assert.match(theme, /button:disabled/);
  assert.match(theme, /prefers-reduced-motion:\s*reduce/);
  assert.match(theme, /forced-colors:\s*active/);
});

test('theme adds no remote font, script, image or stylesheet dependency', () => {
  assert.doesNotMatch(theme, /https?:\/\/|@import\s+url|fonts\.googleapis|fonts\.gstatic/i);
  assert.doesNotMatch(html, /fonts\.googleapis\.com|fonts\.gstatic\.com/);
});
