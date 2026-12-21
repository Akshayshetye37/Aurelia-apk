import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [html, css] = await Promise.all([
  readFile(new URL("../index.html", import.meta.url), "utf8"),
  readFile(new URL("../assets/aurelia-horizon.css", import.meta.url), "utf8")
]);

test("Aurelia Horizon is the active final presentation layer without replacing PMS workflows", () => {
  assert.match(html, /href="\.\/assets\/aurelia-horizon\.css"/);
  assert.doesNotMatch(html, /aurelia-prism-atelier\.css/);
  for (const selector of ['id="main-view"', 'id="mobile-dock"', 'id="modal-root"']) assert.ok(html.includes(selector));
  for (const destination of ['["home", "Today", "home"]', '["rooms", "Rooms", "rooms"]', '["stays", "Bookings", "stays"]', '["upi", "Folio", "upi"]', '["more", "More", "more"]']) {
    assert.ok(html.includes(destination), "missing operational destination " + destination);
  }
});

test("Horizon defines a complete light/dark token system with readable contrast-oriented surfaces", () => {
  assert.match(css, /--h-canvas:\s*#0b1220/i);
  assert.match(css, /--h-surface:\s*#121c2d/i);
  assert.match(css, /--h-accent:\s*#9aa9ff/i);
  assert.match(css, /--h-teal:\s*#48d6c5/i);
  assert.match(css, /body\[data-theme="light"\]/);
  assert.match(css, /--h-canvas:\s*#f4f6fa/i);
  assert.match(css, /--h-ink:\s*#182235/i);
});

test("Horizon uses responsive desktop navigation and mobile navigation without duplicate routers", () => {
  assert.match(css, /@media\s*\(min-width:\s*900px\)/);
  assert.match(css, /\.shell\s*\{[^}]*padding-left:\s*92px/s);
  assert.match(css, /\.mobile-dock\s*\{[^}]*grid-template-columns:\s*minmax\(0,1fr\)/s);
  assert.match(css, /@media\s*\(max-width:\s*899px\)/);
  assert.match(css, /grid-template-columns:\s*repeat\(5,minmax\(0,1fr\)\)/);
});

test("Horizon reduces paint/compositing overhead and respects accessibility preferences", () => {
  assert.match(css, /backdrop-filter:\s*none/);
  assert.match(css, /contain:\s*layout style/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.match(css, /forced-colors:\s*active/);
  assert.match(css, /:focus-visible/);
  assert.match(css, /env\(safe-area-inset-bottom/);
});

test("charts disable nonessential animation and cap high-density canvas rendering", () => {
  const chartStart = html.indexOf("function mountCharts()");
  const chartEnd = html.indexOf("function onboardingField", chartStart);
  const charts = html.slice(chartStart, chartEnd);
  assert.equal((charts.match(/animation: false/g) || []).length, 2);
  assert.equal((charts.match(/devicePixelRatio: Math\.min\(2, window\.devicePixelRatio \|\| 1\)/g) || []).length, 2);
  assert.equal((charts.match(/resizeDelay: 120/g) || []).length, 2);
});


test("phone-only responsive rules are scoped and Horizon owns the control scale", () => {
  const responsive = html.slice(html.indexOf("/* Responsive Breakpoints */"), html.indexOf("@media print", html.indexOf("/* Responsive Breakpoints */")));
  assert.match(responsive, /@media\s*\(max-width:\s*899px\)/);
  assert.match(css, /\.fld input[^}]*min-height:\s*48px/s);
  assert.match(css, /\.btn\s*\{[^}]*min-height:\s*48px/s);
  assert.match(css, /\.icon-btn\s*\{[^}]*min-height:\s*48px/s);
  assert.match(css, /\.dock-btn svg\s*\{[^}]*width:\s*24px/s);
  assert.match(css, /\.dock-btn\s*\{[^}]*font-size:\s*11px/s);
});

test("Today keeps the property tagline visible on narrow phones and availability labels readable", () => {
  assert.match(css, /\.today-board-head \.hero-tagline\s*\{[^}]*display:block/s);
  assert.match(css, /\.availability-panel \.avail-field label\s*\{[^}]*font-size:13px/s);
});

test("Dining keeps the More dock destination active", () => {
  assert.match(html, /const settingsChildren = \["dining", "guests", "hk", "inv", "exp", "rep", "aud", "set"\]/);
});

test("Horizon has five stable destinations and a separate More workspace", () => {
  for (const destination of ['["home", "Today", "home"]','["rooms", "Rooms", "rooms"]','["stays", "Bookings", "stays"]','["upi", "Folio", "upi"]','["more", "More", "more"]']) {
    assert.ok(html.includes(destination), "missing destination " + destination);
  }
  assert.match(html, /data-nav="hk"/);
  assert.match(html, /data-nav="inv"/);
  assert.match(html, /data-nav="exp"/);
  assert.match(html, /data-nav="rep"/);
  assert.match(html, /data-nav="aud"/);
});

test("property logo fallback is a Horizon mark and saved restaurant names are preserved", () => {
  const logo = html.slice(html.indexOf("function propertyLogoMarkup"), html.indexOf("function restaurantLogoMarkup"));
  assert.match(logo, /if\s*\(!value\)\s*return\s*""/);
  assert.doesNotMatch(logo, /aurelia-icon\.svg/);
  assert.doesNotMatch(html, /Aurelia Dinning/);
  assert.match(html, /name:\s*"Aurelia Dining"/);
  assert.doesNotMatch(html, /The Courtyard Dining Room.*Aurelia Dining/);
  assert.doesNotMatch(html, /style="width:72px;height:72px/);
  assert.doesNotMatch(html, /style="width:88px;height:88px/);
});

test("housekeeping keeps legacy clean storage while using one staff label", () => {
  const housekeeping = html.slice(html.indexOf("hk() {"), html.indexOf("inv() {", html.indexOf("hk() {")));
  assert.match(housekeeping, /clean:\s*"Needs release"/);
  assert.doesNotMatch(housekeeping, /need cleaning|Cleaning|awaiting release/i);
  assert.match(html, /value="clean"/);
});

test("staff-facing storage and generic errors do not expose raw internals", () => {
  const locked = html.slice(html.indexOf("function renderStorageBlocked"), html.indexOf("async function retryNativeSecureStartup"));
  assert.match(locked, /Aurelia could not unlock saved records\. Use your screen lock to try again\. Do not clear app data\./);
  assert.doesNotMatch(locked, /persistenceMessage\s*\|\|/);
  assert.match(html, /This change was not saved\. Your last saved records are unchanged\./);
  assert.match(html, /Something went wrong\. Try again\./);
  assert.match(html, /Allow Nearby devices to print, or use Android Print instead\./);
});

test("sample reset is hidden for live properties and requires typed confirmation with rollback", () => {
  assert.match(html, /propertyProfileComplete/);
  assert.match(html, /confirm-reset-demo/);
  assert.match(html, /persistOrRollback\(previousState/);
  assert.match(html, /Type <strong>\$\{esc\(propertyName\)\}<\/strong> to confirm/);
  assert.match(html, /propertyProfileComplete !== true && S\.onboarding\?\.completed !== true/);
});

test("render and theme changes do not persist an unchanged PMS workspace", () => {
  const renderer = html.slice(html.indexOf("function render()"), html.indexOf("function collectPmsIntegrityFindings"));
  assert.match(renderer, /if \(stateMutationRevision > lastSavedStateMutationRevision \|\| nativeDomainSyncPending\) saveState\(\)/);
  assert.doesNotMatch(renderer, /\n\s*saveState\(\);/);
  const theme = html.slice(html.indexOf('document.getElementById("btn-theme-toggle").addEventListener'), html.indexOf('document.addEventListener("keydown"', html.indexOf('document.getElementById("btn-theme-toggle").addEventListener')));
  assert.doesNotMatch(theme, /saveState\(\)|persistMutation/);
});

test("the Horizon stylesheet is the only primary design theme", () => {
  assert.match(html, /aurelia-horizon\.css/);
  assert.doesNotMatch(html, /aurelia-prism-atelier\.css/);
  assert.match(css, /contain:\s*layout style/);
  assert.doesNotMatch(css, /contain:\s*layout paint/);
});

test("large operational lists render in bounded batches with explicit continuation", () => {
  for (const key of ["guests", "bookings", "inventory", "audit"]) {
    assert.match(html, new RegExp(key === "guests" ? "guestWindow\\.rows" : key === "bookings" ? "bookingWindow\\.rows" : key === "inventory" ? "inventoryWindow\\.rows" : "auditWindow\\.rows"));
  }
  assert.match(html, /function windowedRows\(key, items, pageSize = 40\)/);
  assert.match(html, /listWindowOffsets\[key\].*\+ 40/);
  assert.match(html, /data-action="list-more"/);
});

test("overview charts preserve their canvas and update data without recreating Chart instances", () => {
  assert.match(html, /preservedRevenueCanvas/);
  assert.match(html, /preservedDonutCanvas/);
  assert.match(html, /revenueChartInst\.update\("none"\)/);
  assert.match(html, /donutChartInst\.update\("none"\)/);
  assert.doesNotMatch(html, /revenueChartInst\.destroy\(\); revenueChartInst = null;\s*if \(donutChartInst\)/);
});

test("front desk Today board prioritizes arrivals, in-house and departures", () => {
  const home = html.slice(html.indexOf("home() {"), html.indexOf("rooms() {", html.indexOf("home() {")));
  assert.match(home, /<h1>Today<\/h1>/);
  assert.match(home, /kpi-label">Arrivals/);
  assert.match(home, /kpi-label">In-house/);
  assert.match(home, /kpi-label">Departures/);
  assert.match(home, /id="today-new-reservation"/);
  assert.match(home, /Check availability/);
  assert.doesNotMatch(home, /Check Suites/);
});

test("settings groups advanced configuration and keeps UPI masked until focus", () => {
  assert.match(html, /settings-group-title">Property/);
  assert.match(html, /settings-group-title">Payments/);
  assert.match(html, /settings-group-title">Devices/);
  assert.match(html, /settings-group-title">Backup/);
  assert.match(html, /Advanced · Booking API/);
  assert.match(html, /Advanced · Performance diagnostics/);
  assert.match(html, /id="set-upi" type="password"/);
  assert.match(html, /e\.target\.id === "set-upi"/);
});

test("Google cancellation has one plain staff message in both access and Settings flows", () => {
  assert.match(html, /Google sign-in was cancelled\. No account was connected\./);
  assert.match(html, /error\?\.code === "GOOGLE_CREDENTIAL_CANCELLED"/);
  assert.match(html, /const staffMessage = cancellation \? "Google sign-in was cancelled\. No account was connected\."/);
  assert.doesNotMatch(html, /Google sign-in was cancelled\. No account or PMS data was changed\. No PMS data was changed\./);
});
