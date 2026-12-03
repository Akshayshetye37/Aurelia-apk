import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const readIndex = () => readFile(new URL('../index.html', import.meta.url), 'utf8');

test('mobile guest checkout shows the folio balance and routes UPI collection into the Aurelia session desk', async () => {
  const html = await readIndex();
  assert.match(html, /Guest Check-Out/);
  assert.match(html, /Invoice total/);
  assert.match(html, /Paid so far/);
  assert.match(html, /Balance due/);
  assert.match(html, /name="co-method"/);
  assert.match(html, /name="co-method" value="upi"/);
  assert.match(html, /name="co-method" value="cash"/);
  assert.match(html, /name="co-method" value="bank"/);
  assert.match(html, /Create Aurelia UPI Request/);
  assert.match(html, /openAureliaUpiForFolio/);
});

test('every open room folio offers UPI and cash collection in the single Folios payment workspace', async () => {
  const app = await readFile(new URL('../src/aurelia-upi/app.mjs', import.meta.url), 'utf8');
  const html = await readIndex();
  assert.match(html, /id="aurelia-upi-root"/);
  assert.match(app, /data-upi-action="collect-folio"/);
  assert.match(app, /data-upi-action="cash-folio"/);
  assert.match(app, /Open balances ready to collect/);
});

test('every open dining ticket offers UPI and cash collection in the single Folios payment workspace', async () => {
  const app = await readFile(new URL('../src/aurelia-upi/app.mjs', import.meta.url), 'utf8');
  const html = await readIndex();
  assert.match(html, /id="aurelia-upi-root"/);
  assert.match(app, /data-upi-action="collect-dining"/);
  assert.match(app, /data-upi-action="cash-dining"/);
});

test('cash and bank payments require explicit receipt confirmation and are bounded by the open balance', async () => {
  const html = await readIndex();
  assert.match(html, /Confirm that the cash or bank payment was actually received/);
  assert.match(html, /amount > due \+ 0\.009/);
  assert.match(html, /I confirm the payment was actually received/);
  assert.match(html, /Bank UTR \/ RRN <small>\(Required for bank transfer\)<\/small>/);
  assert.match(html, /reference\.required = method\.value === "bank"/);
  assert.match(html, /paymentReferenceExists\(reference\)/);
});

test('UPI reconciliation requires UTR and mandatory bank-credit verification', async () => {
  const app = await readFile(new URL('../src/aurelia-upi/app.mjs', import.meta.url), 'utf8');
  assert.match(app, /Enter bank UTR \/ RRN \(required\)/);
  assert.match(app, /Confirm that you checked the credit in the receiving bank account/);
  assert.match(app, /if \(!\/\^\[A-Z0-9\]/);
});

test('WhatsApp sharing is provided by Aurelia UPI for both WhatsApp Personal and Business handlers', async () => {
  const app = await readFile(new URL('../src/aurelia-upi/app.mjs', import.meta.url), 'utf8');
  assert.match(app, /https:\/\/wa\.me\//);
  assert.match(app, /data-upi-action="whatsapp"/);
  assert.match(app, /guestPhone/);
  assert.doesNotMatch(app, /package=com\\.whatsapp(?:\\.w4b)?/);
});

test('payment rails exclude card/POS and external gateways', async () => {
  const html = await readIndex();
  assert.match(html, /providerGatewaysEnabled: false/);
  assert.match(html, /enabledMethods: Object\.freeze\(String\(S\.settings\?\.currencyCode \|\| "INR"\)/);
  assert.doesNotMatch(html, /value="card"|data-method="CARD"|POS terminal integration/);
});


test('folio and dining UPI entry points wait for the Aurelia UPI module instead of failing on a startup race', async () => {
  const html = await readIndex();
  assert.match(html, /async function requireAureliaUpi\(\)/);
  assert.match(html, /import\("\.\/src\/aurelia-upi\/app\.mjs"\)/);
  assert.match(html, /window\.openAureliaUpiForFolio = async function/);
  assert.match(html, /window\.openAureliaUpiForDining = async function/);
  assert.match(html, /Aurelia UPI could not start/);
  assert.match(html, /if \(S\.tab === "upi"\) render\(\)/);
  assert.doesNotMatch(html, /Aurelia UPI payment desk is still loading/);
});

test('invoice printing uses a bounded A4 layout with stable column widths and thermal receipt sizing', async () => {
  const html = await readIndex();
  assert.match(html, /@page \{ size: auto; margin: 10mm; \}/);
  assert.match(html, /\.invoice-paper\.print-target/);
  assert.match(html, /max-width: 190mm !important/);
  assert.match(html, /grid-template-columns: minmax\(0, 1fr\) minmax\(32mm, auto\)/);
  assert.match(html, /\.invoice-table \{[\s\S]*?table-layout: fixed !important/);
  assert.match(html, /width: 80mm !important/);
  assert.match(html, /\.thermal-paper\.print-target\.w58/);
});
