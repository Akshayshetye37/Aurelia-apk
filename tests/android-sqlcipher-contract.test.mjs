import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = path => fs.readFileSync(path, 'utf8');
const repository = read('android/templates/LocalPmsRepository.java');
const plugin = read('android/templates/CapacitorPmsStoragePlugin.java');
const keyManager = read('android/templates/PmsDatabaseKeyManager.java');
const unlockManager = read('android/templates/PmsUnlockManager.java');
const actionsPlugin = read('android/templates/AureliaNativeActionsPlugin.java');
const patch = read('scripts/patch-android.js');

test('native repository uses SQLCipher classes, not platform SQLite classes', () => {
  assert.match(repository, /extends SQLiteOpenHelper/);
  assert.match(repository, /net\.zetetic\.database\.sqlcipher\.SQLiteDatabase/);
  assert.match(repository, /net\.zetetic\.database\.sqlcipher\.SQLiteOpenHelper/);
  assert.doesNotMatch(repository, /android\.database\.sqlite\.SQLite(?:Database|OpenHelper)/);
  assert.match(repository, /System\.loadLibrary\("sqlcipher"\)/);
  assert.match(repository, /super\(context\.getApplicationContext\(\), NAME, key, null, VERSION, 0, null, null, true\)/);
});

test('database DEK is random 256-bit and wrapped only by an auth-per-use Android Keystore key', () => {
  assert.match(unlockManager, /DEK_BYTES = 32/);
  assert.match(unlockManager, /SecureRandom/);
  assert.match(unlockManager, /setUserAuthenticationRequired\(true\)/);
  assert.match(unlockManager, /setUserAuthenticationParameters\(0,/);
  assert.match(unlockManager, /AUTH_BIOMETRIC_STRONG \| KeyProperties\.AUTH_DEVICE_CREDENTIAL/);
  assert.match(unlockManager, /setInvalidatedByBiometricEnrollment\(false\)/);
  assert.match(unlockManager, /prepareSetupCipher/);
  assert.match(unlockManager, /prepareDeviceUnlockCipher/);
  assert.match(unlockManager, /finishDeviceUnlock/);
  assert.match(unlockManager, /refusing to replace its key/);
  assert.match(unlockManager, /hasLegacyState/);
  assert.match(unlockManager, /PMS database is locked/);
  assert.doesNotMatch(unlockManager, /PBKDF2|PIN_ENVELOPE|RECOVERY_ENVELOPE|unlockWithPin|unlockWithRecovery/);
  assert.match(keyManager, /PmsUnlockManager\.getUnlockedDatabaseKey/);
  assert.doesNotMatch(keyManager, /requireUnlockedDatabaseKey.*SecureRandom/s);
});

test('native unlock requires Android device credential and never asks for an Aurelia PIN or recovery key', () => {
  assert.match(plugin, /ensureDatabaseUnlocked/);
  assert.match(plugin, /authenticateDeviceCredential/);
  assert.match(plugin, /BIOMETRIC_STRONG[\s\S]*DEVICE_CREDENTIAL/);
  assert.match(plugin, /new BiometricPrompt\.CryptoObject\(cipher\)/);
  assert.match(plugin, /PMS_DEVICE_AUTH_CRYPTO_FAILED/);
  assert.doesNotMatch(plugin, /setupDatabaseUnlock|unlockDatabaseWithPin|unlockDatabaseWithRecovery|promptUnlockSecret|recoveryKeyDisplayed/);
  assert.doesNotMatch(unlockManager, /unlockWithOtp|deriveOtp|otpToDek/i);
  assert.match(plugin, /PmsUnlockManager\.lock\(\)/);
});
test('database initialization checks SQLCipher encryption state and page authentication', () => {
  assert.match(repository, /PRAGMA cipher_status/);
  assert.match(repository, /cipherStatus!=1/);
  assert.match(repository, /PRAGMA integrity_check/);
  assert.match(repository, /PRAGMA cipher_integrity_check/);
  assert.match(repository, /cipherErrors!=0/);
  assert.match(repository, /PRAGMA cipher_memory_security=ON/);
});

test('native plugin does not expose database wipe or authority promotion to WebView', () => {
  assert.match(plugin, /initializeStorage\(PluginCall call\)/);
  assert.match(plugin, /storageGetAuthority\(PluginCall call\)/);
  assert.doesNotMatch(plugin, /storageWipe\(PluginCall call\)/);
  assert.doesNotMatch(plugin, /storageSetAuthority\(PluginCall call\)/);
});

test('generic WebView writes cannot mutate domain, outbox, migration or reserved authority records', () => {
  const start = repository.indexOf('synchronized void storageTransaction(JSONArray operations)');
  const end = repository.indexOf('synchronized JSONObject setStorageAuthority', start);
  assert.ok(start >= 0 && end > start);
  const block = repository.slice(start, end);
  assert.match(block, /generic_write_to_domain_store_forbidden/);
  assert.match(block, /reserved_storage_metadata_key/);
  assert.match(block, /legacy_backup/);
  assert.doesNotMatch(block, /"entities"\.equals\(store\)/);
  assert.doesNotMatch(block, /"outbox"\.equals\(store\)/);
});

test('Android patch installs the SQLCipher dependency and registers the native plugin', () => {
  assert.match(patch, /net\.zetetic:sqlcipher-android:4\.20\.0@aar/);
  assert.match(patch, /androidx\.biometric:biometric:1\.1\.0/);
  assert.match(patch, /PmsUnlockManager\.java/);
  assert.match(patch, /PmsDatabaseKeyManager\.java/);
  assert.match(patch, /LocalPmsRepository\.java/);
  assert.match(patch, /CapacitorPmsStoragePlugin\.java/);
  assert.match(patch, /registerPlugin\(CapacitorPmsStoragePlugin\.class\)/);
  assert.match(patch, /net\.zetetic\.database\.\*\* \{ \*; \}/);
});

test('native compile uses SQLCipher cursors and avoids generated BuildConfig assumptions', () => {
  assert.doesNotMatch(repository, /android\.database\.DatabaseUtils/);
  assert.match(repository, /db\.rawQuery\("SELECT COUNT\(\*\) FROM pms_entities"/);
  assert.match(patch, /android\.content\.pm\.ApplicationInfo/);
  assert.match(patch, /ApplicationInfo\.FLAG_DEBUGGABLE/);
  assert.match(patch, /import android\.os\.Build/);
});

test('outbox retry scheduling uses integer epoch milliseconds and migrates legacy ISO timestamps', () => {
  assert.match(repository, /VERSION = 9/);
  assert.match(repository, /ALTER TABLE aurelia_upi_evidence ADD COLUMN sender_vpa TEXT/);
  assert.match(repository, /retry_at_ms INTEGER/);
  assert.match(repository, /retry_at_ms<=\?/);
  assert.match(repository, /legacy_outbox_retry_timestamp_invalid/);
  assert.doesNotMatch(repository, /retry_at TEXT/);
});

test('plugin reports encrypted storage contract and never advertises plain SQLite', () => {
  assert.match(plugin, /android-sqlcipher/);
  assert.match(plugin, /contractVersion",2/);
  assert.match(plugin, /android-keystore-auth-per-use-device-credential/);
  assert.doesNotMatch(plugin, /android-sqlite/);
});

test('SQLCipher dependencies are inserted idempotently and native plugin is registered before bridge startup', () => {
  const register = patch.indexOf('registerPlugin(CapacitorPmsStoragePlugin.class)');
  const superCreate = patch.indexOf('super.onCreate(savedInstanceState)');
  assert.ok(register >= 0 && superCreate > register);
  assert.match(patch, /if \(!gradle\.includes\('net\.zetetic:sqlcipher-android:'\)\)/);
  assert.match(patch, /if \(!gradle\.includes\('androidx\.sqlite:sqlite:'\)\)/);
  assert.match(patch, /if \(!gradle\.includes\('androidx\.biometric:biometric:'\)\)/);
  assert.match(patch, /PmsDatabaseKeyManager/);
  assert.doesNotMatch(patch, /\beval\s*\(/);
});

test('native repository opens lazily and recovers an interrupted SQLCipher restore before access', () => {
  assert.match(plugin, /load\(\) \{ super\.load\(\); activeInstance = this; \}/);
  assert.match(plugin, /private synchronized LocalPmsRepository repository\(\)/);
  assert.match(plugin, /PmsBackupRestoreManager\.recoverInterruptedSwap\(getContext\(\)\)/);
  assert.match(plugin, /repository = new LocalPmsRepository\(getContext\(\)\)/);
});

test('native actions use the scoped Capacitor bridge, not frame-exposed JavascriptInterface', () => {
  assert.doesNotMatch(patch, /addJavascriptInterface|@JavascriptInterface/);
  assert.match(patch, /registerPlugin\(AureliaNativeActionsPlugin\.class\)/);
  assert.match(patch, /handleAureliaNativeMessage/);
  assert.match(patch, /AureliaNativeActionsPlugin\.java/);
  assert.match(actionsPlugin, /@CapacitorPlugin\(name = "AureliaNativeActions"\)/);
  assert.match(actionsPlugin, /MAX_MESSAGE_CHARS/);
  assert.match(actionsPlugin, /AURELIA_NATIVE_UNSUPPORTED_ACTION/);
});

test('uploaded workspace security policy blocks embedded content and uses local-only application scripts', () => {
  const html = read('index.html');
  assert.match(html, /frame-src 'none'/);
  assert.match(html, /child-src 'none'/);
  assert.match(html, /object-src 'none'/);
  assert.match(html, /script-src 'self'/);
  assert.ok(html.includes('src="./assets/qrcode.min.js"'));
  assert.ok(html.includes('src="./src/aurelia-upi/app.mjs"'));
  assert.doesNotMatch(html, /<script[^>]+src="https?:/);
  assert.ok(html.includes("Capacitor.Plugins.AureliaNativeActions"));
});
test('native print WebView cannot execute JavaScript or load local/network resources', () => {
  assert.match(patch, /printSettings\.setJavaScriptEnabled\(false\)/);
  assert.match(patch, /printSettings\.setAllowFileAccess\(false\)/);
  assert.match(patch, /printSettings\.setAllowContentAccess\(false\)/);
  assert.match(patch, /printSettings\.setBlockNetworkLoads\(true\)/);
});

test('native external URL actions allow only UPI intents and WhatsApp HTTPS links', () => {
  assert.match(patch, /"wa\.me"\.equals\(target\.getHost\(\)\)/);
  assert.match(patch, /target\.getUserInfo\(\)/);
  assert.match(patch, /target\.getPort\(\)/);
  assert.match(patch, /Unsupported URL scheme/);
  assert.doesNotMatch(patch, /scheme\.matches\("https\|tel\|mailto"\)/);
});

test('direct dependencies meet patched Capacitor and sharp security floors', () => {
  const manifest = JSON.parse(read('package.json'));
  assert.match(manifest.dependencies['@capacitor/android'], /^\^7\.6\.9$/);
  assert.match(manifest.dependencies['@capacitor/core'], /^\^7\.6\.9$/);
  assert.match(manifest.devDependencies['@capacitor/cli'], /^\^7\.6\.9$/);
  assert.match(manifest.devDependencies.sharp, /^\^0\.35\.5$/);
});

test('native guest photos are encrypted at rest with a per-install Keystore AES-GCM key', () => {
  assert.match(patch, /PHOTO_KEY_ALIAS/);
  assert.match(patch, /PHOTO_ENVELOPE_VERSION/);
  assert.match(patch, /KeyProperties\.BLOCK_MODE_GCM/);
  assert.match(patch, /AES\/GCM\/NoPadding/);
  assert.match(patch, /photoAad\(key\)/);
  assert.match(patch, /android\.util\.AtomicFile/);
  assert.match(patch, /writePhoto\(file, key, legacy\)/);
  assert.match(patch, /Photo archive Keystore key is missing; refusing to replace it/);
  assert.match(patch, /validatePhotoData/);
  assert.doesNotMatch(patch, /writeText\(photoFile|readText\(file\)/);
});

test('booking API endpoint is HTTPS-only and browser bearer credentials are never persisted or sent', () => {
  const html = read('index.html');
  assert.ok(html.includes('function validatedBookingApiBaseUrl(value)'));
  assert.ok(html.includes('parsed.protocol !== "https:"'));
  assert.ok(html.includes('parsed.username || parsed.password'));
  assert.ok(html.includes('enabled: !!settings.bookingApiEnabled && !!baseUrl'));
  assert.ok(html.includes('delete S.settings.bookingApiKey'));
  assert.ok(html.includes('Privileged API authentication must be handled by a trusted HTTPS backend'));
  assert.doesNotMatch(html, /set-booking-api-key|apiKey:\\s*baseUrl|headers\\.Authorization\\s*=\\s*["']Bearer/);
});
test('uploaded workspace escapes user data and uses delegated action attributes instead of inline handler strings', () => {
  const html = read('index.html');
  assert.ok(html.includes('const jsArg=value=>esc(JSON.stringify'));
  assert.ok(html.includes('const esc ='));
  assert.ok(html.includes('data-action='));
  assert.ok(html.includes('esc(b.g)'));
  const upiApp = read('src/aurelia-upi/app.mjs');
  assert.ok(upiApp.includes('esc(row.guestName || "Walk-in")'));
  assert.doesNotMatch(html, /onclick="[^"]*\$\{/);
});
test('booking API omits government ID numbers and ID photos and escapes preview data', () => {
  const html = read('index.html');
  const start = html.indexOf('function bookingPublicView');
  const end = html.indexOf('function listBookingsForApi', start);
  assert.ok(start >= 0 && end > start);
  const view = html.slice(start, end);
  assert.doesNotMatch(view, /idNumber|idPhoto|idType/);
  assert.ok(view.includes('booking-guest-stay-contact-only'));
  assert.ok(html.includes('esc(String(b.bookingId))'));
  assert.ok(html.includes('esc(String(b.guest.name))'));
});
test('confirmation dialogs escape content and accept only constrained internal callbacks', () => {
  const html = read('index.html');
  assert.ok(html.includes('Confirmation action is invalid'));
  assert.ok(html.includes('function openSafeConfirmation'));
  assert.ok(html.includes('data-confirm='));
  assert.ok(html.includes('esc(t)'));
  assert.ok(html.includes('esc(m)'));
  assert.ok(html.includes('esc(l)'));
});
test('guest WhatsApp uses normalized phone data and a universal URL without unsafe inline arguments', () => {
  const html = read('index.html');
  assert.ok(html.includes('function guestWhatsAppAction(phone, guestName)'));
  assert.ok(html.includes('https://wa.me/'));
  assert.ok(html.includes('normalizeWhatsAppPhone(phone)'));
  assert.doesNotMatch(html, /onclick="guestWhatsAppAction\([^"]*\$\{/);
});
test('main WebView rejects mixed content and file-origin privilege escalation', () => {
  assert.match(patch, /MIXED_CONTENT_NEVER_ALLOW/);
  assert.match(patch, /setAllowFileAccessFromFileURLs\(false\)/);
  assert.match(patch, /setAllowUniversalAccessFromFileURLs\(false\)/);
  assert.match(patch, /setSafeBrowsingEnabled\(true\)/);
});

test('repository SQL statements do not concatenate caller-controlled values', () => {
  assert.doesNotMatch(repository, /rawQuery\([^;\n]*\+/);
  assert.doesNotMatch(repository, /execSQL\([^;\n]*\+/);
  assert.match(repository, /entity_type=\? AND entity_id=\?/);
  assert.match(repository, /new String\[\]\{type,id\}/);
});

test('inspected app and native sources contain no common committed secret formats', () => {
  const source = [
    read('index.html'),
    read('scripts/patch-android.js'),
    read('android/templates/AureliaNativeActionsPlugin.java'),
    read('android/templates/CapacitorPmsStoragePlugin.java'),
    read('android/templates/PmsUnlockManager.java'),
    read('android/templates/LocalPmsRepository.java')
  ].join('\n');
  for (const pattern of [
    /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
    /\bAKIA[0-9A-Z]{16}\b/,
    /\bgh[pousr]_[A-Za-z0-9]{30,}\b/,
    /\bsk_live_[A-Za-z0-9]{16,}\b/,
    /\bAIza[0-9A-Za-z_-]{30,}\b/
  ]) assert.doesNotMatch(source, pattern);
});

test('booking API URL validator rejects HTTP, credentials and strips query/fragment', () => {
  const html = read('index.html');
  const match = html.match(/function validatedBookingApiBaseUrl\(value\) \{[\s\S]*?\n  \}/);
  assert.ok(match, 'booking URL validator is present');
  const validate = new Function(match[0] + '\nreturn validatedBookingApiBaseUrl;')();
  assert.equal(validate('https://api.example.com/v1'), 'https://api.example.com/v1');
  assert.equal(validate('http://api.example.com'), '');
  assert.equal(validate('https://user:pass@example.com'), '');
  assert.equal(validate('https://api.example.com/v1?secret=1#frag'), 'https://api.example.com/v1');
});
test('JSON handler encoder round-trips hostile strings without breaking inline JavaScript context', () => {
  const html = read('index.html');
  const lines = html.split("\n").map(line => line.trim());
  const encoderLines = lines.filter(line => line.startsWith("const esc =") || line.startsWith("const jsArg="));
  assert.equal(encoderLines.length, 2, 'HTML and JavaScript context encoders are present');
  const encode = new Function(encoderLines.join("\n") + "\nreturn jsArg;")();
  const input = "O'Brian \" </script> <img src=x onerror=alert(1)> &\n";
  const encoded = encode(input);
  const decoded = encoded.replace(/&(quot|lt|gt|amp|#39);/g, (_, entity) => ({ quot: '"', lt: '<', gt: '>', amp: '&', '#39': "'" })[entity]);
  assert.equal(JSON.parse(decoded), input);
});


test('legacy SQLCipher databases migrate only through the existing biometric envelope and verified device-auth rewrap', () => {
  assert.match(unlockManager, /LEGACY_BIOMETRIC_ALIAS/);
  assert.match(unlockManager, /hasLegacyBiometricEnvelope/);
  assert.match(unlockManager, /prepareLegacyBiometricUnlockCipher/);
  assert.match(unlockManager, /finishLegacyBiometricUnlock/);
  assert.match(unlockManager, /prepareDeviceRewrapCipher/);
  assert.match(unlockManager, /commitLegacyMigration/);
  assert.match(plugin, /authenticateLegacyBiometric/);
  assert.match(plugin, /PmsUnlockManager\.hasLegacyBiometricEnvelope/);
  assert.match(plugin, /commitLegacyMigration\(getContext\(\)\)/);
  assert.match(plugin, /BIOMETRIC_STRONG/);
  assert.doesNotMatch(unlockManager, /PBKDF2|unlockWithPin|unlockWithRecovery/);
});



test('workspace write failures retain only allowlisted SQLCipher failure codes for diagnosis', () => {
  const plugin = read('android/templates/CapacitorPmsStoragePlugin.java');
  assert.ok(plugin.includes("workspaceWriteFailureCode(Throwable error)"));
  assert.ok(plugin.includes('saveStorageDiagnostic("workspace-write", "code=" + code)'));
  assert.ok(plugin.includes('call.reject("PMS workspace was not saved to SQLCipher (" + code + ").", code, e);'));
  const helperStart = plugin.indexOf('private static String workspaceWriteFailureCode');
  const helperEnd = plugin.indexOf('@PluginMethod public void saveWorkspace', helperStart);
  const helper = plugin.slice(helperStart, helperEnd);
  assert.ok(helper.includes("native_workspace_not_canonical"));
  assert.ok(helper.includes("workspace_write_readback_mismatch"));
});

test('legacy key migration cannot be bypassed by a concurrent unlock call', () => {
  const start = plugin.indexOf('public void ensureDatabaseUnlocked');
  const end = plugin.indexOf('private void authenticateLegacyBiometric', start);
  const method = plugin.slice(start, end);
  assert.ok(method.indexOf('if (databaseAuthInFlight)') < method.indexOf('if (PmsUnlockManager.isUnlocked())'));
});

test('native business and outbox writes require canonical workspace authority even if the web readiness promise is bypassed', async () => {
  const repository = await read('android/templates/LocalPmsRepository.java');
  assert.match(repository, /private static void requireCanonicalAuthority\(SQLiteDatabase db\)/);
  assert.match(repository, /SELECT state FROM pms_authority WHERE singleton=1/);
  assert.match(repository, /"canonical"\.equals\(authority\.getString\(0\)\)/);
  for (const signature of [
    'synchronized JSONObject transactBusinessChange',
    'synchronized JSONArray transactBusinessBatch',
    'synchronized JSONArray claimOutboxBatch',
    'synchronized JSONObject acknowledgeOutbox',
    'private boolean updateLeasedEvent'
  ]) {
    const start = repository.indexOf(signature);
    assert.ok(start >= 0, signature + ' exists');
    const next = repository.indexOf('\n  synchronized ', start + signature.length);
    const method = repository.slice(start, next < 0 ? repository.length : next);
    assert.match(method, /requireCanonicalAuthority\(db\)/, signature + ' checks canonical authority');
  }
});


test('auth-per-use AES-GCM AAD is applied only after BiometricPrompt authenticates the CryptoObject', () => {
  const methodBody = name => {
    const marker = name + '(';
    const start = unlockManager.indexOf(marker);
    assert.ok(start >= 0, name + ' exists');
    const next = unlockManager.indexOf('\n  static ', start + marker.length);
    return unlockManager.slice(start, next < 0 ? unlockManager.length : next);
  };
  for (const name of [
    'prepareLegacyBiometricUnlockCipher',
    'prepareDeviceRewrapCipher',
    'prepareSetupCipher',
    'prepareDeviceUnlockCipher'
  ]) {
    assert.doesNotMatch(methodBody(name), /updateAAD\s*\(/, name + ' must not advance the auth-gated cipher before prompting');
  }
  for (const [name, aadName] of [
    ['finishLegacyBiometricUnlock', 'LEGACY_BIOMETRIC_AAD'],
    ['saveDeviceEnvelope', 'AAD'],
    ['finishDeviceUnlock', 'AAD']
  ]) {
    const body = methodBody(name);
    assert.ok(body.includes('authenticatedCipher.updateAAD(' + aadName + '.getBytes(StandardCharsets.UTF_8))'), name + ' applies AAD after successful prompt');
    assert.ok(body.indexOf('authenticatedCipher.updateAAD') < body.indexOf('authenticatedCipher.doFinal'), name + ' applies AAD before finalization');
  }
});


test('Android OAuth metadata workflow validates public release identity without exposing signing secrets', () => {
  const workflow = read('.github/workflows/android-debug-apk.yml');
  assert.match(workflow, /Validate Aurelia Android OAuth metadata/);
  assert.match(workflow, /Validate Firebase project and canonical Android OAuth identity/);
  assert.match(workflow, /aurelia-production-763b7/);
  assert.ok(workflow.includes("com.aurelia.pms"));
  assert.match(workflow, /8e334d04fbd77f312b742f00231f66a82324922a/);
  assert.match(workflow, /client_type === 3/);
  assert.match(workflow, /client_type === 1/);
  assert.ok(!workflow.includes("secrets."));
  assert.doesNotMatch(workflow, /AURELIA_RELEASE_KEYSTORE|assembleDebug|assembleRelease|upload-artifact/);
});

test('Google Credential Manager cancellation, missing credentials and developer errors are distinct', () => {
  const plugin = read('android/templates/AureliaGoogleIdentityPlugin.java');
  assert.match(plugin, /GetCredentialCancellationException/);
  assert.match(plugin, /NoCredentialException/);
  assert.match(plugin, /GOOGLE_CREDENTIAL_CANCELLED/);
  assert.match(plugin, /GOOGLE_NO_CREDENTIAL/);
  assert.match(plugin, /GOOGLE_DEVELOPER_ERROR/);
  assert.match(plugin, /status == 10/);
  assert.match(plugin, /Google sign-in was cancelled/);
  assert.doesNotMatch(plugin, /cancelled or could not be authorized/);
  assert.doesNotMatch(plugin, /TYPE_USER_CANCELED|TYPE_NO_CREDENTIAL/);
});

test('Android launcher icon generation installs adaptive, round, monochrome and square store assets', () => {
  assert.match(patch, /mipmap-anydpi-v26/);
  assert.match(patch, /adaptiveDir, name \+ '\.xml'/);
  assert.match(patch, /ic_launcher_round/);
  assert.match(patch, /aurelia_launcher_monochrome/);
  assert.match(patch, /aurelia-play-store-512\.png/);
  assert.match(patch, /1A82C8/);
  assert.match(patch, /1CC8C0/);
  assert.match(patch, /<monochrome android:drawable/);
  assert.match(patch, /central 66dp safe zone/i);
});


test('Google identity failures log only sanitized exception classes and diagnostic codes', () => {
  const plugin = read('android/templates/AureliaGoogleIdentityPlugin.java');
  assert.match(plugin, /Firebase Google sign-in failed: " \+ code\);/);
  assert.match(plugin, /Google credential processing failed: " \+ code\);/);
  assert.ok(plugin.includes('Credential Manager sign-in failed: "\n                + exceptionType + " (" + safeType + "), diagnostic=" + diagnosticCode'));
  assert.doesNotMatch(plugin, /Log\.[ew]\([^;]+,\s*(?:failure|error)\)/);
  assert.doesNotMatch(plugin, /call\.reject\([^;]+,\s*(?:failure|error)\)/);
});



test('explicit database lock wipes the in-memory DEK even when repository close fails', () => {
  const start = plugin.indexOf('@PluginMethod public void lockDatabase(PluginCall call)');
  const end = plugin.indexOf('@PluginMethod public void initializeStorage(PluginCall call)', start);
  assert.ok(start >= 0 && end > start, 'lockDatabase method must exist');
  const block = plugin.slice(start, end);
  assert.ok(block.includes("finally {"));
  assert.ok(block.indexOf("finally {") < block.indexOf("PmsUnlockManager.lock()"));
  assert.ok(block.includes("repository = null"));
});



test('guest photo backups authenticate and migrate legacy plaintext before local or Drive export', () => {
  const localStart = patch.indexOf('private void copyPhotoToLocalBackup(String key)');
  const localEnd = patch.indexOf('private void backupAllPhotosToLocal()', localStart);
  const local = patch.slice(localStart, localEnd);
  assert.ok(local.indexOf('readPhoto(source, key);') < local.indexOf('byte[] sourceDigest = sha256(source);'));
  const readerStart = patch.indexOf('private byte[] readPrivatePhotoBytes(java.io.File file, String key)');
  const readerEnd = patch.indexOf('private void uploadPhotoToDrive(String key)', readerStart);
  const reader = patch.slice(readerStart, readerEnd);
  assert.ok(reader.indexOf('readPhoto(file, key);') < reader.indexOf('new java.io.FileInputStream(file)'));
  assert.ok(patch.includes('readPrivatePhotoBytes(source, key)'));
});

test('generated minimum Android version matches the device-credential Keystore requirement', () => {
  assert.match(unlockManager, /Build\.VERSION\.SDK_INT < Build\.VERSION_CODES\.R/);
  assert.match(patch, /configureCapacitorSdkVersions\(variablesSource, 36, 36, 30\)/);
  assert.ok(patch.includes('minSdkVersion\\s*=\\s*30'));
});



test('SQLCipher storage writes enforce database, row and outbox capacity with bounded acknowledged-event retention', () => {
  assert.match(repository, /MAX_DATABASE_BYTES\s*=\s*512L\s*\*\s*1024L\s*\*\s*1024L/);
  assert.match(repository, /ensureDatabaseCapacity\(db\)/);
  assert.match(repository, /MAX_DATABASE_WAL_BYTES/);
  assert.match(repository, /walBytes > MAX_DATABASE_WAL_BYTES/);
  assert.match(repository, /MAX_ENTITY_JSON_BYTES/);
  assert.match(repository, /MAX_BATCH_ENTITY_JSON_BYTES/);
  assert.match(repository, /MAX_OUTBOX_ACTIVE_ROWS/);
  assert.match(repository, /pruneAcknowledgedOutbox\(db\)/);
  assert.match(repository, /MAX_OUTBOX_PAYLOAD_BYTES/);
  assert.match(repository, /MAX_STORAGE_VALUE_BYTES/);
});

test('native storage list APIs fail safely before materializing unbounded result sets', () => {
  assert.match(repository, /MAX_STORAGE_LIST_ROWS/);
  assert.match(repository, /MAX_STORAGE_LIST_BYTES/);
  assert.match(repository, /SUM\(LENGTH\(/);
  assert.match(repository, /requireBoundedResultCount/);
});

test('SQLCipher SQLITE_FULL errors are recognized independently of Android framework exception package', () => {
  assert.match(plugin, /SQLiteFullException/);
  assert.match(plugin, /SQLITE_FULL|database or disk is full/i);
});
