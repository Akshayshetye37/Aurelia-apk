import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');

test('uploaded Aurelia PMS design uses the local seaside palette with accessible light-theme tokens', () => {
  assert.match(html, /--bg:\\s*#04202b/);
  assert.match(html, /--gold:\\s*#5fd3e6/);
  assert.match(html, /--emerald:\\s*#3fe0b4/);
  assert.match(html, /body\\[data-theme="light"\\]/);
  assert.match(html, /--serif:\\s*var\\(--sans\\)/);
  assert.match(html, /--sans:\\s*"Manrope",system-ui/);
});

test('uploaded theme has consistent cards, responsive dock and modal surfaces', () => {
  assert.match(html, /\.card\s*\{/);
  assert.match(html, /\.mobile-dock\s*\{/);
  assert.match(html, /\.modal-panel/);
  assert.match(html, /@media\s*\(max-width:/);
});

test('uploaded theme retains focus visibility, reduced motion and disabled control affordances', () => {
  assert.match(html, /:focus-visible/);
  assert.match(html, /prefers-reduced-motion:\s*reduce/);
  assert.match(html, /button:disabled/);
  assert.match(html, /input:disabled/);
});

test('uploaded design uses local system fallbacks and no external font runtime', () => {
  assert.doesNotMatch(html, /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.tailwindcss\.com/);
});
