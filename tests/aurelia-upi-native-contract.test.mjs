import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import manifestSecurity from '../scripts/android-manifest-security.cjs';
const { configureUpiNotificationObserver } = manifestSecurity;

const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');

test('encrypted native evidence schema stores sender VPA and migrates existing PMS databases', async () => {
  const source = await read('android/templates/LocalPmsRepository.java');
  assert.ok(source.includes("VERSION = 9"));
  assert.match(source, /aurelia_upi_evidence\([^"]*sender_vpa TEXT/);
  assert.match(source, /ALTER TABLE aurelia_upi_evidence ADD COLUMN sender_vpa TEXT/);
  assert.match(source, /ALTER TABLE aurelia_upi_evidence ADD COLUMN sender_name TEXT/);
  assert.ok(source.includes("String senderVpa,String senderName,String rawText"));
  assert.match(source, /enqueueUpiEvidence\([^)]*String senderVpa/);
  assert.match(source, /fingerprint TEXT NOT NULL UNIQUE/);
  assert.match(source, /DUPLICATE.*CONFLICT/s);
});

test('notification observer is opt-in, bank/UPI allowlisted, credit-filtered and has no SMS inbox permission or network client', async () => {
  const source = await read('android/templates/AureliaUPINotificationListener.java');
  assert.match(source, /extends NotificationListenerService/);
  assert.match(source, /ALLOWED_PACKAGES/);
  assert.match(source, /new BigDecimal/);
  assert.match(source, /Pattern BALANCE/);
  assert.match(source, /BALANCE\.matcher\(text\)\.replaceAll/);
  assert.match(source, /parsed\.senderVpa/);
  assert.match(source, /PMS may be locked/);
  assert.doesNotMatch(source, /READ_SMS|SmsManager|HttpURLConnection|OkHttpClient/);
  assert.doesNotMatch(source, /Log\.[idv]\([^\n]*(?:text|rawText)/i);
  assert.match(source, /SMS_NOTIFICATION_PACKAGES/);
  assert.ok(source.includes("com.android.mms"));
  assert.ok(source.includes("com.miui.mms"));
  assert.match(source, /isBankSmsSender/);
  assert.ok(source.includes("SMS_NOTIFICATION_PACKAGES.contains(packageName) && !isBankSmsSender(title)"));
  assert.match(source, /extractSenderName/);
  assert.match(source, /readSenderCandidate\(text, lower, start\)/);
  assert.doesNotMatch(source, /Pattern SENDER|senderMatcher/);
  assert.match(source, /requestRebind\(new ComponentName/);
  assert.match(source, /Build\.VERSION\.SDK_INT >= 24/);
  assert.match(source, /parsed\.senderName/);
  assert.doesNotMatch(source, /com\.truecaller|com\.nextbillion\.groww|in\.amazon\.mshop\.android\.shopping/);
  assert.match(source, /"paid to"/);
  assert.doesNotMatch(source, /private static final String\[\] CREDIT = \{[^}]*payment successful/);
});

test('notification parsing is bounded and bank SMS sender matching is exact', async () => {
  const source = await readFile(new URL('../android/templates/AureliaUPINotificationListener.java', import.meta.url), 'utf8');
  assert.match(source, /MAX_NOTIFICATION_CHARS = 2048/);
  assert.match(source, /new ArrayBlockingQueue<>\(128\)/);
  assert.match(source, /PAYMENT_MARKER/);
  assert.match(source, /extractSenderName\(text\)/);
  assert.match(source, /normalizedTitle\.equals\(senderId\)/);
  assert.match(source, /regionMatches\(3, senderId/);
  assert.doesNotMatch(source, /normalizedTitle\.contains\(senderId\)/);
  assert.doesNotMatch(source, /Pattern SENDER|newSingleThreadExecutor/);
  assert.match(source, /target\.append\(value, 0, Math\.min\(value\.length\(\), remaining\)\)/);
});

test('native plugin exposes evidence review and the notification settings bridge', async () => {
  const plugin = await read('android/templates/CapacitorPmsStoragePlugin.java');
  const actions = await read('android/templates/AureliaNativeActionsPlugin.java');
  const patcher = await read('scripts/patch-android.js');
  const apkWorkflow = await read('.github/workflows/android-apk.yml');
  const buildWorkflow = await read('.github/workflows/build-apk.yml');
  const nativeCompileWorkflow = await read('.github/workflows/android-native-compile.yml');
  assert.match(plugin, /listUpiEvidence/);
  assert.match(plugin, /updateUpiEvidence/);
  assert.match(plugin, /getUpiObserverStatus/);
  assert.match(plugin, /getServiceInfo\([\s\S]*com\.aurelia\.pms\.AureliaUPINotificationListener/);
  assert.match(plugin, /out\.put\("available", available\)/);
  assert.doesNotMatch(plugin, /AureliaUPINotificationListener\\.class/);
  assert.match(plugin, /manualVerified/);
  const repository = await read('android/templates/LocalPmsRepository.java');
  assert.match(repository, /if\(status\.equals\(current\)\)/);
  assert.match(actions, /openNotificationAccessSettings/);
  assert.match(actions, /announcePayment/);
  assert.match(actions, /TextToSpeech/);
  assert.match(patcher, /AureliaUPINotificationListener/);
  assert.match(patcher, /configureUpiNotificationObserver/);
  assert.match(patcher, /if \(includeUpiNotificationObserver\)/);
  assert.match(patcher, /notificationObserverTarget/);
  assert.match(patcher, /fs\.unlinkSync\(notificationObserverTarget\)/);
  assert.match(patcher, /AURELIA_ENABLE_UPI_NOTIFICATION_OBSERVER === 'true'/);
  assert.match(patcher, /androidx\.biometric:biometric:1\.1\.0/);
  assert.doesNotMatch(patcher, /androidx\.biometric:biometric:1\.2\.0/);
  assert.match(patcher, /ACTION_NOTIFICATION_LISTENER_SETTINGS/);
  assert.match(patcher, /Invalid Aurelia UPI payment intent/);
  assert.match(apkWorkflow, /workflow_dispatch:/);
  assert.doesNotMatch(apkWorkflow, /pull_request:|push:/);
  assert.match(buildWorkflow, /workflow_dispatch:/);
  assert.doesNotMatch(buildWorkflow, /pull_request:|push:/);
  assert.match(nativeCompileWorkflow, /compileDebugJavaWithJavac/);
  assert.match(nativeCompileWorkflow, /platforms;android-36/);
  assert.match(nativeCompileWorkflow, /build-tools;36\.0\.0/);
  assert.match(apkWorkflow, /platforms;android-36/);
  assert.match(buildWorkflow, /platforms;android-36/);
  assert.doesNotMatch(nativeCompileWorkflow, /assembleDebug|upload-artifact/);
});

test('web packaging includes the pinned local QR engine and all Aurelia UPI modules', async () => {
  const pkg = JSON.parse(await read('package.json'));
  const build = await read('scripts/prepare-web.js');
  const qrEntry = await read('scripts/qr-browser-entry.cjs');
  assert.equal(pkg.dependencies.qrcode, '1.5.4');
  assert.equal(pkg.devDependencies.esbuild, '0.28.1');
  assert.equal(pkg.engines.node, '>=22.0.0');
  assert.match(build, /require\('esbuild'\)/);
  assert.match(build, /entryPoints:\s*\[path\.join\(root, 'scripts', 'qr-browser-entry\.cjs'\)\]/);
  assert.match(qrEntry, /QRCodeCore\.create/);
  assert.match(qrEntry, /SvgRenderer\.render/);
  assert.doesNotMatch(qrEntry, /require\(['"](pngjs|stream|util)['"]\)/);
  assert.match(build, /platform:\s*'browser'/);
  assert.match(build, /globalName:\s*'QRCode'/);
  assert.match(build, /QRCode\.toString/);
  assert.match(build, /smokeSvg/);
  assert.match(build, /src.*aurelia-upi/);
  assert.match(build, /qrcode\.min\.js/);
});

test('Aurelia UPI domain includes customer-claim and manual refund transitions', async () => {
  const domain = await read('src/aurelia-upi/domain.mjs');
  const app = await read('src/aurelia-upi/app.mjs');
  assert.match(domain, /PROCESSING:\s*"PROCESSING"/);
  assert.match(domain, /verificationWindowMs:\s*30\s*\*\s*1000/);
  assert.match(domain, /markCustomerPaid/);
  assert.match(domain, /completeRefundRecord/);
  assert.match(app, /markCustomerReportedPaid/);
  assert.match(app, /completeRefund/);
  assert.match(app, /notificationAccessEnabled/);
  assert.match(app, /manualVerified/);
});

test('native observer persists sender names and filters SMS previews to known bank senders', async () => {
  const observer = await read('android/templates/AureliaUPINotificationListener.java');
  const repository = await read('android/templates/LocalPmsRepository.java');
  assert.match(observer, /extractSenderName/);
  assert.ok(observer.includes("parsed.senderName"));
  assert.match(observer, /SMS_NOTIFICATION_PACKAGES/);
  assert.match(observer, /BANK_SMS_SENDER_IDS/);
  assert.match(observer, /requestRebind\(new ComponentName/);
  assert.ok(observer.includes("SMS_NOTIFICATION_PACKAGES.contains(packageName) && !isBankSmsSender(title)"));
  assert.match(repository, /sender_name TEXT/);
  assert.ok(repository.includes('row.put("senderName"'));
});

test('native evidence cursor reads the sender-name migration column consistently', async () => {
  const repository = await read('android/templates/LocalPmsRepository.java');
  assert.equal((repository.match(/updated_at,sender_name FROM aurelia_upi_evidence/g) || []).length, 2);
  assert.match(repository, /row.put\("senderName"/);
});


test('native UTR deduplication reserves a bank reference even after an operator rejects the evidence', async () => {
  const source = await read('android/templates/LocalPmsRepository.java');
  assert.match(source, /SELECT amount_paise FROM aurelia_upi_evidence WHERE utr=\? LIMIT 1/);
  assert.doesNotMatch(source, /SELECT amount_paise FROM aurelia_upi_evidence WHERE utr=\? AND status<>/);
});

test('distribution manifest omits notification-listener access unless explicitly enabled for development', () => {
  const manifest = '<manifest><application><activity android:name=".MainActivity" />' +
    '<service android:name="com.aurelia.pms.AureliaUPINotificationListener" android:permission="android.permission.BIND_NOTIFICATION_LISTENER_SERVICE">' +
    '<intent-filter><action android:name="android.service.notification.NotificationListenerService" /></intent-filter></service>' +
    '</application></manifest>';
  const distribution = configureUpiNotificationObserver(manifest, false);
  assert.doesNotMatch(distribution, /AureliaUPINotificationListener|BIND_NOTIFICATION_LISTENER_SERVICE|NotificationListenerService/);
  const development = configureUpiNotificationObserver(manifest, true);
  assert.match(development, /AureliaUPINotificationListener/);
  assert.match(development, /BIND_NOTIFICATION_LISTENER_SERVICE/);
  assert.match(development, /android.service.notification.NotificationListenerService/);
  assert.equal((development.match(/AureliaUPINotificationListener/g) || []).length, 1);
});
