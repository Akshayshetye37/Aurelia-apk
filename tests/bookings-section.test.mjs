import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readPmsSource } from "./helpers/read-pms-source.mjs";

const html = await readPmsSource(import.meta.url);
const actionStart = html.indexOf('  document.addEventListener("click", async e => {');
const actionEnd = html.indexOf('\n  /* Boot only after', actionStart);
assert.ok(actionStart >= 0 && actionEnd > actionStart, 'async delegated action handler must exist');
const actions = html.slice(actionStart, actionEnd);
const coreStart = html.indexOf('  /* Core Calculations */');
const coreEnd = html.indexOf('  /* Toast & Modal */', coreStart);
const core = html.slice(coreStart, coreEnd);
const bookingStart = html.indexOf('  function openNewBookingModal(');
const bookingEnd = html.indexOf('  function openFolioModal(', bookingStart);
const bookingModal = html.slice(bookingStart, bookingEnd);
const extensionStart = html.indexOf('  function openExtendStayModal(');
const extensionEnd = html.indexOf('  function openUpiIntentModal(', extensionStart);
const extension = html.slice(extensionStart, extensionEnd);

test('room availability fails closed for invalid dates, missing rooms and out-of-service rooms', () => {
  assert.match(core, /!room \|\| room\.s === "out"/);
  assert.match(core, /!Number\.isFinite\(from\).*!Number\.isFinite\(to\)/);
  assert.match(core, /to <= from/);
});

test('new reservation validates real calendar dates, stay range and both times', () => {
  assert.match(actions, /validDate\(ci\).*validDate\(co\)/);
  assert.match(actions, /validTime\(tin\).*validTime\(tout\)/);
  assert.match(actions, /new Set\(selectedRooms\)/);
});

test('new reservations reject stale or unavailable room selections', () => {
  assert.match(actions, /!getRoom\(roomNum\) \|\| !isRoomFree\(roomNum, a, z\)/);
});

test('new reservation stores the booked nightly rate so later room-rate edits cannot rewrite its folio', () => {
  assert.match(core, /bookingNightlyRate/);
  assert.match(core, /Number\.isFinite\(Number\(b\.rateAtBooking\)\)/);
  assert.match(actions, /rateAtBooking, in: a, out: z/);
});

test('reservation group, guest changes, revenue and audit are saved atomically with rollback', () => {
  assert.match(actions, /const previousBookings = S\.bookings\.slice\(\)/);
  assert.match(actions, /if \(!\(await persistMutation\(\)\)\)/);
  assert.match(actions, /S\.bookings = previousBookings; S\.guests = previousGuests/);
});

test('check-in only accepts active reservations within the booked date range', () => {
  assert.match(actions, /b\.st !== "res"/);
  assert.match(actions, /Number\(b\.in\) > todayOffset \|\| Number\(b\.out\) <= todayOffset/);
  assert.match(actions, /!r \|\| r\.s !== "ready" \|\| !isRoomFree/);
});

test('check-in awaits durable persistence and rolls back booking, room, guest and audit state', () => {
  assert.match(actions, /b\.checkInTime = checkInTime; b\.actualCheckInAt/);
  assert.match(actions, /Object\.assign\(b, previousBooking\)/);
  assert.match(actions, /S\.guests = previousGuests; S\.audit = previousAudit/);
});

test('checkout awaits durable persistence and restores booking and room state on failure', () => {
  assert.match(html, /async function completeCheckout/);
  assert.match(html, /Object\.assign\(b, previousBooking\); if \(room && previousRoom\) Object\.assign\(room, previousRoom\)/);
});

test('stay extension validates the booking before reading it and supports reservations and in-house stays', () => {
  assert.match(actions, /!b \|\| !\["res", "in"\]\.includes\(b\.st\)/);
  assert.match(actions, /Number\.isFinite\(newOut\)/);
  assert.match(actions, /isRoomFree\(b\.room, b\.out, newOut, b\.id\)/);
});

test('stay extension preserves the booked nightly rate and persists with rollback', () => {
  assert.match(actions, /const rate = bookingNightlyRate\(b\)/);
  assert.match(actions, /Object\.assign\(b, previousBooking\); S\.audit = previousAudit/);
});

test('manual folio and checkout payments persist before showing success and roll back on failure', () => {
  assert.match(html, /async function recordManualFolioPayment/);
  assert.match(html, /async function recordCheckoutPayment/);
  assert.match(actions, /b\.pays = previousPays; S\.todayRevenue = previousRevenue; S\.audit = previousAudit/);
});

test('folio charges and discounts validate input and persist before success', () => {
  assert.match(actions, /Number\.isFinite\(a\).*a <= 0/);
  assert.match(actions, /dc > roomSubtotal\(b\) \+ chargesSubtotal\(b\)/);
  assert.match(actions, /b\.ch = previousCharges; S\.audit = previousAudit/);
  assert.match(actions, /b\.dc = previousDiscount; S\.audit = previousAudit/);
});

test('room availability empty state does not present unavailable rooms as selectable', () => {
  assert.match(bookingModal, /No active rooms are available for these dates/);
  assert.doesNotMatch(bookingModal, /dateFreeRooms\.length \? dateFreeRooms/);
});

test('check-in and extension time validation use working digit patterns', () => {
  assert.ok(actions.includes(String.raw`/^([01]\d|2[0-3]):[0-5]\d$/.test(checkInTime)`));
  assert.ok(actions.includes(String.raw`/^([01]\d|2[0-3]):[0-5]\d$/.test(newTime)`));
});
