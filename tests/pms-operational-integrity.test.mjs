import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');

function extractFunction(name, signature) {
  const pattern = new RegExp('function ' + name + '\\(' + signature + '\\) \\{[\\s\\S]*?\\n  \\}');
  const match = html.match(pattern);
  assert.ok(match, name + ' implementation must exist');
  return match[0];
}

test('folio room subtotal uses the booked rate snapshot after room rates change', () => {
  const source = extractFunction('roomSubtotalForBooking', 'booking, currentRoomRate');
  const calculate = new Function(source + '\\nreturn roomSubtotalForBooking;')();
  assert.equal(calculate({ in: 1, out: 4, roomRate: 4800 }, 5500), 14400);
  assert.equal(calculate({ in: 1, out: 4 }, 5500), 16500);
});

test('new reservations capture the room rate and legacy bookings receive a stable migration snapshot', () => {
  assert.match(html, /roomRate: Math\.max\(0, Number\(getRoom\(roomNum\)\?\.r\) \|\| 0\)/);
  assert.match(html, /roomRate: Number\.isFinite\(Number\(b\.roomRate\)\)[\s\S]*?S\.rooms\.find\(room => String\(room\.n\) === String\(b\.room\)\)/);
});

test('room number edits reject collisions before mutating room or booking references', () => {
  const start = html.indexOf('if (act === "room-save")');
  const end = html.indexOf('if (act === "room-del")', start);
  const block = html.slice(start, end);
  assert.match(block, /S\.rooms\.some\(room => String\(room\.n\) === String\(n\) && String\(room\.n\) !== String\(orig \|\| ""\)\)/);
  assert.ok(block.indexOf('Room numbers must be unique') < block.indexOf('S.rooms.push'));
  assert.ok(block.includes('persistOrRollback(previousState'));
});

test('room, booking, check-in, checkout and stay-extension mutations commit before success UI', () => {
  const ranges = [
    ['if (act === "room-save")', 'if (act === "room-del")'],
    ['if (act === "submit-booking")', 'if (act === "checkin")'],
    ['if (act === "submit-checkin")', 'if (act === "folio-manual-payment")'],
    ['async function completeCheckout', 'function openCheckoutModal'],
    ['if (act === "submit-extend")', 'if (act === "cancel-booking")']
  ];
  for (const [startMarker, endMarker] of ranges) {
    const start = html.indexOf(startMarker);
    const end = html.indexOf(endMarker, start + 1);
    assert.ok(start >= 0 && end > start, startMarker + ' handler must exist');
    assert.match(html.slice(start, end), /persistOrRollback\(previousState/);
  }
});

test('manual folio and dining settlement cannot clear or post a ticket before persistence succeeds', () => {
  for (const name of ['recordManualFolioPayment', 'recordManualDiningPayment']) {
    const start = html.indexOf('async function ' + name);
    const end = html.indexOf('\\n  }', start);
    assert.ok(start >= 0 && end > start);
    assert.match(html.slice(start, end), /persistOrRollback\(previousState/);
  }
  const diningRoomStart = html.indexOf('if (act === "dining-post-room-go")');
  const diningRoomEnd = html.indexOf('if (act === "dining-upi-settle")', diningRoomStart);
  assert.match(html.slice(diningRoomStart, diningRoomEnd), /b\.st !== "in"/);
  assert.match(html.slice(diningRoomStart, diningRoomEnd), /persistOrRollback\(previousState/);
});

test('stock adjustment rejects negative stock and records compensating inventory movements', () => {
  const source = extractFunction('applyStockAdjustment', 'item, delta, note');
  const state = { stockLedger: [] };
  const adjust = new Function('S', source + '\\nreturn applyStockAdjustment;')(state);
  const item = { n: 'Water', q: 1 };
  assert.equal(adjust(item, -1, 'Sold'), true);
  assert.equal(item.q, 0);
  assert.equal(adjust(item, -1, 'Oversell'), false);
  assert.equal(item.q, 0);
  assert.equal(adjust(item, 1, 'Returned'), true);
  assert.equal(item.q, 1);
  assert.deepEqual(state.stockLedger.map(row => row.delta), [1, -1]);
});

test('stock-linked dining ticket quantity changes reverse or consume inventory and persist atomically', () => {
  const start = html.indexOf('if (act === "dining-qty")');
  const end = html.indexOf('if (act === "dining-save-meta")', start);
  const block = html.slice(start, end);
  assert.match(block, /line\.stockItem/);
  assert.match(block, /const stockDelta = delta > 0 \? -1 : 1/);
  assert.match(block, /applyStockAdjustment\(stockItem, stockDelta/);
  assert.match(block, /persistOrRollback\(previousState/);
  const sellStart = html.indexOf('if (act === "dining-sell-stock")');
  const sellEnd = html.indexOf('if (act === "dining-qty")', sellStart);
  assert.match(html.slice(sellStart, sellEnd), /stockItem: item\.n/);
  assert.match(html.slice(sellStart, sellEnd), /persistOrRollback\(previousState/);
});

test('stock ledger is validated and normalized as a persisted PMS collection', () => {
  assert.match(html, /optionalArrays = \[[^;]*"stockLedger"/);
  assert.match(html, /\["inventory"[^;]*"stockLedger"/);
});

test('dashboard occupancy counts distinct active rooms rather than booking rows', () => {
  assert.match(html, /const occupiedRoomNumbers = new Set\(inHouse\.map\(b => String\(b\.room\)\)/);
  assert.match(html, /occupiedRoomNumbers\.size \/ activeRooms\.length/);
});

test('booking API bearer credentials are session-only and excluded from PMS state and backups', () => {
  assert.match(html, /let bookingApiSessionToken = ""/);
  assert.match(html, /apiKey: baseUrl \? bookingApiSessionToken : ""/);
  assert.match(html, /delete S\.settings\.bookingApiKey/);
  assert.doesNotMatch(html, /S\.settings\.bookingApiKey\s*=/);
  assert.match(html, /Session-only; re-enter after app restart/);
});

test('installed Android builds fail closed instead of treating browser storage fallback as a successful save', () => {
  const start = html.indexOf('function saveState(');
  const end = html.indexOf('async function persistMutation', start);
  const save = html.slice(start, end);
  assert.match(save, /const nativeApp = !!window\.Capacitor\?\.isNativePlatform\?\.\(\)/);
  assert.match(save, /if \(nativeApp\)[\s\S]*?Browser storage fallback is disabled in the installed app/);
  assert.match(save, /NOT SAVED — native IndexedDB is unavailable/);
});

test('restaurant identity and guest terms are only reported saved after verified persistence', () => {
  const restaurantStart = html.indexOf('if (act === "save-rest-settings")');
  const termsStart = html.indexOf('if (act === "save-terms")');
  const autoStart = html.indexOf('if (act === "toggle-auto")', termsStart);
  assert.match(html.slice(restaurantStart, termsStart), /persistOrRollback\(previousState/);
  assert.match(html.slice(termsStart, autoStart), /persistOrRollback\(previousState/);
});
