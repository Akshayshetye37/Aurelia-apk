import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const nativeUnlock = await readFile(new URL('../android/templates/PmsUnlockManager.java', import.meta.url), 'utf8');
const backupKeys = await readFile(new URL('../android/templates/PmsBackupKeyManager.java', import.meta.url), 'utf8');
const googleIdentity = await readFile(new URL('../android/templates/AureliaGoogleIdentityPlugin.java', import.meta.url), 'utf8');
const androidPatchScript = await readFile(new URL('../scripts/patch-android.js', import.meta.url), 'utf8');
const googleServices = JSON.parse(await readFile(new URL('../google-services.json', import.meta.url), 'utf8'));

function extractFunction(name, signature) {
  const pattern = new RegExp('(?:async\\s+)?function ' + name + '\\(' + signature + '\\) \\{[\\s\\S]*?\\n  \\}');
  const match = html.match(pattern);
  assert.ok(match, name + ' implementation must exist');
  return match[0];
}

function actionBlock(startMarker, endMarker) {
  const start = html.indexOf(startMarker);
  const end = html.indexOf(endMarker, start + 1);
  assert.ok(start >= 0 && end > start, startMarker + ' block must exist');
  return html.slice(start, end);
}

test('persistOrRollback keeps successful commits and restores the previous state after failed commits', async () => {
  const source = extractFunction('persistOrRollback', 'previousState, failureMessage');
  const makeHelper = (saveState, normalizeLoadedState, setPersistenceState, toast) =>
    new Function('saveState', 'normalizeLoadedState', 'setPersistenceState', 'toast', 'console',
      'let persistenceLoadBlocked = false;' + String.fromCharCode(10) + source +
      String.fromCharCode(10) + 'return persistOrRollback;')(
        saveState, normalizeLoadedState, setPersistenceState, toast, { error() {} });
  let rollbackValue = null;
  let toastMessage = '';
  const saved = makeHelper(async () => true, () => { throw new Error('must not rollback'); }, () => {}, () => {});
  assert.equal(await saved('{"rooms":[1]}', 'failed'), true);
  const failed = makeHelper(async () => false, value => { rollbackValue = value; }, () => {}, message => { toastMessage = message; });
  assert.equal(await failed('{"rooms":[1]}', 'Room save failed'), false);
  assert.deepEqual(rollbackValue, { rooms: [1] });
  assert.equal(toastMessage, 'Room save failed');
});

test('historical folios use booked room rate snapshots instead of current room rates', () => {
  const source = extractFunction('roomSubtotalForBooking', 'booking, currentRoomRate');
  const guardStart = html.indexOf('const bookingRateIsVerified = booking =>');
  const guardEnd = html.indexOf(';', guardStart) + 1;
  const guard = guardStart >= 0 && guardEnd > guardStart ? html.slice(guardStart, guardEnd) : '';
  assert.ok(guard, 'bookingRateIsVerified guard must exist');
  const calculate = new Function(guard + String.fromCharCode(10) + source + String.fromCharCode(10) + 'return roomSubtotalForBooking;')();
  assert.equal(calculate({ in: 1, out: 4, roomRate: 4800 }, 5500), 14400);
  assert.equal(calculate({ in: 1, out: 4, roomRate: null, legacyRateReviewRequired: true }, 5500), 0);
  assert.equal(calculate({ in: 1, out: 4 }, 5500), 0);
});

