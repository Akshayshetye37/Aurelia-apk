import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [html, readme, upiTheme] = await Promise.all([
  readFile(new URL('../index.html', import.meta.url), 'utf8'),
  readFile(new URL('../README.md', import.meta.url), 'utf8'),
  readFile(new URL('../assets/aurelia-upi.css', import.meta.url), 'utf8')
]);

test('document head declares Aurelia PMS identity, viewport, privacy and restrictive CSP', () => {
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<title>Aurelia PMS/);
  assert.match(html, /name="description"/);
  assert.match(html, /name="application-name" content="Aurelia PMS"/);
  assert.match(html, /name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"/);
  assert.match(html, /name="referrer" content="no-referrer"/);
  assert.match(html, /script-src 'self' 'sha256-[A-Za-z0-9+/=]+'/);
  assert.doesNotMatch(html, /script-src[^;]*'unsafe-inline'/);
  assert.match(html, /script-src-attr 'none'/);
  assert.match(html, /worker-src 'none'/);
  assert.match(html, /default-src 'self'/);
  assert.match(html, /frame-src 'none'/);
  assert.match(html, /child-src 'none'/);
  assert.match(html, /object-src 'none'/);
  assert.match(html, /base-uri 'self'/);
  assert.match(html, /form-action 'self'/);
  assert.match(html, /manifest-src 'self'/);
});

test('application shell loads the uploaded PMS design and local UPI assets', () => {
  assert.match(html, /--bg:\s*#04202b/);
  assert.match(html, /--gold:\s*#5fd3e6/);
  assert.match(html, /href="\.\/assets\/aurelia-upi\.css"/);
  assert.match(html, /src="\.\/assets\/qrcode\.min\.js"/);
  assert.match(html, /src="\.\/src\/aurelia-upi\/app\.mjs"/);
  assert.match(html, /id="main-view"/);
  assert.match(html, /id="mobile-dock"/);
});

test('frontend runtime has no remote font, chart, QR or CSS dependencies', () => {
  assert.doesNotMatch(html, /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|api\.qrserver\.com/);
  assert.doesNotMatch(upiTheme, /@import\s+url\s*\(|https?:\/\//i);
});

test('README documents the actual local build and test workflow', () => {
  assert.match(readme, /npm test/);
  assert.match(readme, /npm run build/);
  assert.match(readme, /Aurelia UPI/);
});


test('mobile toast positioning cannot stretch between top and bottom viewport edges', () => {
  assert.ok(html.includes('#toast { top: auto; bottom: calc(148px'));
  assert.ok(html.includes('#toast{left:50%;top:auto;bottom:calc(148px'));
  assert.ok(html.includes('max-height:30vh;width:fit-content'));
});

test('HTML output avoids inline event-handler attributes and javascript URLs', () => {
  const markup = html.replace(/<script\b[\s\S]*?<\/script>/gi, '');
  assert.doesNotMatch(markup, /\son[a-z]+\s*=/i);
  assert.doesNotMatch(markup, /(?:href|src)\s*=\s*["']\s*javascript:/i);
});
test('application HTML has unique static IDs and no executable HTML injection hooks', () => {
  const markup = html.replace(/<script\b[\s\S]*?<\/script>/gi, '').replace(/<style\b[\s\S]*?<\/style>/gi, '');
  const ids = [...markup.matchAll(/\bid=["']([^"']+)["']/gi)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length, 'static HTML IDs must be unique');
  assert.doesNotMatch(html, /\bonclick\s*=/i);
  assert.doesNotMatch(html, /(?:href|src)\s*=\s*["']\s*javascript:/i);
  assert.doesNotMatch(html, /\beval\s*\(|new Function\s*\(/);
});

 
test('guest rendering indexes booking counts once instead of scanning all bookings per guest', () => {
  const start = html.indexOf('    guests() {');
  const end = html.indexOf('    inv() {', start);
  assert.ok(start >= 0 && end > start, 'guest renderer must remain discoverable');
  const renderer = html.slice(start, end);
  assert.match(renderer, /const stayCounts = new Map\(\)/);
  assert.match(renderer, /for \(const booking of S\.bookings\)/);
  assert.match(renderer, /stayCounts\.get\(g\.n\)/);
  assert.doesNotMatch(renderer, /S\.bookings\.filter\(b => b\.g === g\.n\)/);
});
