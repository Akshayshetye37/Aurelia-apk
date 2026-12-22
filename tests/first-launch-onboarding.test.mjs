import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createFreshWorkspaceState,
  validatePropertyProfile,
  currencyForCountry,
  currencySymbolForCountry,
  getCountryOptions,
  hasPropertyOperationalHistory
} from '../src/onboarding/property-setup.mjs';

const sample = {
  settings: { name: 'Sample Property', phone: '9999999999', addr: 'Sample Road', cur: '₹', logoDataUrl: 'data:image/png;base64,AA==' },
  restaurant: { name: 'Sample Restaurant', phone: '1', addr: 'Sample Road' },
  rooms: [{ n: '101' }],
  guests: [{ n: 'Sample Guest' }],
  bookings: [{ id: 1 }],
  cancelled: [{ id: 2 }],
  financialLedger: [{ id: 3 }],
  tables: [{ n: 1, o: [{ name: 'Sample Dish', qty: 1 }] }],
  menu: { Mains: [{ name: 'Sample Dish', price: 10 }] },
  sales: [{ id: 'sale-1' }],
  inventory: [{ n: 'Sample Item', q: 2 }],
  stockLedger: [{ item: 'Sample Item', delta: -1 }],
  expenses: [{ id: 1, a: 10 }],
  upiSessions: [{ id: 'UPI-1', amount: 10 }],
  todayRevenue: 10,
  histRevenue: [10, 20],
  audit: [{ a: 'Sample transaction' }],
  nextId: 100,
  invoiceSeq: 20
};

test('a genuinely new property starts with no operational or financial sample records', () => {
  const state = createFreshWorkspaceState(sample);
  for (const key of ['rooms', 'guests', 'bookings', 'cancelled', 'financialLedger', 'tables', 'sales', 'inventory', 'stockLedger', 'expenses', 'upiSessions', 'audit']) {
    assert.deepEqual(state[key], [], key + ' must be empty');
  }
  assert.deepEqual(state.menu, {});
  assert.equal(state.todayRevenue, 0);
  assert.deepEqual(state.histRevenue, [0, 0, 0, 0, 0, 0, 0]);
  assert.equal(state.nextId, 1);
  assert.equal(state.invoiceSeq, 1);
  assert.equal(state.settings.name, '');
  assert.equal(state.settings.logoDataUrl, '');
  assert.equal(state.restaurant.name, 'Aurelia Dining');
  assert.equal(state.onboarding.completed, false);
  assert.equal(state.onboarding.step, 'property');
  assert.equal(sample.bookings.length, 1, 'factory must not mutate its input');
});

test('property validation requires business identity and address but not email or logo', () => {
  const valid = {
    propertyName: 'Hari Om Retreat',
    propertyType: 'Homestay',
    ownerName: 'Owner',
    phone: '+919999999999',
    email: '',
    address: 'Aravi Road',
    city: 'Shrivardhan',
    state: 'Maharashtra',
    postalCode: '402110',
    countryCode: 'IN'
  };
  assert.deepEqual(validatePropertyProfile(valid), []);
  assert.ok(validatePropertyProfile({ ...valid, email: 'not-an-email' }).includes('email'));
  for (const field of ['propertyName', 'propertyType', 'ownerName', 'phone', 'address', 'city', 'state', 'postalCode', 'countryCode']) {
    assert.ok(validatePropertyProfile({ ...valid, [field]: '' }).includes(field), field + ' is mandatory');
  }
});

test('country selection determines the standard ISO 4217 currency without a manual currency picker', () => {
  assert.equal(currencyForCountry('IN'), 'INR');
  assert.equal(currencyForCountry('US'), 'USD');
  assert.equal(currencyForCountry('GB'), 'GBP');
  assert.equal(currencyForCountry('JP'), 'JPY');
  assert.equal(currencyForCountry('AE'), 'AED');
  assert.equal(currencyForCountry('DE'), 'EUR');
  assert.equal(currencyForCountry('ZZ'), null);
  assert.ok(currencySymbolForCountry('IN').includes('₹'));
  const supportedCountries = getCountryOptions();
  assert.ok(supportedCountries.some(country => country.code === 'IN' && country.name === 'India'));
  assert.ok(supportedCountries.length >= 190, 'country selector must cover supported international currencies');
  assert.ok(!supportedCountries.some(country => ['JP', 'KW', 'CL'].includes(country.code)), 'zero- and three-decimal currencies must not be offered while folio/accounting ledgers remain two-decimal');
  assert.ok(validatePropertyProfile({ propertyName: 'Property', propertyType: 'Hotel', ownerName: 'Owner', phone: '1234567890', address: 'Road', city: 'City', state: 'State', postalCode: '12345', countryCode: 'JP' }).includes('countryCode'));
});