test('general HTML escaping covers both quote characters for safe attribute interpolation', () => {
  const escapeLine = html.split('\n').find(line => line.includes('const esc = s =>'));
  assert.ok(escapeLine);
  assert.match(escapeLine, /replace\(\/\[&<>"'\]\/g/);
  assert.ok(escapeLine.includes('"&#39;"'));
});

test('modal subtitles and folio identifiers are escaped before entering HTML attributes or markup', () => {
  const modal = extractFunction('openModal', 'title, subtitle, bodyHtml, options = {}');
  assert.match(modal, /escModalText\(subtitle\)/);
  const folio = extractFunction('openFolioModal', 'id');
  assert.doesNotMatch(folio, /data-id="\$\{b\.id\}"/);
  assert.match(folio, /data-id="\$\{esc\(b\.id\)\}"/);
});

test('Google Mode uses native Credential Manager and Firebase Auth while Local Mode remains offline-capable', () => {
  assert.match(googleIdentity, /GetSignInWithGoogleOption/);
  assert.match(googleIdentity, /GoogleIdTokenCredential\.createFrom/);
  assert.match(googleIdentity, /GoogleAuthProvider\.getCredential/);
  assert.match(googleIdentity, /signInWithCredential/);
  assert.match(googleIdentity, /clearCredentialStateAsync/);
  assert.match(googleIdentity, /new Handler\(Looper\.getMainLooper\(\)\)/);
  assert.doesNotMatch(googleIdentity, /getMainExecutor\(\)/);
  assert.doesNotMatch(googleIdentity, /PhoneAuthProvider|EmailAuthProvider|sendPasswordResetEmail|put\(\"idToken\"|put\(\"accessToken\"/);
  assert.match(androidPatchScript, /firebase-bom:34\.19\.0/);
  assert.match(androidPatchScript, /credentials:1\.5\.0/);
  assert.match(androidPatchScript, /registerPlugin\(AureliaGoogleIdentityPlugin\.class\)/);
  assert.equal(googleServices.client[0].client_info.android_client_info.package_name, 'com.aurelia.pms');
  assert.ok(googleServices.client[0].oauth_client.some(client => client.client_type === 3));
  assert.match(html, /data-action="google-sign-in"/);
  assert.match(html, /data-action="google-sign-out"/);
  assert.match(html, /Local Mode remains available offline without an account/);
});

test('staff settings hide storage-engine internals while native persistence remains authoritative', () => {
  const settingsStart = html.indexOf('    set() {');
  const settingsEnd = html.indexOf('    more() {', settingsStart);
  const settings = html.slice(settingsStart, settingsEnd);
  assert.doesNotMatch(settings, /SQLCipher|IndexedDB|Firebase|ID token|BLUETOOTH_CONNECT/);
  assert.match(html, /nativePmsPlugin\.saveWorkspace\(\{ raw: serialized, expectedVersion \}\)/);
  assert.match(html, /nativeDomainPersistence\.syncSnapshot\(JSON\.parse\(serialized\)\)/);
  assert.doesNotMatch(html, /nativeDomainPersistence\.syncSnapshot\(S\)/);
});

test("legacy bookings with unknown historic rates are flagged instead of inheriting today's room rate", () => {
  const normalize = extractFunction('normalizeLoadedState', 'value');
  assert.match(normalize, /legacyRateReviewRequired: b\.legacyRateReviewRequired === true \|\| !hasBookedRate/);
  assert.match(normalize, /roomRate: hasBookedRate \? Number\(b\.roomRate\) : null/);
  const subtotal = extractFunction('roomSubtotalForBooking', 'booking, currentRoomRate');
  assert.match(subtotal, /bookingRateIsVerified\(booking\)/);
  assert.match(html, /booking\.legacyRateReviewRequired !== true/);
  assert.match(subtotal, /return 0/);
  assert.match(html, /BOOKING_HISTORICAL_RATE_UNVERIFIED/);
});

test('legacy rate review requires an evidence note and a verified save before folio collection is enabled', () => {
  const review = extractFunction('saveLegacyRateReview', 'bookingId');
  assert.match(review, /sourceNote\.length < 8/);
  assert.match(review, /legacyRateVerifiedAt/);
  assert.match(review, /legacyRateVerifiedBy = "LOCAL_OPERATOR"/);
  assert.match(review, /persistOrRollback\(previousState/);
  for (const [name, signature] of [['recordManualFolioPayment','bookingId'],['recordCheckoutPayment','bookingId'],['completeCheckout','bookingId'],['openInvoiceModal','id']]) {
    assert.match(extractFunction(name, signature), /bookingRateIsVerified\(b\)|linkedGroup\.every\(bookingRateIsVerified\)|linkedRooms\.every\(bookingRateIsVerified\)/);
  }
  assert.match(html, /data-action="legacy-rate-review"/);
  const extension = actionBlock('if (act === "submit-extend")', 'if (act === "cancel-booking")');
  assert.match(extension, /bookingRateIsVerified\(b\)/);
});

test('legacy booking and dining collections are normalized before folio and ticket operations', () => {
  assert.match(html, /ch: Array\.isArray\(b\.ch\) \? b\.ch : \[\]/);
  assert.match(html, /pays: Array\.isArray\(b\.pays\) \? b\.pays : \[\]/);
  assert.match(html, /extensionHistory: Array\.isArray\(b\.extensionHistory\) \? b\.extensionHistory : \[\]/);
  assert.match(html, /S\.tables = S\.tables\.map\(table => Object\.assign\([\s\S]*?o: Array\.isArray\(table\.o\) \? table\.o : \[\]/);
  const postRoom = actionBlock('if (act === "dining-post-room-go")', 'if (act === "dining-upi-settle")');
  assert.match(postRoom, /b\.ch = Array\.isArray\(b\.ch\) \? b\.ch : \[\]/);
});

test('room edits reject duplicate room numbers and room changes are committed before success', () => {
  const block = actionBlock('if (act === "room-save")', '/* Dining Actions */');
  assert.match(block, /S\.rooms\.some\(room => String\(room\.n\) === String\(n\) && String\(room\.n\) !== String\(orig \|\| ""\)\)/);
  assert.match(block, /persistOrRollback\(previousState/);
  assert.match(block, /if \(!room\) \{ toast\("The room being edited no longer exists\."/);
  assert.match(block, /Room number cannot change while booking history exists/);
  const remove = actionBlock('if (act === "room-del")', '/* Dining Actions */');
  assert.match(remove, /S\.bookings\.some\(b => String\(b\.room\) === String\(num\)\)/);
  assert.match(remove, /persistOrRollback\(previousState/);
});

test('reservation advances accept cash, UPI or bank transfer with optional UTR/RRN', () => {
  const reservation = actionBlock('if (act === "submit-booking")', 'if (act === "checkin")');
  assert.match(reservation, /if \(advanceReference && \(!\/\^\[A-Z0-9\]\{8,30\}\$\/i\.test\(advanceReference\) \|\| paymentReferenceExists\(advanceReference\)\)\)/);
  assert.match(html, /<option value="cash">Cash<\/option>/);
  assert.match(html, /<option value="bank">Bank Transfer<\/option>/);
  assert.match(html, /UTR \/ RRN <small>\(Optional\)<\/small>/);
  assert.doesNotMatch(reservation, /POS Approval/);
});

test('check-in only accepts a confirmed reservation and rejects duplicate check-in transitions', () => {
  const open = actionBlock('if (act === "checkin")', 'if (act === "submit-checkin")');
  const submit = actionBlock('if (act === "submit-checkin")', 'if (act === "folio-manual-payment")');
  assert.match(open, /b\.st !== "res"/);
  assert.match(submit, /b\.st !== "res"/);
  assert.match(submit, /persistOrRollback\(previousState/);
});

test('reservation, check-in, checkout and stay extension require a verified save', () => {
  const reservation = actionBlock('if (act === "submit-booking")', 'if (act === "checkin")');
  const checkin = actionBlock('if (act === "submit-checkin")', 'if (act === "folio-manual-payment")');
  const extension = actionBlock('if (act === "submit-extend")', 'if (act === "cancel-booking")');
  const checkout = extractFunction('completeCheckout', 'bookingId');
  assert.match(reservation, /roomRate:/);
  assert.match(reservation, /persistOrRollback\(previousState/);
  assert.match(checkin, /persistOrRollback\(previousState/);
  assert.match(extension, /persistOrRollback\(previousState/);
  assert.match(checkout, /persistOrRollback\(previousState/);
  assert.match(extension, /Number\(b\.roomRate\) \|\| Number\(room\?\.r\)/);
});

test('manual bank references are normalized and cannot be reused across folios, cancellations or dining', () => {
  const source = extractFunction('paymentReferenceExists', 'reference');
  const exists = new Function('S', source + String.fromCharCode(10) + 'return paymentReferenceExists;')({
    bookings: [{ pays: [{ r: 'UTR12345678' }] }],
    cancelled: [{ pays: [{ r: 'UTR87654321' }] }],
    sales: [{ ref: 'UTR11223344' }],
    financialLedger: [{ ref: 'UTR99887766' }],
    upiSessions: [{ status: 'VERIFIED', utr: 'UTR55667788' }]
  });
  assert.equal(exists('utr12345678'), true);
  assert.equal(exists('UTR87654321'), true);
  assert.equal(exists('utr11223344'), true);
  assert.equal(exists('UTR99887766'), true);
  assert.equal(exists('utr55667788'), true);
  assert.equal(exists('UTR00000000'), false);
  for (const name of ['recordManualFolioPayment', 'recordManualDiningPayment', 'recordCheckoutPayment']) {
    const sourceBlock = extractFunction(name, name === 'recordManualDiningPayment' ? 'tableId' : 'bookingId');
    assert.match(sourceBlock, /paymentReferenceExists\(reference\)/);
    assert.match(sourceBlock, /\[A-Z0-9\]\{8,30\}/);
  }
});

test('legacy dining ticket inventory mapping tracks only future quantity changes without retroactive stock movement', () => {
  const helper = extractFunction('diningStockDeltaForQuantityChange', 'line, delta');
  const calculate = new Function(helper + String.fromCharCode(10) + 'return diningStockDeltaForQuantityChange;')();
  assert.deepEqual(calculate({ name: 'Milk', stockItem: 'Milk', qty: 3, stockTrackedQty: 0 }, -1), { stockDelta: 0, nextTrackedQty: 0 });
  assert.deepEqual(calculate({ name: 'Milk', stockItem: 'Milk', qty: 3, stockTrackedQty: 0 }, 1), { stockDelta: -1, nextTrackedQty: 1 });
  assert.deepEqual(calculate({ name: 'Milk', stockItem: 'Milk', qty: 3 }, -1), { stockDelta: 1, nextTrackedQty: 2 });
  const mapping = actionBlock('if (act === "dining-map-stock-save")', 'if (act === "dining-qty")');
  assert.match(mapping, /stockTrackedQty = 0/);
  assert.match(mapping, /persistOrRollback\(previousState/);
  assert.match(html, /data-action="dining-map-stock"/);
  assert.match(html, /Existing ticket quantity will not change inventory/);
});

test('manual bank-transfer folio and dining payments allow optional UTR or RRN', () => {
  for (const [name, signature] of [['recordManualFolioPayment','bookingId'],['recordManualDiningPayment','tableId'],['recordCheckoutPayment','bookingId']]) {
    const source = extractFunction(name, signature);
    assert.match(source, /if \(reference && \(!\/\^\[A-Z0-9\]\{8,30\}\$\/i\.test\(reference\) \|\| paymentReferenceExists\(reference\)\)\)/);
  }
  assert.match(html, /UTR \/ RRN <small>\(Optional\)<\/small>/);
  assert.match(html, /reference\.required = false/);
});

test('legacy Aurelia UPI settlement allows optional UTR, rejects stale balances and prevents duplicate session posting', () => {
  const commit = extractFunction('commitUpiVerification', 'sessId, utr');
  assert.match(commit, /if \(reference && !\/\^\[A-Z0-9\]\{8,30\}\$\/\.test\(reference\)\)/);
  assert.match(commit, /if \(reference && paymentReferenceExists\(reference\)\)/);
  assert.match(commit, /upiVerificationInFlight\.has\(sessionId\)/);
  assert.match(commit, /upiVerificationInFlight\.add\(sessionId\)/);
  assert.match(commit, /bookingDue\(b\)/);
  assert.match(commit, /Math\.abs\(currentAmount - amount\)/);
  assert.match(commit, /RS-UPI-/);
  assert.match(commit, /aureliaUpiSessionId: s\.id/);
  const modal = extractFunction('openUpiVerifyModal', 'sessId, prefillUtr');
  assert.match(modal, /UTR \/ RRN <small>\(Optional\)<\/small>/);
  assert.match(modal, /UTR\/RRN is optional/);
  assert.match(modal, /verify the exact credit in the receiving bank account/);
  const handler = actionBlock('if (act === "upi-commit-verify")', 'if (act === "upi-cancel-session")');
  assert.match(handler, /if \(utr && !\/\^\[A-Z0-9\]\{8,30\}\$\/i\.test\(utr\)\)/);
});
test('manual folio, dining and checkout payments serialize duplicate submissions per business record', () => {
  for (const [name, signature, key] of [
    ['recordManualFolioPayment', 'bookingId', 'folio-payment:'],
    ['recordManualDiningPayment', 'tableId', 'dining-payment:'],
    ['recordCheckoutPayment', 'bookingId', 'checkout-payment:']
  ]) {
    const source = extractFunction(name, signature);
    assert.match(source, /businessMutationLocks\.has\(lockKey\)/);
    assert.match(source, /businessMutationLocks\.add\(lockKey\)/);
    assert.match(source, /businessMutationLocks\.delete\(lockKey\)/);
    assert.ok(source.includes(key), name + ' must use a record-scoped lock');
    assert.match(source, /finally/);
  }
});

test('cash and bank folio and dining payments roll back when SQLCipher save fails', () => {
  for (const name of ['recordManualFolioPayment', 'recordManualDiningPayment', 'recordCheckoutPayment']) {
    const source = extractFunction(name, name === 'recordManualFolioPayment' ? 'bookingId' : name === 'recordManualDiningPayment' ? 'tableId' : 'bookingId');
    assert.match(source, /async function/);
    assert.match(source, /persistOrRollback\(previousState/);
  }
});

test('folio charges and discounts persist atomically and discounts cannot exceed gross charges', () => {
  const charges = actionBlock('if (act === "folio-add-charge")', 'if (act === "extend-stay")');
  assert.match(charges, /persistOrRollback\(previousState/);
  assert.match(charges, /Discount cannot exceed the room and charge subtotal/);
});

test('stock movements are reversible, append-only and cannot create negative inventory', () => {
  const source = extractFunction('applyStockAdjustment', 'item, delta, note');
  const state = { stockLedger: [] };
  const adjust = new Function('S', source + String.fromCharCode(10) + 'return applyStockAdjustment;')(state);
  const item = { n: 'Water', q: 1 };
  assert.equal(adjust(item, -1, 'Sold'), true);
  assert.equal(item.q, 0);
  assert.equal(adjust(item, -1, 'Oversell'), false);
  assert.equal(item.q, 0);
  assert.equal(adjust(item, 1, 'Returned'), true);
  assert.equal(item.q, 1);
  assert.deepEqual(state.stockLedger.map(row => row.delta), [1, -1]);
  assert.match(html, /"stockLedger"/);
});

test('room renames preserve dining links and dining room-link changes are saved', () => {
  const roomSave = actionBlock('if (act === "room-save")', '/* Dining Actions */');
  assert.match(roomSave, /S\.tables\.forEach\(table => \{ if \(String\(table\.room\) === String\(orig\)\) table\.room = n; \}\)/);
  assert.match(actionBlock('if (act === "room-del")', '/* Dining Actions */'), /S\.tables\.some\(table => String\(table\.room \|\| ""\) === String\(num\)\)/);
  const changeHandler = html.slice(html.indexOf('document.addEventListener("change", async e =>'), html.indexOf('/* Static Header'));
  assert.match(changeHandler, /dining-room-link/);
  assert.match(changeHandler, /persistOrRollback\(previousState/);
  assert.match(changeHandler, /DINING_ROOM_LINK_ORPHAN|Selected room no longer exists/);
});

test('dining sale identifiers are monotonic and stock ticket quantity arithmetic is numeric', () => {
  assert.match(html, /id: "RS-" \+ Date\.now\(\) \+ "-" \+ \(\+\+S\.nextId\)/);
  assert.match(html, /id: "RP-" \+ Date\.now\(\) \+ "-" \+ \(\+\+S\.nextId\)/);
  assert.match(actionBlock('if (act === "dining-qty")', 'if (act === "dining-save-meta")'), /line\.qty = Number\(\(\(Number\(line\.qty\) \|\| 0\) \+ delta\)\.toFixed\(3\)\)/);
});

test('stock-linked dining quantity reductions restore inventory and increases consume it', () => {
  const stockSale = actionBlock('if (act === "dining-sell-stock")', 'if (act === "dining-qty")');
  const quantity = actionBlock('if (act === "dining-qty")', 'if (act === "dining-save-meta")');
  assert.match(stockSale, /stockItem: item\.n/);
  assert.match(stockSale, /stockTrackedQty: 1/);
  assert.match(stockSale, /persistOrRollback\(previousState/);
  assert.match(quantity, /diningStockDeltaForQuantityChange\(line, delta\)/);
  assert.match(quantity, /stockChange\.stockDelta/);
  assert.match(quantity, /applyStockAdjustment\(stockItem, stockChange\.stockDelta/);
  assert.match(quantity, /persistOrRollback\(previousState/);
});

test('dining orders, metadata, table management and menu changes are verified before success', () => {
  for (const [start, end] of [
    ['if (act === "dining-add-item")', 'if (act === "dining-save-meta")'],
    ['if (act === "dining-save-meta")', 'if (act === "dining-to-room")'],
    ['if (act === "dining-save-table")', 'if (act === "dining-add-cat")'],
    ['if (act === "dining-save-cat")', '/* Aurelia UPI Actions */']
  ]) assert.match(actionBlock(start, end), /persistOrRollback\(previousState/);
  assert.match(actionBlock('if (act === "dining-save-table")', 'if (act === "dining-add-cat")'), /sales\.some\(sale => String\(sale\.t\) === String\(number\)\)/);
  const postRoom = actionBlock('if (act === "dining-post-room-go")', 'if (act === "dining-upi-settle")');
  assert.match(postRoom, /b\.st !== "in"/);
  assert.match(postRoom, /persistOrRollback\(previousState/);
});

test('guest profiles, housekeeping, inventory and expenses persist before success', () => {
  const guest = actionBlock('if (act === "guest-save")', '/* Housekeeping */');
  const housekeeping = actionBlock('if (act === "hk-status")', '/* Inventory */');
  const inventoryAdd = actionBlock('if (act === "inv-save")', 'if (act === "inv-adjust")');
  const inventoryAdjust = actionBlock('if (act === "inv-adjust-go")', 'if (act === "inv-del")');
  const inventoryDelete = actionBlock('if (act === "inv-del")', '/* Expenses */');
  const expenseSave = actionBlock('if (act === "exp-save")', 'if (act === "exp-void")');
  const expenseVoid = actionBlock('if (act === "exp-void")', '/* Exports */');
  for (const block of [guest, housekeeping, inventoryAdd, inventoryAdjust, inventoryDelete, expenseSave, expenseVoid]) {
    assert.match(block, /persistOrRollback\(previousState/);
  }
  assert.match(housekeeping, /activeBookings\.length/);
  assert.match(inventoryAdd, /toLowerCase\(\)/);
  assert.match(inventoryAdjust, /applyStockAdjustment\(item, dir \* quantity/);
  assert.match(inventoryDelete, /hasMovementHistory/);
  assert.match(inventoryDelete, /referencedByTicket \|\| referencedBySale/);
});

test('dashboard occupancy counts unique occupied rooms, not booking rows', () => {
  assert.match(html, /const occupiedRoomNumbers = new Set\(inHouse\.map\(booking => String\(booking\.room\)\)/);
  assert.match(html, /occupiedRoomNumbers\.size \/ activeRooms\.length/);
});

test('integrity health check detects duplicate rooms, overlapping bookings and invalid financial or dining data', () => {
  const source = extractFunction('collectPmsIntegrityFindings', 'state');
  const inspect = new Function(source + String.fromCharCode(10) + 'return collectPmsIntegrityFindings;')();
  const findings = inspect({
    rooms: [{ n: '101', r: 1000, s: 'ready' }, { n: '101', r: 1000 }, { n: '103', r: 1000, s: 'occ' }, { n: '104', r: 1000, s: 'out' }],
    bookings: [
      { id: 1, room: '101', in: 0, out: 2, st: 'res', roomRate: 1000, dc: 0, ch: [], pays: [] },
      { id: 2, room: '101', in: 1, out: 3, st: 'in', roomRate: 1000, dc: 0, ch: [], pays: [] },
      { id: 3, room: '999', in: 4, out: 5, st: 'res', roomRate: 1000, dc: 0, ch: [], pays: [] },
      { id: 4, room: '104', in: 1, out: 3, st: 'in', roomRate: 1000, dc: 0, ch: [], pays: [] }
    ],
    inventory: [{ n: 'Water', q: -1 }],
    sales: [{ id: 'S1' }, { id: 'S1' }],
    tables: [{ n: 1, room: '999', o: [{ name: 'Water', qty: 0, unit: 20, stockItem: 'Missing' }] }, { n: 1, o: [] }],
    settings: { bookingApiKey: 'legacy-secret' }
  });
  const codes = new Set(findings.map(row => row.code));
  for (const code of ['ROOM_ID_DUPLICATE', 'ROOM_BOOKING_OVERLAP', 'ROOM_STATUS_MISMATCH', 'ROOM_OCCUPANCY_STALE', 'OUT_OF_SERVICE_BOOKED', 'BOOKING_ROOM_ORPHAN', 'INVENTORY_QUANTITY_INVALID', 'DINING_TABLE_ID_INVALID', 'DINING_TICKET_LINE_INVALID', 'DINING_STOCK_REFERENCE_MISSING', 'DINING_ROOM_LINK_ORPHAN', 'DINING_SALE_ID_DUPLICATE', 'BOOKING_API_SECRET_PERSISTED']) {
    assert.ok(codes.has(code), 'missing integrity finding ' + code);
  }
});

test('restaurant identity, guest terms, automation toggles and demo reset use verified persistence', () => {
  const settings = actionBlock('if (act === "save-rest-settings")', 'if (act === "toggle-auto")');
  const toggles = actionBlock('if (act === "toggle-auto")', 'if (act === "backup-device")');
  const reset = actionBlock('if (act === "confirm-reset-demo")', '});');
  assert.match(settings, /persistOrRollback\(previousState/);
  assert.match(toggles, /persistOrRollback\(previousState/);
  assert.match(reset, /persistOrRollback\(previousState/);
  assert.match(html, /btn-theme-toggle[\s\S]*?persistOrRollback\(previousState/);
});

test('new SQLCipher keys require Android device authentication and backup keys remain device-bound', () => {
  assert.match(nativeUnlock, /setUserAuthenticationRequired\(true\)/);
  assert.match(nativeUnlock, /AUTH_BIOMETRIC_STRONG \| KeyProperties\.AUTH_DEVICE_CREDENTIAL/);
  assert.match(nativeUnlock, /Build\.VERSION\.SDK_INT < Build\.VERSION_CODES\.R/);
  assert.match(nativeUnlock, /prepareLegacyBiometricUnlockCipher/);
  assert.match(backupKeys, /intentionally device-bound/);
  assert.match(backupKeys, /cross-device key recovery is not available/);
  assert.doesNotMatch(backupKeys, /recovery phrase|recovery passphrase/i);
});

test('native PMS writes use the authenticated SQLCipher workspace and do not fall back to browser storage', () => {
  const start = html.indexOf('function saveState(');
  const end = html.indexOf('async function persistMutation', start);
  const save = html.slice(start, end);
  assert.match(save, /nativePmsPlugin\.saveWorkspace\(\{ raw: serialized, expectedVersion \}\)/);
  assert.match(save, /nativePmsPlugin\.getWorkspaceState\(\)/);
  assert.match(save, /verifyNativeWorkspaceCommit\(\{ raw: serialized, result, workspace, expectedVersion \}\)/);
  assert.match(save, /Browser storage fallback is disabled to prevent split-brain PMS data/);
  assert.match(save, /nativeStorageRequired && !nativeStorageActive/);
});

test('legacy booking API bearer tokens are removed from persisted settings and never sent as browser Authorization headers', () => {
  assert.match(html, /delete S\.settings\.bookingApiKey/);
  assert.doesNotMatch(html, /S\.settings\.bookingApiKey\s*=/);
  assert.doesNotMatch(html, /headers\.Authorization\s*=/);
});


test('multi-room reservations render as one guest group with combined totals and room-level actions', () => {
  const staysStart = html.indexOf('    stays() {');
  const staysEnd = html.indexOf('    dining() {', staysStart);
  const stays = html.slice(staysStart, staysEnd);
  assert.ok(stays.includes('const matchingKeys = new Set'));
  assert.ok(stays.includes('const groups = Array.from(grouped.values())'));
  assert.ok(stays.includes('groupTotal = members.reduce'));
  assert.ok(stays.includes('data-action="invoice"'));
  assert.ok(stays.includes('data-action="folio"'));
  assert.ok(stays.includes('data-action="checkin"'));
  const folio = extractFunction('openFolioModal', 'id');
  assert.ok(folio.includes('linkedRooms.map(roomBooking'));
  assert.ok(folio.includes('data-action="payment-receipt"'));
  assert.ok(html.includes('function openGroupInvoiceModal(booking, linkedRooms)'));
  assert.ok(html.includes('INV-GRP-'));
});

test('native UPI folio and restaurant payment posting allow a blank optional UTR/RRN', () => {
  const folioStart = html.indexOf('applyFolioPayment: async (session, utr) =>');
  const restaurantStart = html.indexOf('applyRestaurantPayment: async (session, utr) =>');
  const restaurantEnd = html.indexOf('    }\n  };', restaurantStart);
  const folio = html.slice(folioStart, restaurantStart);
  const restaurant = html.slice(restaurantStart, restaurantEnd);
  assert.ok(folio.includes('if (reference && !/^[A-Z0-9]{8,30}$/.test(reference))'));
  assert.ok(folio.includes('if (reference && paymentReferenceExists(reference))'));
  assert.ok(restaurant.includes('if (reference && !/^[A-Z0-9]{8,30}$/.test(reference))'));
  assert.ok(restaurant.includes('if (reference && paymentReferenceExists(reference))'));
});

test('render persistence deduplicates navigation-only changes and still tracks business mutations', () => {
  const signatureSource = extractFunction('persistentStateSignature', 'state');
  const signature = new Function(signatureSource + String.fromCharCode(10) + 'return persistentStateSignature;')();
  const base = {
    tab: 'home', stayFilter: 'all', roomFilter: 'all', finTab: 'pl', calOffset: 0,
    activeTable: 1, activeCat: 'Mains', editMenu: false,
    bookings: [{ id: 1, room: '101' }], sales: [], settings: { name: 'Property' }
  };
  const navigated = { ...base, tab: 'dining', activeTable: 4, activeCat: 'Drinks', editMenu: true };
  assert.equal(signature(base), signature(navigated), 'navigation and table selection must not trigger a database rewrite');
  assert.notEqual(signature(base), signature({ ...navigated, sales: [{ id: 'sale-1', a: 100 }] }), 'business mutations must still be persisted');
  const saveState = extractFunction('saveState', 'forceAfterValidatedRestore = false');
  assert.match(saveState, /businessSerialized === lastSavedBusinessSerialized/);
  assert.match(saveState, /businessSerialized === lastQueuedBusinessSerialized/);
  assert.match(saveState, /nativeDomainSyncPending/);
});

test('record identifiers are escaped before interpolation into action attributes', () => {
  for (const pattern of [
    /data-id="\$\{b\.id\}"/,
    /data-id="\$\{e\.id\}"/,
    /data-table="\$\{table\.n\}"/,
    /data-table="\$\{t\.n\}"/
  ]) assert.doesNotMatch(html, pattern);
  assert.match(html, /data-id="\$\{esc\(b\.id\)\}"/);
  assert.match(html, /data-id="\$\{esc\(e\.id\)\}"/);
  assert.match(html, /data-table="\$\{esc\(table\.n\)\}"/);
  assert.match(html, /data-table="\$\{esc\(t\.n\)\}"/);
  assert.match(html, /Edit Table \$\{esc\(table\.n\)\}/);
  assert.match(html, /<strong>T\$\{esc\(t\.n\)\}<\/strong>/);
});


test("backup and health-check staff messages do not expose storage engine names", () => {
  assert.match(html, /Encrypted backups are available in the installed Android app\./);
  assert.match(html, /Encrypted backup restore is available in the installed Android app\./);
  assert.match(html, /Encrypted backup saved and verified\./);
  assert.match(html, /Saved records are secure; a secondary background update is still pending\./);
  assert.doesNotMatch(html, /toast\(["'`][^"'`]*SQLCipher/);
  assert.doesNotMatch(html, /message:\s*["'`][^"'`]*SQLCipher/);
});


test("native restore failures keep engine diagnostics private and show fixed staff-safe messages", () => {
  const start = html.indexOf("window.aureliaNativeEncryptedRestoreResult = async");
  const end = html.indexOf("window.AureliaPmsContext", start);
  const restore = html.slice(start, end);
  assert.ok(restore.includes('console.error("Native encrypted restore failed", String(message'));
  assert.ok(restore.includes('toast("Encrypted restore failed. The existing PMS database was retained. Check the local storage diagnostic before retrying.")'));
  assert.ok(restore.includes('Restored PMS workspace could not be loaded safely'));
  assert.ok(restore.includes('console.error("Native restore completed but the PMS screen could not refresh safely", error)'));
  assert.ok(restore.includes('toast("The native restore completed, but Aurelia could not refresh the PMS screen safely. Close and reopen Aurelia PMS before making changes.")'));
  assert.ok(!restore.includes('toast("Encrypted restore failed: "'));
  assert.ok(!restore.includes('toast("The native restore completed, but the PMS screen could not refresh safely. Close and reopen Aurelia PMS before making changes. "'));
});
