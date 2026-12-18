import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const patchSource = fs.readFileSync(path.resolve('scripts/patch-android.js'), 'utf8');
const { FORBIDDEN_PERMISSIONS, stripForbiddenPermissions, disableManifestBackup, configureGroovyBuildTypeSigning, hardenGroovyReleaseBuild, configureCapacitorSdkVersions } = require('../scripts/android-manifest-security.cjs');

test('strips camera, broad storage, location and media permissions while preserving required entries', () => {
  const manifest = [
    '<manifest xmlns:android="http://schemas.android.com/apk/res/android">',
    '  <uses-permission android:name="android.permission.INTERNET" />',
    '  <uses-permission android:name="android.permission.CAMERA" />',
    "  <uses-permission android:name='android.permission.READ_EXTERNAL_STORAGE' />",
    '  <uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" />',
    '  <uses-permission android:name="android.permission.MANAGE_EXTERNAL_STORAGE" />',
    '  <uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />',
    '  <uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />',
    '  <uses-permission android:name="android.permission.ACCESS_BACKGROUND_LOCATION" />',
    '  <uses-permission android:name="android.permission.READ_MEDIA_IMAGES" />',
    '  <uses-permission android:name="android.permission.READ_MEDIA_VIDEO" />',
    '  <uses-permission android:name="android.permission.WRITE_SETTINGS" />',
    '  <uses-permission android:name="android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS" />',
    '  <uses-permission android:name="android.permission.PACKAGE_USAGE_STATS" />',
    '  <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />',
    '  <uses-permission android:name="android.permission.QUERY_ALL_PACKAGES" />',
    '  <uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM" />',
    '  <uses-permission android:name="android.permission.ACCESS_NOTIFICATION_POLICY" />',
    '  <application android:label="Aurelia PMS"></application>',
    '</manifest>'
  ].join('\n');

  const result = stripForbiddenPermissions(manifest);
  assert.match(result, /android\.permission\.INTERNET/);
  assert.match(result, /android:label="Aurelia PMS"/);
  for (const permission of FORBIDDEN_PERMISSIONS) {
    const escaped = permission.replaceAll('.', '\\.');
    assert.match(result, new RegExp('<uses-permission[^>]*android:name="' + escaped + '"[^>]*tools:node="remove"'));
    assert.equal(result.split('<uses-permission android:name="' + permission + '" tools:node="remove" />').length - 1, 1);
  }
  const normalizedResult = value => value.replace(/^\s+/gm, '');
  assert.equal(normalizedResult(stripForbiddenPermissions(result)), normalizedResult(result));
});

test('preserves CRLF manifest line endings', () => {
  const result = stripForbiddenPermissions([
    '<manifest xmlns:android="http://schemas.android.com/apk/res/android">',
    '  <uses-permission android:name="android.permission.CAMERA" />',
    '  <uses-permission android:name="android.permission.INTERNET" />',
    '</manifest>'
  ].join('\r\n'));
  assert.match(result, /\r\n/);
  assert.match(result, /android:name="android\.permission\.CAMERA" tools:node="remove"/);
  assert.match(result, /INTERNET/);
});

test('rejects non-string manifest input', () => {
  assert.throws(() => stripForbiddenPermissions(null), TypeError);
});

test('forces Android application backups off without duplicating the attribute', () => {
  const result = disableManifestBackup('<manifest><application android:allowBackup="true" android:label="Aurelia PMS"></application></manifest>');
  assert.match(result, /android:allowBackup="false"/);
  assert.equal((result.match(/android:allowBackup=/g) || []).length, 1);
  assert.match(result, /android:label="Aurelia PMS"/);
});

test('hardens Groovy release build with R8, resource shrinking and no debuggability', () => {
  const gradle = [
    'android {',
    '  buildTypes {',
    '    release {',
    '      minifyEnabled false',
    "      proguardFiles getDefaultProguardFile('proguard-android.txt'), 'proguard-rules.pro'",
    '    }',
    '  }',
    '}'
  ].join('\n');
  const result = hardenGroovyReleaseBuild(gradle);
  assert.match(result, /minifyEnabled true/);
  assert.match(result, /shrinkResources true/);
  assert.match(result, /debuggable false/);
  assert.match(result, /proguard-android-optimize\.txt/);
  assert.equal(hardenGroovyReleaseBuild(result), result);
});

