import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const homeStart = html.indexOf('    home() {', html.indexOf('const VIEWS = {'));
const homeEnd = html.indexOf('\n    rooms() {', homeStart);
assert.ok(homeStart >= 0 && homeEnd > homeStart, 'dashboard view must be present');
const home = html.slice(homeStart, homeEnd);

test('dashboard occupancy is calculated from occupied active rooms, not booking count', () => {
  assert.match(home, /const activeRooms = S\.rooms\.filter\(r => r\.s !== "out"\)/);
  assert.match(home, /const occupiedRooms = activeRooms\.filter\(r => r\.s === "occ"\)/);
  assert.match(home, /occupiedRooms\.length \/ activeRooms\.length/);
  assert.match(home, /\$\{occupiedRooms\.length\} of \$\{activeRooms\.length\}/);
});

test('dashboard arrivals and departures include only records due on the property date', () => {
  assert.match(home, /b\.st === "res" && Number\(b\.in\) === 0/);
  assert.match(home, /b\.st === "in" && Number\(b\.out\) === 0/);
  assert.doesNotMatch(home, /Number\(b\.(?:in|out)\) <= 0/);
});

test('dashboard suite mix excludes out-of-service rooms from its denominator', () => {
  assert.match(home, /const roomTypes = \[\.\.\.new Set\(activeRooms\.map\(r => r\.t\)\)\]/);
  assert.match(home, /const group = activeRooms\.filter\(r => r\.t === type\)/);
});

test('dashboard labels booking count as stays rather than individual guests', () => {
  assert.match(home, /<div class="kpi-label">In-House Stays<\/div>/);
  assert.match(home, /<div class="kpi-sub">Checked-in bookings<\/div>/);
});
