import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [html, prepareWeb] = await Promise.all([
  readFile(new URL('../index.html', import.meta.url), 'utf8'),
  readFile(new URL('../scripts/prepare-web.js', import.meta.url), 'utf8')
]);

test('Settings exposes a branded room-wise operational report export with date and room filters', () => {
  assert.match(html, /data-action="room-register-export"/);
  assert.match(html, /id="rr-from" type="date"/);
  assert.match(html, /id="rr-to" type="date"/);
  assert.match(html, /id="rr-room"/);
  assert.match(html, /data-action="room-register-generate"/);
  assert.match(html, /Print \/ Save PDF/);
});

test('room-wise report prints one branded document and uses the configured property identity', () => {
  assert.match(html, /room-register-paper print-area/);
  assert.match(html, /room-register-header/);
  assert.match(html, /S\.settings\.logoDataUrl/);
  assert.match(html, /S\.settings\.name/);
  assert.match(html, /S\.settings\.addr/);
  assert.match(html, /data-action="print-now"/);
});

test('housekeeping actions move below room details on narrow screens instead of squeezing the room label', () => {
  assert.match(html, /class="list-item hk-room-item"/);
  assert.match(html, /class="row-wrap hk-room-actions"/);
  assert.match(html, /\.hk-room-item \.item-main \{ min-width: 0; width: 100%; \}/);
  assert.match(html, /\.hk-room-actions \{ width: 100%; justify-content: flex-start/);
});

test('floating New Reservation CTA is hidden on UPI, dining, guest, housekeeping, reports and settings forms', () => {
  assert.match(html, /document\.body\.dataset\.activeTab = S\.tab/);
  for (const tab of ['upi', 'dining', 'guests', 'hk', 'inv', 'exp', 'rep', 'aud', 'set']) {
    assert.match(html, new RegExp('body\\[data-active-tab="' + tab + '"\\] \\.mobile-new-booking'));
  }
});

test('Android web preparation copies and verifies the dynamically imported room report module', () => {
  assert.match(prepareWeb, /src', 'reports/);
  assert.match(prepareWeb, /reports', 'room-register\.mjs/);
});

test('operational report is distinct from encrypted full-database backup and omits guest identity documents', () => {
  assert.match(html, /Government ID numbers and guest photos are excluded/);
  assert.match(html, /folios are not prorated to the selected dates/);
  assert.match(html, /This is an operational report, not a tax invoice/);
  assert.match(html, /data-action="backup-device"/);
  assert.match(html, /data-action="backup-recover"/);
  assert.match(html, /Encrypted backups are stored automatically on this device/);
  assert.doesNotMatch(html, /downloadVerifiedBackup/);
});