test('fresh dining workspace uses Aurelia Dining without renaming saved restaurant identities', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const setup = readFileSync(new URL('../src/onboarding/property-setup.mjs', import.meta.url), 'utf8');
  assert.match(setup, /diningName: "Aurelia Dining"/);
  assert.match(html, /name: "Aurelia Dining"/);
  assert.match(html, /if \(!String\(S\.restaurant\.name \|\| ""\)\.trim\(\)\) S\.restaurant\.name = "Aurelia Dining"/);
  assert.doesNotMatch(html, /The Dining Room|The Courtyard Dining Room/);
});

test('property currency cannot change after any operational or menu data exists', () => {
  const empty = {
    rooms: [], guests: [], bookings: [], cancelled: [], financialLedger: [], tables: [],
    sales: [], inventory: [], stockLedger: [], expenses: [], upiSessions: [], audit: [], menu: {}
  };
  assert.equal(hasPropertyOperationalHistory(empty), false);
  assert.equal(hasPropertyOperationalHistory({ ...empty, menu: { Mains: [] } }), true);
  assert.equal(hasPropertyOperationalHistory({ ...empty, menu: { Mains: [{ name: 'Thali', price: 120 }] } }), true);
  assert.equal(hasPropertyOperationalHistory({ ...empty, bookings: [{ id: 1 }] }), true);
  assert.equal(hasPropertyOperationalHistory({ ...empty, financialLedger: [{ id: 1 }] }), true);
  assert.equal(hasPropertyOperationalHistory(null), false);
});

test('first-run UI offers SAF immediately after Google sign-in while keeping cloud backup optional', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const prepareWeb = readFileSync(new URL('../scripts/prepare-web.js', import.meta.url), 'utf8');
  assert.match(prepareWeb, /src', 'onboarding'/);
  assert.match(prepareWeb, /onboarding', 'property-setup\.mjs'/);
  const backupService = readFileSync(new URL('../android/templates/PmsBackupService.java', import.meta.url), 'utf8');
  const nativePatch = readFileSync(new URL('../scripts/patch-android.js', import.meta.url), 'utf8');
  const upiModule = readFileSync(new URL('../src/aurelia-upi/app.mjs', import.meta.url), 'utf8');
  assert.match(html, /renderOnboarding/);
  assert.match(html, /onboarding\.completed/);
  assert.match(html, /await chooseNativeBackupFolder/);
  assert.match(html, /const freshWorkspace = S\.onboarding\?\.completed !== true && !propertySetup\.hasPropertyOperationalHistory\(S\)/);
  assert.match(html, /if \(useCloudBackup && freshWorkspace\) await restoreLatestCloudBackupAfterSignIn\(\)/);
  assert.match(html, /const useCloudBackup = folderReady === true/);
  assert.match(html, /Cloud backup was skipped; Aurelia continues with encrypted local storage/);
  assert.match(html, /Cloud backup is optional/);
  assert.doesNotMatch(html, /Choose a folder to continue in Google Mode/);
  assert.match(html, /onboarding-property-next/);
  assert.match(html, /onboarding-get-started/);
  assert.match(html, /email address.*Optional/i);
  assert.match(html, /Aurelia Dining/);
  assert.match(html, /Aurelia PMS/);
  assert.match(html, /Aurelia UPI/);
  assert.match(html, /currencyCode/);
  assert.match(html, /new Intl\.NumberFormat\("en-" \+ country/);
  assert.match(html, /propertySetup\.currencyForCountry/);
  assert.match(html, /propertySetup\.hasPropertyOperationalHistory\(S\)/);
  assert.doesNotMatch(html, /id="(?:set|ob)-currency"/);
  assert.match(html, /await saveOnboardingStep/);
  assert.match(upiModule, /currencyCode !== "INR"/);
  assert.match(backupService, /createLocalBackup/);
  assert.match(backupService, /localBackupCategoryDirectory/);
  assert.match(backupService, /restoreLatestLocalBackup/);
  assert.match(backupService, /ensureBackupCategoryFolder/);
  assert.match(nativePatch, /PmsBackupService\.validateBackupFolder/);
  assert.match(backupService, /context\.getFilesDir\(\)/);
  assert.match(backupService, /migrateLegacyExternalBackups/);
  assert.match(backupService, /sha256\(source\)\.equals\(sha256\(staging\)\)/);
  assert.match(nativePatch, /syncGuestPhotosToDrive/);
});


test('first-open tour uses a glass focus marker, spotlight and complete navigation guidance', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /function renderGuidedOnboardingTour/);
  assert.match(html, /aurelia-tour-spotlight/);
  assert.match(html, /aurelia-tour-glass-marker/);
  assert.doesNotMatch(html, /aurelia-tour-arrow/);
  assert.match(html, /data-action="onboarding-tour-back"/);
  assert.match(html, /data-action="onboarding-tour-next"/);
  assert.match(html, /data-action="onboarding-tour-skip"/);
  assert.match(html, /data-action="onboarding-get-started"/);
  assert.match(html, /data-nav="stays"/);
  assert.match(html, /Complete Guest ID/);
});

