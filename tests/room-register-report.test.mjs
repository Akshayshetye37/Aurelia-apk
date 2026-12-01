import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRoomRegisterReport } from '../src/reports/room-register.mjs';

const source = {
  fromDay: 100,
  toDay: 102,
  rooms: [
    { n: '101', t: 'Garden Suite', s: 'clean', r: 5000 },
    { n: '102', t: 'Courtyard Room', s: 'ready', r: 4200 }
  ],
  guests: [
    { n: 'Aarav Deshmukh', ph: '+919876543210', em: 'guest@example.test', idn: 'SECRET-ID-123', occ: [] }
  ],
  bookings: [
    {
      id: 7, room: '101', g: 'Aarav Deshmukh', in: 99, out: 102, st: 'done',
      roomRate: 1000, ch: [{ l: 'Laundry', a: 200 }], dc: 100,
      pays: [
        { m: 'Cash', r: 'CASH-1', at: '2026-11-30T10:00:00Z', a: 500 },
        { m: 'Bank', r: 'UTR12345678', at: '2026-11-30T11:00:00Z', a: 50, reversedAt: '2026-11-30T12:00:00Z' }
      ],
      actualCheckInAt: '2026-11-27T09:00:00Z',
      actualCheckOutAt: '2026-11-30T08:00:00Z',
      iv: 'INV-2026-0007',
      oc: [{ n: 'Mira Deshmukh', rel: 'Spouse', idn: 'DO-NOT-EXPORT' }]
    },
    { id: 8, room: '101', g: 'Legacy Guest', in: 102, out: 104, st: 'in', roomRate: null, legacyRateReviewRequired: true, ch: [], pays: [{ m: 'UPI', r: 'UTR99887766', a: 2000 }] },
    { id: 9, room: '102', g: 'Next Guest', in: 103, out: 105, st: 'res', roomRate: 4200, ch: [], pays: [] }
  ]
};

test('room register includes stays overlapping the selected inclusive dates with checkout-exclusive semantics', () => {
  const report = buildRoomRegisterReport(source);
  assert.equal(report.stayCount, 2);
  assert.deepEqual(report.rooms.map(room => room.roomNumber), ['101', '102']);
  assert.equal(report.rooms[0].stays.length, 2);
  assert.equal(report.rooms[1].stays.length, 0);
});

test('room filter limits the export to one room without changing its booking details', () => {
  const report = buildRoomRegisterReport({ ...source, roomId: '101' });
  assert.equal(report.roomCount, 1);
  assert.equal(report.rooms[0].roomNumber, '101');
  assert.equal(report.stayCount, 2);
});

test('folio totals use the immutable booked rate, charges, discounts and unreversed payments only', () => {
  const report = buildRoomRegisterReport(source);
  const stay = report.rooms[0].stays[0];
  assert.equal(stay.nights, 3);
  assert.equal(stay.nightlyRate, 1000);
  assert.equal(stay.roomSubtotal, 3000);
  assert.equal(stay.chargesTotal, 200);
  assert.equal(stay.discount, 100);
  assert.equal(stay.total, 3100);
  assert.equal(stay.paid, 500);
  assert.equal(stay.balance, 2600);
  assert.equal(report.verifiedRoomRevenue, 13100);
  assert.equal(report.verifiedBalanceDue, 10600);
  assert.equal(report.recordedPaymentsReceived, 2500);
  assert.equal(report.verifiedBalanceDue, 10600);
});

test('legacy historical rates recover from the configured room tariff when the booking snapshot is missing', () => {
  const report = buildRoomRegisterReport(source);
  const legacy = report.rooms[0].stays[1];
  assert.equal(legacy.rateVerified, true);
  assert.equal(legacy.rateSource, 'ROOM_RATE_CONFIGURATION_FALLBACK');
  assert.equal(legacy.nightlyRate, 5000);
  assert.equal(legacy.roomSubtotal, 10000);
  assert.equal(legacy.total, 10000);
  assert.equal(legacy.paid, 2000);
  assert.equal(legacy.balance, 8000);
  assert.equal(legacy.rateVerifiedBy, 'ROOM_RATE_CONFIGURATION');
  assert.equal(report.unverifiedRateCount, 0);
  assert.equal(report.verifiedRoomRevenue, 13100);
  assert.equal(report.verifiedBalanceDue, 10600);
});

test('report data excludes government ID numbers and guest photo references', () => {
  const report = buildRoomRegisterReport(source);
  const serialized = JSON.stringify(report);
  assert.doesNotMatch(serialized, /SECRET-ID-123|DO-NOT-EXPORT|idn|imgKey|photo/i);
  assert.match(serialized, /Aarav Deshmukh/);
  assert.match(serialized, /UTR12345678/);
});

test('property branding accepts only bounded raster data URLs and strips malformed logo content', () => {
  const valid = buildRoomRegisterReport({ ...source, property: {
    name: 'Aurelia Retreat', logoDataUrl: 'data:image/png;base64,AAAA', address: 'Coastal Road'
  }});
  assert.equal(valid.property.logoDataUrl, 'data:image/png;base64,AAAA');
  const invalid = buildRoomRegisterReport({ ...source, property: {
    name: 'Aurelia Retreat', logoDataUrl: '<svg onload=alert(1)>'
  }});
  assert.equal(invalid.property.logoDataUrl, '');
});

test('invalid date ranges and malformed source collections fail closed', () => {
  assert.throws(() => buildRoomRegisterReport({ ...source, fromDay: 103, toDay: 100 }), /valid inclusive report date range/);
  assert.throws(() => buildRoomRegisterReport({ ...source, rooms: null }), /source data is invalid/);
});
