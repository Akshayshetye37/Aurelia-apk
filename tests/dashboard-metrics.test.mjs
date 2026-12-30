import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readPmsSource } from "./helpers/read-pms-source.mjs";

const html = await readPmsSource(import.meta.url);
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

test('dashboard housekeeping alert describes rooms that need cleaning accurately', () => {
  assert.match(home, /const cleaningRooms = S\.rooms\.filter\(r => r\.s === "clean"\)/);
  assert.match(home, /\$\{cleaningRooms\.length\} room[\s\S]{0,60}need cleaning/);
  assert.doesNotMatch(home, /awaiting release/);
});

test('dashboard avoids presenting the cumulative revenue counter as daily revenue', () => {
  assert.match(home, /In-House Folio Due/);
  assert.match(home, /outstandingTotal/);
  assert.match(home, /Open Folios/);
  assert.doesNotMatch(home, /S\.todayRevenue|S\.histRevenue|Revenue Today|Revenue Pulse/);
});

test('dashboard shows an unavailable occupancy value when there are no active rooms', () => {
  assert.match(home, /occPct == null \? "—" : occPct \+ "%"/);
  assert.match(home, /No active rooms to summarize\./);
});

test('dashboard empty arrival and departure messages do not imply completed activity', () => {
  assert.match(home, /No arrivals scheduled for today\./);
  assert.match(home, /No departures scheduled for today\./);
});

test('availability dialog explains an empty active-room inventory', () => {
  const availabilityStart = html.indexOf('function openAvailabilityModal()');
  const availabilityEnd = html.indexOf('function bookingOccupantRow', availabilityStart);
  const availability = html.slice(availabilityStart, availabilityEnd);
  assert.match(availability, /Add an active room before checking availability\./);
});

test('dashboard folio list is limited to positive outstanding balances', () => {
  assert.match(home, /inHouse\.map\(b => \(\{ booking: b, due: bookingDue\(b\) \}\)\)\.filter\(item => item\.due > 0\)/);
  assert.match(home, /outstandingFolios\.slice\(0, 6\)/);
  assert.match(home, /No outstanding in-house folio balances\./);
});