test('tour completion defers backup work until after the dashboard is interactive', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const completion = html.slice(html.indexOf('if (act === "onboarding-get-started")'), html.indexOf('if (act === "backup-consent-allow"'));
  assert.doesNotMatch(completion, /createNativeDeviceBackup\(\)/);
  const renderer = html.slice(html.indexOf('function render()'), html.indexOf('function collectPmsIntegrityFindings'));
  assert.match(renderer, /aurelia-guided-tour.*remove/);
  assert.match(renderer, /aurelia-guided-tour-style.*remove/);
});

test('Google sign-in selects a backup folder and automatically restores without confirmation', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const signIn = html.slice(html.indexOf('if (act === "google-sign-in")'), html.indexOf('if (act === "connect-google-drive")'));
  assert.match(signIn, /chooseNativeBackupFolder\(\)/);
  assert.match(signIn, /restoreLatestCloudBackupAfterSignIn\(\)/);
  assert.doesNotMatch(signIn, /askCloudBackupConsent\(\)/);
  assert.doesNotMatch(signIn, /Confirm Backup Restore/);
});

test('selected property logos preview in onboarding and Settings before saving', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /id="ob-logo-preview"/);
  assert.match(html, /id="set-logo-preview"/);
  assert.match(html, /e\.target\.id === "ob-logo" \|\| e\.target\.id === "set-logo"/);
});

test('Dining renders a first-table empty state instead of retaining the previous Rooms view', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const start = html.indexOf('    dining() {');
  const end = html.indexOf('    upi()', start);
  const dining = html.slice(start, end);
  assert.match(dining, /S\.tables\[0\] \|\| null/);
  assert.match(dining, /if \(!table\) \{/);
  assert.match(dining, /Add first dining table/);
  assert.match(dining, /data-action="dining-add-table"/);
});

test('tour completion avoids a first-launch backup stall and returns the dashboard to the top', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /persistMutation\(undefined, \{ skipAutomaticBackup: true \}\)/);
  assert.match(html, /skipAutomaticBackup/);
  const completion = html.slice(html.indexOf('if (act === "onboarding-get-started")'), html.indexOf('if (act === "backup-consent-allow"'));
  assert.match(completion, /window\.scrollTo\(\{ top: 0, behavior: "auto" \}\)/);
});

test('property logo is used in onboarding branding and live Settings header preview', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /propertyLogoMarkup\("", draft\.logoDataUrl \|\| S\.settings\?\.logoDataUrl \|\| ""\)/);
  assert.match(html, /pendingPropertyLogoPreview/);
  assert.match(html, /mark\.classList\.add\("has-property-logo"\)/);
  assert.match(html, /pendingPropertyLogoPreview = ""/);
});

test('Dining tab is routed to the dining module and uses its configured section name', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /\["more", "More", "more"\]/);
  assert.match(html, /\["dining", "Dining", "Tables, menu, orders and restaurant sales", "dining"\]/);
  assert.match(html, /const viewFn = VIEWS\[S\.tab\] \|\| VIEWS\.home/);
  assert.match(html, /dining\(\) \{/);
  assert.match(html, /S\.tab === "dining" \? \(S\.restaurant\.name \|\| "Aurelia Dining"\)/);
});


test('browser persistence warning reflects local-first backup policy without requiring Google owner services', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /Browser storage may be cleared by the browser or operating system/);
  assert.doesNotMatch(html, /authenticated Google owner session|server-managed key recovery service/);
});


test("guided tour targets the visible mobile navigation control for each step", () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  for (const tab of ['home', 'rooms', 'stays', 'upi', 'more']) {
    assert.ok(html.includes("target: '#mobile-dock [data-nav=\"" + tab + "\"]'"), 'tour target ' + tab);
  }
  assert.ok(html.includes('Array.from(document.querySelectorAll(item.target))'));
  assert.ok(html.includes('bounds.width > 0 && bounds.height > 0'));
});
