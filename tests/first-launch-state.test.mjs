import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const start = html.indexOf('  /* Fresh installs start with no fabricated property');
const end = html.indexOf('  let S = createDefaultState();', start);
assert.notEqual(start, -1, 'fresh-install state factory must exist');
assert.notEqual(end, -1, 'fresh-install state factory must terminate before state initialization');
const factory = html.slice(start, end);

test('fresh installs contain no fabricated operational or payment records', () => {
  for (const key of [
    'rooms', 'guests', 'bookings', 'cancelled', 'financialLedger',
    'tables', 'sales', 'inventory', 'stockLedger', 'expenses',
    'upiSessions', 'upiAlerts', 'histRevenue', 'audit'
  ]) {
    assert.match(factory, new RegExp('\\b' + key + ': \\[\\]'));
  }
  assert.match(factory, /todayRevenue: 0/);
  assert.ok(factory.includes("menu: { Starters: [], Mains: [], Desserts: [], Drinks: [] }"));
  assert.doesNotMatch(factory, /Aarav Deshmukh|Priya Kulkarni|UTR[0-9]+|INV-2026|UPI-901|SIG-401|MH-12-TR-4409/);
});

test('fresh-install defaults do not expose a sample-data reset action', () => {
  assert.doesNotMatch(html, /data-action="reset-demo"|confirm-reset-demo|Reset Sample Data|reset-demo/);
});

test('existing persisted and legacy records still load before fresh defaults are written', () => {
  const loadStart = html.indexOf('  async function loadState()');
  const saveStart = html.indexOf('  function saveState(', loadStart);
  const loader = html.slice(loadStart, saveStart);
  assert.match(loader, /if \(stored != null\)/);
  assert.match(loader, /if \(legacy\.raw\)/);
  assert.match(loader, /if \(projectLegacy\.raw\)/);
  assert.match(loader, /migrateLegacyProjectState/);
  assert.match(loader, /persistenceLoadBlocked = true/);
  assert.match(loader, /Original records were retained/);
});

test('ticket details and guest terms await durable persistence before success', () => {
  const dining = html.slice(html.indexOf('act === "dining-save-meta"'), html.indexOf('act === "dining-to-room"'));
  const terms = html.slice(html.indexOf('act === "save-terms"'), html.indexOf('act === "toggle-auto"'));
  for (const block of [dining, terms]) {
    assert.match(block, /await persistMutation\(/);
    assert.doesNotMatch(block, /saveState\(\);\s*toast\(/);
  }
});
