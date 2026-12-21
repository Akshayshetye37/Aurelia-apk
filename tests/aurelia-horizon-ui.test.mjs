import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [html, css] = await Promise.all([
  readFile(new URL("../index.html", import.meta.url), "utf8"),
  readFile(new URL("../assets/aurelia-horizon.css", import.meta.url), "utf8")
]);

test("Aurelia Horizon is the active final presentation layer without replacing PMS workflows", () => {
  assert.match(html, /href="\.\/assets\/aurelia-horizon\.css"/);
  assert.ok(html.indexOf("aurelia-horizon.css") > html.indexOf("aurelia-prism-atelier.css"));
  for (const selector of ['id="main-view"', 'id="mobile-dock"', 'id="modal-root"']) assert.ok(html.includes(selector));
  for (const destination of ['"home", "Overview"', '"rooms", "Rooms"', '"stays", "Bookings"', '"upi", "Folios"', '"dining", "Dining"', '"set", "Settings"']) {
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
  assert.match(css, /grid-template-columns:\s*repeat\(6,minmax\(0,1fr\)\)/);
});

test("Horizon reduces paint/compositing overhead and respects accessibility preferences", () => {
  assert.match(css, /backdrop-filter:\s*none/);
  assert.match(css, /contain:\s*layout paint/);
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
