import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { readPmsSource } from "./helpers/read-pms-source.mjs";

const html = await readPmsSource(import.meta.url);
const actionStart = html.indexOf("/* Guests CRUD */");
const actionEnd = html.indexOf("/* Exports */", actionStart);
const actions = html.slice(actionStart, actionEnd);
const financeStart = html.indexOf("  function computeFinancials()");
const financeEnd = html.indexOf("\n  /* Charts */", financeStart);
const finance = html.slice(financeStart, financeEnd);
const migrationStart = html.indexOf("    const audit = (Array.isArray(value.aud)");
const migrationEnd = html.indexOf("\n    return {", migrationStart);
const migration = html.slice(migrationStart, migrationEnd);

test("guest profiles validate identity fields, reject duplicates and preserve booking references", () => {
  assert.match(actions, /guest name \(maximum 100 characters\)/);
  assert.match(actions, /A guest with this name already exists/);
  assert.match(actions, /Guest name cannot be changed while booking history references it/);
  assert.match(actions, /await persistMutation\(\)/);
  assert.match(actions, /S\.guests = previousGuests/);
});

test("housekeeping validates transitions and blocks occupied or reserved room conflicts", () => {
  assert.match(actions, /\["ready", "clean", "out"\]\.includes\(next\)/);
  assert.match(actions, /booking\.st === "in"/);
  assert.match(actions, /booking\.st !== "done"/);
  assert.match(actions, /S\.rooms = previousRooms/);
  assert.match(actions, /await persistMutation\(\)/);
});

test("inventory enforces bounded whole quantities, duplicate names and durable stock ledger writes", () => {
  assert.match(actions, /Number\.isSafeInteger\(q\)/);
  assert.match(actions, /This stock item already exists/);
  assert.match(actions, /S\.stockLedger = previousLedger/);
  assert.match(actions, /stock movement history and cannot be removed/);
});

test("expenses validate category and amount and persist both records and audit events with rollback", () => {
  assert.match(actions, /10000000/);
  assert.match(actions, /\["Kitchen", "Utilities", "Staff", "Maintenance", "Other"\]/);
  assert.match(actions, /S\.expenses = previousExpenses/);
  assert.match(actions, /Expense voided/);
});

test("secondary settings and automation changes persist before success", () => {
  assert.match(actions, /Restaurant identity saved/);
  assert.match(actions, /Guest terms saved/);
  assert.match(actions, /Automation setting changed/);
  assert.match(actions, /if \(!\(await persistMutation\(\)\)\)/);
});

test("finance aggregation ignores malformed amounts and avoids double-counting folio-posted dining sales", () => {
  assert.match(finance, /Number\.isFinite\(parsed\)/);
  assert.match(finance, /filter\(sale => !sale\.postedToHotel\)/);
  assert.match(finance, /const collected = S\.bookings\.reduce/);
  assert.match(finance, /Math\.round\(\(totalRevenue - expenses\) \* 100\) \/ 100/);
});

test("legacy audit migration normalizes fields consumed by the Audit Log view", () => {
  assert.match(migration, /a: String\(entry\.a \|\| entry\.action/);
  assert.match(migration, /d: String\(entry\.d \|\| entry\.detail/);
});

test("settings backup has no in-app destructive sample reset action", () => {
  assert.doesNotMatch(html, /data-action="reset-demo"/);
  assert.doesNotMatch(html, /confirm-reset-demo/);
  assert.doesNotMatch(html, /CONFIRM_ACTIONS/);
});

test("native backup callbacks reject stale requests and persist metadata before reporting success", () => {
  assert.match(html, /if \(!pendingDeviceBackup \|\| String\(id\) !== String\(pendingDeviceBackup\.requestId\)\) return/);
  assert.match(html, /if \(!pendingBackupFolder \|\| String\(id\) !== String\(pendingBackupFolder\)\) return/);
  assert.match(html, /Device backup file was created, but its verification metadata was not saved/);
  assert.match(html, /backup recovery metadata could not be saved/);
});

test("display theme changes are durably persisted with rollback", () => {
  const themeStart = html.indexOf('document.getElementById("btn-theme-toggle").addEventListener');
  const themeEnd = html.indexOf('\n  });', themeStart);
  const theme = html.slice(themeStart, themeEnd);
  assert.match(theme, /await persistMutation\(\)/);
  assert.match(theme, /S\.settings\.theme = previousTheme/);
});
