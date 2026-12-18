import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [html, css] = await Promise.all([
  readFile(new URL('../index.html', import.meta.url), 'utf8'),
  readFile(new URL('../assets/aurelia-prism-atelier.css', import.meta.url), 'utf8')
]);

function luminance(hex) {
  const rgb = hex.replace('#', '').match(/../g).map(part => parseInt(part, 16) / 255);
  const linear = rgb.map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrast(foreground, background) {
  const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

test('application loads the new Prism Atelier stylesheet and no superseded theme', () => {
  assert.equal((html.match(/href="\.\/assets\/aurelia-prism-atelier\.css"/g) || []).length, 1);
  assert.doesNotMatch(html, /aurelia-ultra-theme\.css/);
  assert.match(html, /href="\.\/assets\/aurelia-upi\.css"[\s\S]*href="\.\/assets\/aurelia-prism-atelier\.css"/);
});

test('Prism Atelier uses a distinctive jewel palette and sculpted dimensional surfaces', () => {
  assert.match(css, /--a-canvas:\s*#10101b/i);
  assert.match(css, /--a-violet:\s*#a78bfa/i);
  assert.match(css, /--a-coral:\s*#ff6b7d/i);
  assert.match(css, /--a-lime:\s*#b8f36a/i);
  assert.match(css, /radial-gradient/);
  assert.match(css, /inset 0 1px 0/);
  assert.match(css, /border-radius:\s*30px 30px 30px 12px/);
  assert.doesNotMatch(css, /Sculpted Coastal Luxe|#62d8cf|#e9c58c/i);
});

test('core dark-mode text, accents and status colours meet WCAG AA contrast', () => {
  assert.ok(contrast('#f8f6ff', '#10101b') >= 7);
  assert.ok(contrast('#c0bdd2', '#1b1c2b') >= 7);
  assert.ok(contrast('#a78bfa', '#10101b') >= 4.5);
  assert.ok(contrast('#ff6b7d', '#10101b') >= 4.5);
  assert.ok(contrast('#b8f36a', '#10101b') >= 4.5);
});

test('primary controls keep readable text across every gradient stop', () => {
  for (const stop of ['#bca5ff', '#d5a0ff', '#ff9eae']) {
    assert.ok(contrast('#171321', stop) >= 4.5, 'insufficient contrast for ' + stop);
  }
  for (const stop of ['#4d2aa8', '#7032b9', '#8c2c52']) {
    assert.ok(contrast('#f8f6ff', stop) >= 4.5, 'insufficient contrast for ' + stop);
  }
  assert.match(css, /\.btn\s*\{[\s\S]*?color:\s*#171321/);
  assert.match(css, /\.dock-btn\.active[\s\S]*?color:\s*#171321/);
});

test('Android layout respects safe areas, compact phones and touch targets', () => {
  assert.match(css, /env\(safe-area-inset-top/);
  assert.match(css, /env\(safe-area-inset-bottom/);
  assert.match(css, /@media\s*\(max-width:\s*420px\)/);
  assert.match(css, /\.mobile-dock[\s\S]*?min-height:\s*48px/);
  assert.match(css, /\.mobile-new-booking[\s\S]*?min-height:\s*48px/);
  assert.match(css, /\.icon-btn[\s\S]*?min-height:\s*42px/);
  assert.match(css, /\.btn\s*\{[\s\S]*?min-height:\s*46px/);
});

test('accessibility preferences and keyboard focus remain supported', () => {
  assert.match(css, /:focus-visible/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.match(css, /forced-colors:\s*active/);
  assert.match(css, /@media\s+print/);
});

test('new visual layer has no remote dependencies or imported fonts', () => {
  assert.doesNotMatch(css, /@import\s+url|https?:\/\//i);
  assert.doesNotMatch(html, /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net/);
});


test('every declared data-action has a delegated click or explicit change handler', () => {
  const clickStart = html.indexOf('document.addEventListener("click"');
  const changeStart = html.indexOf('document.addEventListener("change"');
  assert.ok(clickStart >= 0 && changeStart > clickStart);
  const clickHandler = html.slice(clickStart, changeStart);
  const changeHandler = html.slice(changeStart);
  const actions = [...new Set([...html.matchAll(/data-action=["']([^"']+)["']/g)]
    .map(match => match[1])
    .filter(action => !action.includes("$" + "{")))];
  assert.ok(actions.length >= 100, 'unexpectedly small action surface');
  const unhandled = actions.filter(action => {
    const clickHandled = clickHandler.includes('act === "' + action + '"') ||
      clickHandler.includes("act === '" + action + "'");
    if (clickHandled) return false;
    if (action === "dining-link-room") {
      return !changeHandler.includes('e.target.id === "dining-room-link"') ||
        !changeHandler.includes('t.room = roomNum');
    }
    return true;
  });
  assert.deepEqual(unhandled, []);
});


test('modern colour mixing has solid fallbacks for older Android WebView versions', () => {
  assert.match(css, /background: var\(--bg\);[\s\S]*?background: color-mix/);
  assert.match(css, /border: 1px solid var\(--crimson\);[\s\S]*?border: 1px solid color-mix/);
  assert.match(css, /background: var\(--bg-card\);[\s\S]*?color-mix\(in srgb, var\(--bg-card\)/);
  assert.match(css, /border: 1px solid var\(--border-strong\);[\s\S]*?color-mix\(in srgb, var\(--a-violet\)/);
  assert.match(css, /background: var\(--bg-elev\);[\s\S]*?background: color-mix/);
});
