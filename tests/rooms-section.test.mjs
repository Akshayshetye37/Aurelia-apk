import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readPmsSource } from "./helpers/read-pms-source.mjs";

const html = await readPmsSource(import.meta.url);
const roomsStart = html.indexOf('    rooms() {', html.indexOf('const VIEWS = {'));
const roomsEnd = html.indexOf('\n    stays() {', roomsStart);
assert.ok(roomsStart >= 0 && roomsEnd > roomsStart, 'rooms view must be present');
const rooms = html.slice(roomsStart, roomsEnd);
const plannerStart = html.indexOf('    stays() {', roomsStart);
const plannerEnd = html.indexOf('    dining() {', plannerStart);
const planner = html.slice(plannerStart, plannerEnd);
const actionStart = html.indexOf('    /* Rooms CRUD */');
const actionEnd = html.indexOf('    /* Dining Actions */', actionStart);
assert.ok(actionStart >= 0 && actionEnd > actionStart, 'room CRUD actions must be present');
const actions = html.slice(actionStart, actionEnd);

test('room list has explicit filters and an empty state', () => {
  for (const token of ['data-room-filter', 'Ready', 'Occupied', 'Cleaning', 'Out of Service', 'No chambers match this filter.']) {
    assert.ok(rooms.includes(token), 'missing room list contract: ' + token);
  }
});

test('room cards safely escape room identifiers and display a known status label', () => {
  assert.match(rooms, /data-room="\$\{esc\(r\.n\)\}"/);
  assert.match(rooms, /statusLabels\[r\.s\]/);
});

test('room creation and edits reject invalid rates and duplicate room identifiers', () => {
  assert.match(actions, /Number\.isFinite\(rate\)/);
  assert.match(actions, /normalizedNumber/);
  assert.match(actions, /Room .* already exists/);
});

test('room number changes cannot rewrite historical booking room references', () => {
  assert.match(actions, /Room number cannot be changed because booking history references this room/);
  assert.doesNotMatch(actions, /S\.bookings\.forEach\(b => \{ if \(String\(b\.room\) === orig\) b\.room = n; \}\)/);
});

test('out-of-service transition is blocked while active bookings exist', () => {
  assert.match(actions, /selectedStatus === "out"/);
  assert.match(actions, /booking\.st !== "done"/);
  assert.match(actions, /cannot be marked out of service/);
});

test('room save and delete await durable persistence and roll back on failure', () => {
  assert.match(actions, /if \(!\(await persistMutation\(\)\)\)/);
  assert.match(actions, /S\.rooms = previousRooms/);
  assert.match(actions, /S\.audit = previousAudit/);
});

test('room deletion is guarded against missing and actively booked rooms', () => {
  assert.match(actions, /This room no longer exists/);
  assert.match(actions, /Room has active bookings/);
});

test('14-day planner does not offer booking actions for out-of-service rooms', () => {
  assert.match(planner, /if \(!b && r\.s === "out"\)/);
  assert.match(planner, /class="out-cell"/);
  assert.match(planner, /data-action="new-booking"/);
});

test('room number can be renamed when no booking references exist', () => {
  assert.match(actions, /existing\.n = n/);
});