test('production signer is bound only to release and R8 hardening remains inside release', () => {
  const gradle = [
    'android {',
    '  signingConfigs { }',
    '  buildTypes {',
    '    debug { signingConfig signingConfigs.debug }',
    '    release { signingConfig signingConfigs.debug }',
    '  }',
    '}'
  ].join('\n');
  const signed = configureGroovyBuildTypeSigning(gradle);
  const debugStart = signed.indexOf('debug {');
  const releaseStart = signed.indexOf('release {');
  assert.ok(debugStart >= 0 && releaseStart > debugStart);
  const debugBlock = signed.slice(debugStart, releaseStart);
  assert.ok(debugBlock.includes('signingConfig signingConfigs.debug'));
  assert.ok(!debugBlock.includes('signingConfig signingConfigs.aureliaRelease'));
  assert.match(signed.slice(releaseStart), /signingConfig signingConfigs\.aureliaRelease/);
  const hardened = hardenGroovyReleaseBuild(signed);
  const releaseEnd = hardened.indexOf('\n  }', releaseStart);
  const releaseBlock = hardened.slice(releaseStart, releaseEnd);
  assert.ok(releaseBlock.includes('minifyEnabled true'));
  assert.ok(releaseBlock.includes('shrinkResources true'));
  assert.ok(releaseBlock.includes('debuggable false'));
  assert.ok(releaseBlock.includes('proguard-rules.pro'));
  assert.doesNotMatch(hardened.slice(hardened.indexOf('buildTypes {'), releaseStart), /minifyEnabled|shrinkResources|debuggable/);
});

test('fails closed if release build configuration cannot be found', () => {
  assert.throws(() => hardenGroovyReleaseBuild('android { }'), /release buildType block was not found/);
});

test('native patch wires manifest policy, R8 rules and release WebView debugging guard', () => {
  assert.match(patchSource, /stripForbiddenPermissions\(manifest\)/);
  assert.match(patchSource, /disableManifestBackup\(manifest\)/);
  assert.match(patchSource, /hardenGroovyReleaseBuild\(gradle\)/);
  assert.match(patchSource, /proguard-rules\.pro/);
  assert.match(patchSource, /ApplicationInfo\.FLAG_DEBUGGABLE/);
  assert.match(patchSource, /import android\.os\.Build/);
  assert.doesNotMatch(patchSource, /BuildConfig\.DEBUG/);
});


test('Bluetooth printing declares only paired-device connection permission and no scan/location access', () => {
  assert.match(patchSource, /android\.permission\.BLUETOOTH_CONNECT/);
  assert.ok(patchSource.includes('android.permission.BLUETOOTH" android:maxSdkVersion="30"'));
  assert.match(patchSource, /registerPlugin\(BluetoothPrinterPlugin\.class\)/);
  assert.match(patchSource, /BluetoothPrinterPlugin\.java/);
  assert.doesNotMatch(patchSource, /BLUETOOTH_SCAN|BLUETOOTH_ADVERTISE|ACCESS_FINE_LOCATION|ACCESS_COARSE_LOCATION/);
});

 
test('pins minimum SDK to Android 11 and compile/target SDK to API 36', () => {
  const source = [
    'ext {',
    '    minSdkVersion = 23',
    '    compileSdkVersion = 35',
    '    targetSdkVersion = 35',
    '}',
  ].join('\n');
  const configured = configureCapacitorSdkVersions(source, 36, 36, 30);
  assert.match(configured, /minSdkVersion = 30/);
  assert.match(configured, /compileSdkVersion = 36/);
  assert.match(configured, /targetSdkVersion = 36/);
  assert.equal(configureCapacitorSdkVersions(configured, 36, 36, 30), configured);
  assert.throws(() => configureCapacitorSdkVersions(source, 29, 36, 30), error => error.message.includes('Android 11+'));
  assert.throws(() => configureCapacitorSdkVersions(source, 36, 36, 29), error => error.message.includes('Android 11+'));
});

test('fails closed when the generated Capacitor SDK variables are missing or ambiguous', () => {
  assert.throws(() => configureCapacitorSdkVersions(['ext {', ' minSdkVersion = 23', ' compileSdkVersion = 35', '}'].join('\n'), 36, 36), /targetSdkVersion/);
  assert.throws(() => configureCapacitorSdkVersions(['ext {', ' minSdkVersion = 23', ' compileSdkVersion = 35', ' compileSdkVersion = 34', ' targetSdkVersion = 35', '}'].join(String.fromCharCode(10)), 36, 36), /exactly one compileSdkVersion/);
});

test('Android project generation applies minSdk 30 and API 36 compile/target SDK values', () => {
  assert.match(patchSource, /configureCapacitorSdkVersions\(variablesSource, 36, 36, 30\)/);
  assert.ok(patchSource.includes('minSdkVersion\\s*=\\s*30'));
  assert.ok(patchSource.includes('compileSdkVersion\\s*=\\s*36'));
  assert.ok(patchSource.includes('targetSdkVersion\\s*=\\s*36'));
  assert.ok(patchSource.includes('appBuildGradlePath'));
  assert.ok(patchSource.includes('minSdkVersion\\s+rootProject\\.ext\\.minSdkVersion'));
});
