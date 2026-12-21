import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const read = async path => readFile(new URL(path, import.meta.url), 'utf8');

test('native first launch requires explicit Google or Local Mode before SQLCipher opens', async () => {
  const html = await read('../index.html');
  assert.match(html, /function renderAccessGate\(/);
  assert.match(html, /data-action="google-sign-in"/);
  assert.match(html, /data-action="choose-local-mode"/);
  assert.match(html, /function prepareAccessMode\(/);
  assert.match(html, /propertySetupPromise\.then\(\(\) => prepareAccessMode\(\)\)\.then\(\(\) => loadState\(\)\)/);
  assert.match(html, /await chooseNativeBackupFolder\(\)/);
  assert.doesNotMatch(html, /const pmsStorageReady = loadState\(\)/);
  assert.match(html, /Local Mode works offline without an account/);
});

test('Google Mode cannot silently fall back to Local Mode after session loss', async () => {
  const html = await read('../index.html');
  assert.match(html, /stored === "google" && !googleIdentityState\.signedIn/);
  assert.match(html, /Your Google session is no longer connected/);
});

test('theme preference is saved independently of SQLCipher business data', async () => {
  const html = await read('../index.html');
  assert.match(html, /aurelia_ui_theme_v1/);
  assert.match(html, /saveUiThemePreference\(nextTheme\)/);
  const start = html.indexOf('document.getElementById("btn-theme-toggle").addEventListener');
  const end = html.indexOf('document.addEventListener("keydown"', start);
  assert.ok(start >= 0 && end > start);
  assert.doesNotMatch(html.slice(start,end), /persistOrRollback|saveState/);
});

test('arriving reservations can change both dates with conflict checks and preserve financial fields', async () => {
  const html = await read('../index.html');
  assert.match(html, /function openReservationDatesModal\(id\)/);
  assert.match(html, /id="res-date-in"/);
  assert.match(html, /id="res-date-out"/);
  assert.match(html, /data-action="submit-reservation-dates"/);
  assert.match(html, /isRoomFree\(b\.room, start, end, b\.id\)/);
  assert.match(html, /b\.dateChangeHistory\.push\(/);
  assert.match(html, /Arrival cannot be earlier than today/);
  const start = html.indexOf('if (act === "submit-reservation-dates")');
  const end = html.indexOf('if (act === "submit-extend")',start);
  const submit = html.slice(start,end);
  assert.doesNotMatch(submit, /b\.pays\s*=|b\.roomRate\s*=|b\.st\s*=/);
  assert.match(submit, /Arriving reservation dates changed/);
});

test('Google Credential Manager failures distinguish cancellation from OAuth developer errors without leaking provider messages', async () => {
  const plugin = await read('../android/templates/AureliaGoogleIdentityPlugin.java');
  assert.match(plugin, /credentialFailureCode\(GetCredentialException error\)/);
  assert.match(plugin, /getStatusCode/);
  assert.match(plugin, /status == 10/);
  assert.match(plugin, /GOOGLE_DEVELOPER_ERROR/);
  assert.match(plugin, /GetCredentialCancellationException/);
  assert.match(plugin, /Google sign-in was cancelled\. No account or PMS data was changed\./);
  assert.doesNotMatch(plugin, /cancelled or could not be authorized/);
  assert.doesNotMatch(plugin, /getMessage\(\)/);
  assert.match(plugin, /FirebaseAuthException/);
  assert.match(plugin, /getErrorCode\(\)/);
  assert.doesNotMatch(plugin, /call\.resolve\([^\n]*idToken/);
});

test('native SQLCipher DEK unwrap failure logs exception type without logging key material', async () => {
  const plugin = await read('../android/templates/CapacitorPmsStoragePlugin.java');
  assert.match(plugin, /Device credential succeeded but SQLCipher DEK envelope unwrap failed/);
  assert.match(plugin, /root\.getClass\(\)\.getSimpleName\(\)/);
  assert.match(plugin, /PMS_DEVICE_AUTH_CRYPTO_FAILED/);
});

test('Android OAuth workflow validates public configuration without exposing release-key material', async () => {
  const workflow = await read('../.github/workflows/android-debug-apk.yml');
  assert.match(workflow, /name: Validate Aurelia Android OAuth metadata/);
  assert.match(workflow, /Validate Firebase project and canonical Android OAuth identity/);
  assert.match(workflow, /Exactly one valid Web OAuth client/);
  assert.match(workflow, /aurelia-production-763b7/);
  assert.ok(workflow.includes("com.aurelia.pms"));
  assert.match(workflow, /8e334d04fbd77f312b742f00231f66a82324922a/);
  assert.ok(!workflow.includes("secrets."));
  assert.doesNotMatch(workflow, /AURELIA_RELEASE_KEYSTORE|assembleDebug|assembleRelease|upload-artifact|npx cap add android/);
});
test('native storage failure hides demo/default bookings and exposes only a secure retry screen', async () => {
  const html = await read('../index.html');
  assert.match(html, /function renderStorageBlocked\(\)/);
  assert.match(html, /No demo or browser fallback data is being presented as the live property workspace/);
  assert.match(html, /data-action="retry-storage-unlock"/);
  assert.match(html, /if \(ready === false \|\| persistenceLoadBlocked\) renderStorageBlocked\(\)/);
  assert.match(html, /body\.storage-locked \.mobile-dock/);
  assert.doesNotMatch(html, /pmsStorageReady\.finally\(async \(\) => \{[\s\S]*?render\(\);/);
});

test('explicit Google sign-in button uses GetSignInWithGoogleOption account-add and reauthentication flow', async () => {
  const plugin = await read('../android/templates/AureliaGoogleIdentityPlugin.java');
  assert.match(plugin, /GetSignInWithGoogleOption/);
  assert.ok(plugin.includes('new GetSignInWithGoogleOption.Builder(webClientId)'));
  assert.ok(!plugin.includes('setServerClientId(webClientId)'));
  assert.doesNotMatch(plugin, /new GetGoogleIdOption\.Builder\(\)/);
});

test('first-run Google recovery copy wraps without exposing raw errors on mobile', async () => {
  const html = await read('../index.html');
  const css = await read('../assets/aurelia-horizon.css');
  assert.match(css, /access-gate-error[\s\S]*?overflow-wrap:anywhere/);
  assert.match(css, /word-break:break-word/);
  assert.match(html, /const staffMessage = cancellation \? "Google sign-in was cancelled\. No account was connected\."/);
  assert.match(html, /renderAccessGate\(staffMessage\)/);
});

test('secure storage lock screen exposes an in-app diagnostic share action', async () => {
  const html = await read('../index.html');
  const plugin = await read('../android/templates/CapacitorPmsStoragePlugin.java');
  assert.ok(html.includes('data-action="share-storage-diagnostic"'));
  assert.ok(html.includes('getLastStorageDiagnostic'));
  assert.ok(html.includes('navigator.share'));
  assert.ok(plugin.includes('saveStorageDiagnostic("device-auth-dek-unlock", e)'));
  assert.ok(plugin.includes('saveStorageDiagnostic("device-auth-preparation", e)'));
  assert.ok(plugin.includes('getLastStorageDiagnostic'));
  const google = await read('../android/templates/AureliaGoogleIdentityPlugin.java');
  assert.ok(google.includes('new GetSignInWithGoogleOption.Builder(webClientId)'));
  assert.ok(!google.includes('new GetSignInWithGoogleOption.Builder()'));
  assert.ok(plugin.includes('aurelia_storage_diagnostics_v1'));
});

test('render stays on secure lock screen after storage failure, including theme-toggle rerenders', async () => {
  const html = await read('../index.html');
  const start = html.indexOf('function render() {');
  const end = html.indexOf('function collectPmsIntegrityFindings', start);
  assert.ok(start >= 0 && end > start);
  const render = html.slice(start, end);
  assert.match(render, /if \(persistenceLoadBlocked \|\| \(nativeStorageRequired && !nativeStorageActive\)\) \{[\s\S]*?renderStorageBlocked\(\);[\s\S]*?return;[\s\S]*?\}/);
  assert.ok(render.indexOf('renderStorageBlocked();') < render.indexOf('saveState();'));
});


test('first-run access gate cannot persist default state before canonical storage is verified', async () => {
  const html = await read('../index.html');
  assert.match(html, /let accessModePending = false/);
  const accessStart = html.indexOf('async function prepareAccessMode()');
  const accessEnd = html.indexOf('let revenueChartInst', accessStart);
  const access = html.slice(accessStart, accessEnd);
  assert.ok(access.indexOf('accessModePending = true') < access.indexOf('await refreshGoogleIdentityState()'));
  const saveStart = html.indexOf('function saveState(');
  const saveEnd = html.indexOf('function ', saveStart + 20);
  const save = html.slice(saveStart, saveEnd);
  assert.match(save, /if \(accessModePending\) return Promise\.resolve\(false\)/);
  const readyStart = html.indexOf('const pmsStorageReady =');
  const readyEnd = html.indexOf('Object.defineProperty(window, "AureliaPmsStorageReady"', readyStart);
  const ready = html.slice(readyStart, readyEnd);
  assert.ok(ready.indexOf('accessModePending = false') > ready.indexOf('bootstrapNativePmsDomains'));
  assert.ok(ready.indexOf('accessModePending = false') < ready.lastIndexOf('return true'));
  const renderStart = html.indexOf('function render() {');
  const renderEnd = html.indexOf('function collectPmsIntegrityFindings', renderStart);
  assert.match(html.slice(renderStart, renderEnd), /if \(accessModePending\) \{[\s\S]*?renderAccessGate\(\);[\s\S]*?return;/);
});


test('folio checkout cannot display an untracked UPI QR before creating its Aurelia payment session', async () => {
  const html = await read('../index.html');
  const start = html.indexOf('function renderCheckoutView()');
  const end = html.indexOf('async function recordCheckoutPayment', start + 30);
  assert.ok(start >= 0 && end > start, 'checkout renderer is present');
  const checkout = html.slice(start, end);
  assert.doesNotMatch(checkout, /buildUpiUri|upiIntentAction/);
  assert.match(checkout, /Create a tracked Aurelia UPI request to generate the guest QR/);
  assert.match(checkout, /data-action="checkout-record-payment"/);
  const folioAction = html.slice(html.indexOf('window.openAureliaUpiForFolio = async function'), html.indexOf('window.openAureliaUpiForDining = async function'));
  assert.match(folioAction, /upi\.openCollection\(/);
});
