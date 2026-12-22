const fs = require('fs');
const path = require('path');
const { stripForbiddenPermissions, disableManifestBackup, configureGroovyBuildTypeSigning, hardenGroovyReleaseBuild, configureCapacitorSdkVersions } = require('./android-manifest-security.cjs');

const androidDir = path.join(__dirname, '..', 'android');
const appDir = path.join(androidDir, 'app', 'src', 'main');
const appModuleDir = path.join(androidDir, 'app');
const googleServicesSource = path.join(__dirname, '..', 'google-services.json');
const googleServicesTarget = path.join(appModuleDir, 'google-services.json');
if (!fs.existsSync(googleServicesSource)) throw new Error('Firebase Google services configuration is required for Google Mode.');
const googleServices = JSON.parse(fs.readFileSync(googleServicesSource, 'utf8'));
const firebaseAndroidApp = googleServices?.client?.find(client =>
  client.client_info?.android_client_info?.package_name === 'com.aurelia.pms');
const firebaseOauthClients = firebaseAndroidApp?.oauth_client || [];
const hasWebOauth = firebaseOauthClients.some(client => client.client_type === 3);
const hasCanonicalAndroidOauth = firebaseOauthClients.some(client =>
  client.client_type === 1 &&
  client.android_info?.package_name === 'com.aurelia.pms' &&
  String(client.android_info?.certificate_hash || '').replace(/:/g, '').toLowerCase() ===
    '8e334d04fbd77f312b742f00231f66a82324922a');
if (googleServices?.project_info?.project_id !== 'aurelia-production-763b7' ||
    !firebaseAndroidApp || !hasWebOauth || !hasCanonicalAndroidOauth) {
  throw new Error('Firebase configuration must target Aurelia Production and include com.aurelia.pms Web OAuth plus the canonical Android signing certificate.');
}
fs.copyFileSync(googleServicesSource, googleServicesTarget);
const manifestPath = path.join(appDir, 'AndroidManifest.xml');
if (!fs.existsSync(manifestPath)) throw new Error('AndroidManifest.xml not found; run npx cap add android first.');

let manifest = fs.readFileSync(manifestPath, 'utf8');
if (!manifest.includes('android.permission.INTERNET')) {
  manifest = manifest.replace('<manifest', '<manifest\n    xmlns:tools="http://schemas.android.com/tools"');
  manifest = manifest.replace(/<application\b/, '    <uses-permission android:name="android.permission.INTERNET" />\n    <application');
}
// Use Android Photo Picker and Storage Access Framework; remove broad permissions.
manifest = stripForbiddenPermissions(manifest);
// Direct Bluetooth printing connects to already-paired Classic SPP devices only.
// No discovery, scan, advertising or location permission is requested.
const bluetoothPermissions = [
  '<uses-permission android:name="android.permission.BLUETOOTH" android:maxSdkVersion="30" />',
  '<uses-permission android:name="android.permission.BLUETOOTH_CONNECT" />'
];
for (const declaration of bluetoothPermissions) {
  const permissionName = declaration.match(/android:name="([^"]+)"/)[1];
  if (!manifest.includes('android:name="' + permissionName + '"')) {
    manifest = manifest.replace(/<application\b/, declaration + '\n    <application');
  }
}
manifest = disableManifestBackup(manifest);
// PayBridge is the authenticated IPC boundary to the separate Aurelia Gateway app.
// Discover only its exact package and require its signature-level bind permission.
if (!manifest.includes('android:name="com.aurelia.paybridge"')) {
  if (!manifest.includes('<queries>')) {
    manifest = manifest.replace(/<manifest\b[^>]*>/, match => match + '\n    <queries><package android:name="com.aurelia.paybridge" /></queries>');
  } else {
    manifest = manifest.replace('</queries>', '        <package android:name="com.aurelia.paybridge" />\n    </queries>');
  }
}
if (!manifest.includes('com.aurelia.paybridge.permission.BIND_PAY_BRIDGE')) {
  manifest = manifest.replace(/<application\b/, '    <uses-permission android:name="com.aurelia.paybridge.permission.BIND_PAY_BRIDGE" />\n    <application');
}
manifest = manifest.replace(/<queries>\s*<\/queries>/g, '');
fs.writeFileSync(manifestPath, manifest);


const { execFileSync } = require('child_process');
const iconSvg = path.join(__dirname, '..', 'assets', 'aurelia-icon.svg');
const resDir = path.join(appDir, 'res');
if (!manifest.includes('androidx.core.content.FileProvider')) {
  const provider = '    <provider android:name="androidx.core.content.FileProvider" ' +
    'android:authorities="${applicationId}.fileprovider" android:exported="false" ' +
    'android:grantUriPermissions="true"><meta-data ' +
    'android:name="android.support.FILE_PROVIDER_PATHS" ' +
    'android:resource="@xml/aurelia_file_paths" /></provider>';
  if (!manifest.includes('</application>')) {
    throw new Error('Android manifest is missing its application closing tag.');
  }
  manifest = manifest.replace('</application>', provider + '\n</application>');
}
fs.mkdirSync(path.join(resDir, 'xml'), { recursive: true });
fs.writeFileSync(path.join(resDir, 'xml', 'aurelia_file_paths.xml'),
  '<?xml version="1.0" encoding="utf-8"?>' +
  '<paths xmlns:android="http://schemas.android.com/apk/res/android">' +
  '<cache-path name="shared" path="shared/" /></paths>');
fs.writeFileSync(manifestPath, manifest);

if (fs.existsSync(iconSvg)) {
  const densities = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
  for (const [density, size] of Object.entries(densities)) {
    const dir = path.join(resDir, 'mipmap-' + density);
    fs.mkdirSync(dir, { recursive: true });
    for (const name of ['ic_launcher', 'ic_launcher_round']) {
      const target = path.join(dir, name + '.png');
      execFileSync(process.execPath, ['-e',
        'const sharp=require("sharp"); sharp(process.argv[1]).resize(+process.argv[3],+process.argv[3]).png().toFile(process.argv[2]).then(()=>{}).catch(e=>{console.error(e);process.exit(1)})',
        iconSvg, target, String(size)]);
    }
  }

  // Adaptive icons use a 108dp viewport; keep the complete glyph inside the
  // central 66dp safe zone so Android launcher masks cannot clip the A or dot.
  const drawableDir = path.join(resDir, 'drawable');
  const adaptiveDir = path.join(resDir, 'mipmap-anydpi-v26');
  const themedDir = path.join(resDir, 'mipmap-anydpi-v33');
  const valuesDir = path.join(resDir, 'values');
  for (const dir of [drawableDir, adaptiveDir, themedDir, valuesDir]) fs.mkdirSync(dir, { recursive: true });

  fs.writeFileSync(path.join(drawableDir, 'aurelia_launcher_background.xml'),
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">' +
    '<gradient android:type="linear" android:angle="135" android:startColor="#1A82C8" android:endColor="#1CC8C0" />' +
    '</shape>');

  const foreground = '<?xml version="1.0" encoding="utf-8"?>' +
    '<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="108dp" android:height="108dp" android:viewportWidth="108" android:viewportHeight="108">' +
    '<path android:pathData="M24,78 L50,26 L76,78" android:fillColor="@android:color/transparent" android:strokeColor="#FFFFFFFF" android:strokeWidth="9" android:strokeLineCap="round" android:strokeLineJoin="round" />' +
    '<path android:pathData="M50,65 m-5.5,0 a5.5,5.5 0,1 0,11 0 a5.5,5.5 0,1 0,-11 0" android:fillColor="#FFFFFFFF" />' +
    '</vector>';
  const monochrome = '<?xml version="1.0" encoding="utf-8"?>' +
    '<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="108dp" android:height="108dp" android:viewportWidth="108" android:viewportHeight="108">' +
    '<path android:pathData="M24,78 L50,26 L76,78" android:fillColor="@android:color/transparent" android:strokeColor="#FF000000" android:strokeWidth="9" android:strokeLineCap="round" android:strokeLineJoin="round" />' +
    '<path android:pathData="M50,65 m-5.5,0 a5.5,5.5 0,1 0,11 0 a5.5,5.5 0,1 0,-11 0" android:fillColor="#FF000000" />' +
    '</vector>';
  fs.writeFileSync(path.join(drawableDir, 'aurelia_launcher_foreground.xml'), foreground);
  fs.writeFileSync(path.join(drawableDir, 'aurelia_launcher_monochrome.xml'), monochrome);

  const adaptive = (includeMonochrome) =>
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">' +
    '<background android:drawable="@drawable/aurelia_launcher_background" />' +
    '<foreground android:drawable="@drawable/aurelia_launcher_foreground" />' +
    (includeMonochrome ? '<monochrome android:drawable="@drawable/aurelia_launcher_monochrome" />' : '') +
    '</adaptive-icon>';
  for (const name of ['ic_launcher', 'ic_launcher_round']) {
    fs.writeFileSync(path.join(adaptiveDir, name + '.xml'), adaptive(false));
    fs.writeFileSync(path.join(themedDir, name + '.xml'), adaptive(true));
  }

  const storePng = path.join(__dirname, '..', 'assets', 'aurelia-play-store-512.png');
  execFileSync(process.execPath, ['-e',
    'const sharp=require("sharp"); sharp(process.argv[1]).resize(512,512).png().toFile(process.argv[2]).then(()=>{}).catch(e=>{console.error(e);process.exit(1)})',
    iconSvg, storePng]);
  console.log('Generated Aurelia adaptive, round, themed monochrome and 512px Play Store icons.');
}

const javaDir = path.join(appDir, 'java', 'com', 'aurelia', 'pms');
fs.mkdirSync(javaDir, { recursive: true });

const appGradleGroovy = path.join(appModuleDir, 'build.gradle');
const appGradleKts = path.join(appModuleDir, 'build.gradle.kts');
if (fs.existsSync(appGradleGroovy)) {
  let gradle = fs.readFileSync(appGradleGroovy, 'utf8');
  const performanceDependencies = [
    "implementation 'androidx.metrics:metrics-performance:1.0.0'",
    "debugImplementation 'com.squareup.leakcanary:leakcanary-android:2.14'",
  ];
  const dependencyBlockStart = gradle.indexOf('dependencies {');
  if (dependencyBlockStart < 0) throw new Error('Android app Gradle dependencies block is missing.');
  let dependencyInsertAt = dependencyBlockStart + 'dependencies {'.length;
  for (const dependency of performanceDependencies) {
    if (!gradle.includes(dependency)) {
      gradle = gradle.slice(0, dependencyInsertAt) + "\n    " + dependency + gradle.slice(dependencyInsertAt);
      dependencyInsertAt += dependency.length + 5;
    }
  }
  const releaseSigningRequired = process.env.AURELIA_RELEASE_SIGNING_REQUIRED === 'true';
  if (releaseSigningRequired) {
    const requiredSigningEnv = ['AURELIA_RELEASE_KEYSTORE_PATH', 'AURELIA_RELEASE_KEYSTORE_PASSWORD', 'AURELIA_RELEASE_KEY_ALIAS', 'AURELIA_RELEASE_KEY_PASSWORD'];
    for (const name of requiredSigningEnv) {
      if (!process.env[name]) throw new Error(`Protected APK signing requires ${name}.`);
    }
    if (!fs.existsSync(process.env.AURELIA_RELEASE_KEYSTORE_PATH)) {
      throw new Error('Configured Aurelia release keystore file is missing.');
    }
    const signingDsl = `
    signingConfigs {
        aureliaRelease {
            storeFile file(System.getenv('AURELIA_RELEASE_KEYSTORE_PATH'))
            storeType 'PKCS12'
            storePassword System.getenv('AURELIA_RELEASE_KEYSTORE_PASSWORD')
            keyAlias System.getenv('AURELIA_RELEASE_KEY_ALIAS')
            keyPassword System.getenv('AURELIA_RELEASE_KEY_PASSWORD')
        }
    }
`;
    if (!gradle.includes('signingConfigs {') || !gradle.includes('aureliaRelease')) {
      gradle = gradle.replace(/android\s*\{/, match => match + signingDsl);
    }
    gradle = configureGroovyBuildTypeSigning(gradle);
    if (!gradle.includes('signingConfig signingConfigs.aureliaRelease')) {
      throw new Error('Could not safely configure the Android release variant with the canonical Aurelia release signer.');
    }
  }
  if (!gradle.includes('net.zetetic:sqlcipher-android:')) {
    gradle = gradle.replace(/dependencies\s*\{/, match =>
      match + "\n    implementation 'net.zetetic:sqlcipher-android:4.20.0@aar'");
  }
  if (!gradle.includes('androidx.sqlite:sqlite:')) {
    gradle = gradle.replace(/dependencies\s*\{/, match =>
      match + "\n    implementation 'androidx.sqlite:sqlite:2.7.0'");
  }
  if (!gradle.includes('com.google.crypto.tink:tink-android:')) {
    gradle = gradle.replace(/dependencies\s*\{/, match =>
      match + "\n    implementation 'com.google.crypto.tink:tink-android:1.24.0'");
  }
  if (!gradle.includes('com.google.android.gms:play-services-auth-blockstore:16.4.0')) {
    gradle = gradle.replace(/dependencies\s*\{/, match =>
      match + "\n    implementation 'com.google.android.gms:play-services-auth-blockstore:16.4.0'");
  }
  if (!gradle.includes('androidx.biometric:biometric:')) {
    gradle = gradle.replace(/dependencies\s*\{/, match =>
      match + "\n    implementation 'androidx.biometric:biometric:1.1.0'");
  }
  if (!gradle.includes('com.google.firebase:firebase-bom:')) {
    gradle = gradle.replace(/dependencies\s*\{/, match => match +
      "\n    implementation platform('com.google.firebase:firebase-bom:34.19.0')" +
      "\n    implementation 'com.google.firebase:firebase-auth'" +
      "\n    implementation 'androidx.credentials:credentials:1.5.0'" +
      "\n    implementation 'androidx.credentials:credentials-play-services-auth:1.5.0'" +
      "\n    implementation 'com.google.android.libraries.identity.googleid:googleid:1.1.1'" +
      "");
  }
  if (!gradle.includes("com.google.gms.google-services")) {
    gradle += "\napply plugin: 'com.google.gms.google-services'\n";
  }
  if (!gradle.includes('net.zetetic:sqlcipher-android:4.20.0@aar') ||
      !gradle.includes('androidx.sqlite:sqlite:2.7.0') ||
      !gradle.includes('androidx.biometric:biometric:1.1.0') ||
      !gradle.includes('com.google.crypto.tink:tink-android:1.24.0') ||
      !gradle.includes('com.google.android.gms:play-services-auth-blockstore:16.4.0') ||
      !gradle.includes("com.google.firebase:firebase-auth") ||
      !gradle.includes("androidx.credentials:credentials:1.5.0") ||
      !gradle.includes("com.google.android.libraries.identity.googleid:googleid:1.1.1") ||
      !gradle.includes("com.google.gms.google-services")) {
    throw new Error('Required SQLCipher and biometric Android dependencies could not be installed into the generated Gradle project.');
  }
  if (!gradle.includes('com.google.mlkit:text-recognition:')) {
    gradle = gradle.replace(/dependencies\s*\{/, match => match + "\n    implementation 'com.google.mlkit:text-recognition:16.0.1'");
  }
  gradle = hardenGroovyReleaseBuild(gradle);
  fs.writeFileSync(appGradleGroovy, gradle);
} else if (fs.existsSync(appGradleKts)) {
  throw new Error('Kotlin DSL Android app builds require an explicit reviewed R8 configuration; refusing an unhardened release build.');
} else {
  throw new Error('Android app Gradle build file was not found.');
}

// SQLCipher 4.20.0 requires compileSdk 36. AGP 8.9.1 is the minimum
// supported Android Gradle Plugin for API 36; Gradle 8.11.1 is its minimum wrapper.
const rootBuildGradle = path.join(androidDir, 'build.gradle');
if (!fs.existsSync(rootBuildGradle)) throw new Error('Android root Gradle build file was not found.');
let rootGradle = fs.readFileSync(rootBuildGradle, 'utf8');
if (!rootGradle.includes('com.google.gms:google-services:4.4.4')) {
  const buildscriptDeps = /(buildscript\s*\{[\s\S]*?dependencies\s*\{)/;
  if (buildscriptDeps.test(rootGradle)) {
    rootGradle = rootGradle.replace(buildscriptDeps, "$1\n        classpath 'com.google.gms:google-services:4.4.4'");
  } else {
    throw new Error('Could not safely add the Google Services Gradle plugin to the Android root build.');
  }
}
fs.writeFileSync(rootBuildGradle, rootGradle);

const agpFiles = [
  path.join(androidDir, 'build.gradle'),
  path.join(androidDir, 'settings.gradle'),
  path.join(androidDir, 'gradle', 'libs.versions.toml')
];
let agpPinned = false;
for (const file of agpFiles) {
  if (!fs.existsSync(file)) continue;
  let source = fs.readFileSync(file, 'utf8');
  const before = source;
  source = source
    .replace(/com\.android\.tools\.build:gradle:[0-9.]+/g, 'com.android.tools.build:gradle:8.9.1')
    .replace(/(id\s+['"]com\.android\.(?:application|library)['"]\s+version\s+['"])[0-9.]+(['"])/g, (_match, prefix, suffix) => prefix + '8.9.1' + suffix)
    .replace(/(agp\s*=\s*['"])[0-9.]+(['"])/g, (_match, prefix, suffix) => prefix + '8.9.1' + suffix);
  if (source !== before) fs.writeFileSync(file, source);
  if (source.includes('com.android.tools.build:gradle:8.9.1') ||
      /com\.android\.(?:application|library)['"]\s+version\s+['"]8\.9\.1/.test(source) ||
      /agp\s*=\s*['"]8\.9\.1/.test(source)) agpPinned = true;
}
if (!agpPinned) throw new Error('Android Gradle Plugin 8.9.1 could not be pinned for API 36.');

const variablesGradle = path.join(androidDir, 'variables.gradle');
if (!fs.existsSync(variablesGradle)) throw new Error('Capacitor variables.gradle was not found.');
let variablesSource = fs.readFileSync(variablesGradle, 'utf8');
variablesSource = configureCapacitorSdkVersions(variablesSource, 36, 36, 30);
if (!/^\s*minSdkVersion\s*=\s*30\s*$/m.test(variablesSource) ||
    !/^\s*compileSdkVersion\s*=\s*36\s*$/m.test(variablesSource) ||
    !/^\s*targetSdkVersion\s*=\s*36\s*$/m.test(variablesSource)) {
  throw new Error('Android minSdkVersion 30 (Android 11), compileSdkVersion 36 and targetSdkVersion 36 could not be configured exactly.');
}
fs.writeFileSync(variablesGradle, variablesSource);

const appBuildGradlePath = path.join(androidDir, 'app', 'build.gradle');
if (!fs.existsSync(appBuildGradlePath)) {
  throw new Error('Generated android/app/build.gradle is missing; Android minimum SDK could not be enforced.');
}
const appBuildGradle = fs.readFileSync(appBuildGradlePath, 'utf8');
if (!/minSdkVersion\s+rootProject\.ext\.minSdkVersion/.test(appBuildGradle)) {
  throw new Error('Generated android/app/build.gradle must consume rootProject.ext.minSdkVersion so Android 11+ is enforced.');
}

const wrapperProperties = path.join(androidDir, 'gradle', 'wrapper', 'gradle-wrapper.properties');
if (!fs.existsSync(wrapperProperties)) throw new Error('Gradle wrapper properties were not found.');
let wrapperSource = fs.readFileSync(wrapperProperties, 'utf8');
wrapperSource = wrapperSource.replace(/gradle-[0-9.]+-(?:all|bin)\.zip/, 'gradle-8.11.1-all.zip');
if (!wrapperSource.includes('gradle-8.11.1-all.zip')) throw new Error('Gradle 8.11.1 wrapper could not be configured.');
fs.writeFileSync(wrapperProperties, wrapperSource);

const proguardRules = [
  '# Preserve the JavaScript bridge entry points exposed to the WebView.',
  '-keepattributes *Annotation*',
  '-keepclassmembers class * {',
  '    @android.webkit.JavascriptInterface <methods>;',
  '}',
  '-keep class com.aurelia.pms.MainActivity { *; }',
  '-keep class com.aurelia.pms.MainActivity$AureliaBridge { *; }',
  '-keep class com.aurelia.pms.CapacitorPmsStoragePlugin { *; }',
  '-keep class com.aurelia.pms.LocalPmsRepository { *; }',
  '-keep class com.aurelia.pms.PmsDatabaseKeyManager { *; }',
  '-keep class com.aurelia.pms.PmsUnlockManager { *; }',
  '-keep class com.aurelia.pms.PmsBackupKeyManager { *; }',
  '-keep class com.aurelia.pms.PmsPortableBackupKeyManager { *; }',
  '-keep class com.aurelia.pms.PmsBackupRestoreManager { *; }',
  '-keep class com.aurelia.pms.PmsBackupService { *; }',
  '-keep class com.aurelia.pms.AureliaNativeActionsPlugin { *; }',
  '-keep class com.aurelia.pms.PayBridgeClient { *; }',
  '-keep class com.aurelia.pms.PayBridgeProtocol { *; }',
  '-keep class com.aurelia.pms.AureliaPayBridgePlugin { *; }',
  '-keep class com.aurelia.pms.AureliaGoogleIdentityPlugin { *; }',
  '-keep class com.aurelia.pms.BluetoothPrinterPlugin { *; }',
  '-keep class com.aurelia.pms.PmsPerformanceMonitor { *; }',
  '-keep class net.zetetic.database.** { *; }',
  ''
].join('\n');
fs.writeFileSync(path.join(appModuleDir, 'proguard-rules.pro'), proguardRules);

const nativeTemplates = [
  'PmsBackupArchive.java',
  'PmsBackupKeyManager.java',
  'PmsPortableBackupKeyManager.java',
  'PmsBackupRestoreManager.java',
  'PmsBackupService.java',
  'PmsDatabaseKeyManager.java',
  'PmsUnlockManager.java',
  'AureliaNativeActionsPlugin.java',
  'LocalPmsRepository.java',
  'CapacitorPmsStoragePlugin.java',
  'StorageSerializationException.java',
  'AureliaGoogleIdentityPlugin.java',
  'PayBridgeProtocol.java',
  'PayBridgeClient.java',
  'AureliaPayBridgePlugin.java',
  'BluetoothPrinterPlugin.java',
  'PmsPerformanceMonitor.java',
];
for (const templateName of nativeTemplates) {
  const source = path.join(androidDir, 'templates', templateName);
  if (!fs.existsSync(source)) throw new Error('Required Aurelia PMS native template is missing: ' + templateName);
  fs.copyFileSync(source, path.join(javaDir, templateName));
}

const javaPath = path.join(javaDir, 'MainActivity.java');
const java = String.raw`
package com.aurelia.pms;

import android.content.Intent;
import android.app.AlertDialog;
import android.widget.ImageView;
import android.view.ViewGroup;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.net.Uri;
import android.os.Bundle;
import android.os.Build;
import android.provider.DocumentsContract;
import android.database.Cursor;
import android.util.Base64;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.latin.TextRecognizerOptions;
import android.webkit.WebView;
import android.os.StrictMode;
import androidx.metrics.performance.JankStats;
import org.json.JSONObject;
import com.getcapacitor.BridgeActivity;
import java.io.OutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends BridgeActivity {
  private static final int PICK_BACKUP_FOLDER = 7101;
  private static final int PICK_BACKUP_FILE = 7103;
  private static final int CREATE_BACKUP_FILE = 7102;
  private static final int PICK_GUEST_PHOTO = 7104;
  private static final int MAX_GUEST_PHOTO_BYTES = 20 * 1024 * 1024;
  private static final long MAX_GUEST_PHOTO_PIXELS = 8L * 1024L * 1024L;
  private static final long PHOTO_THUMBNAIL_CACHE_MAX_BYTES = 8L * 1024L * 1024L;
  private static final int MAX_ID_SCAN_BYTES = 12 * 1024 * 1024;
  private static final int MAX_ID_SCAN_BASE64_CHARS = 16 * 1024 * 1024;
  private static final long MAX_ID_SCAN_PIXELS = 16L * 1024L * 1024L;
  private static final int MAX_ID_SCAN_DIMENSION = 8192;
  private String folderRequestId = "";
  private String restoreRequestId = "";
  private Uri pendingRestoreUri = null;
  private String pendingFileRequestId = "";
  private byte[] pendingBytes = new byte[0];
  private boolean pendingIsBackup = false;
  private String pendingPhotoPickRequestId = "";
  private String pendingPhotoPickKey = "";
  private boolean photoPreviewOpen = false;
  private SharedPreferences prefs;
  private final ExecutorService backupExecutor = Executors.newSingleThreadExecutor();
  private final ExecutorService photoExecutor = Executors.newSingleThreadExecutor();
  private JankStats jankStats;

  @Override public void onCreate(Bundle savedInstanceState) {
    registerPlugin(CapacitorPmsStoragePlugin.class);
    registerPlugin(AureliaNativeActionsPlugin.class);
    registerPlugin(AureliaPayBridgePlugin.class);
    registerPlugin(AureliaGoogleIdentityPlugin.class);
    registerPlugin(BluetoothPrinterPlugin.class);
    super.onCreate(savedInstanceState);
    if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) == 0) WebView.setWebContentsDebuggingEnabled(false);
    if (bridge != null && bridge.getWebView() != null) {
      android.webkit.WebSettings appSettings = bridge.getWebView().getSettings();
      appSettings.setMixedContentMode(android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW);
      appSettings.setAllowFileAccessFromFileURLs(false);
      appSettings.setAllowUniversalAccessFromFileURLs(false);
      if (Build.VERSION.SDK_INT >= 26) appSettings.setSafeBrowsingEnabled(true);
    }
    prefs = getSharedPreferences("aurelia_storage", MODE_PRIVATE);
    PmsPerformanceMonitor.initialize(this);
    if ((getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
      StrictMode.setThreadPolicy(new StrictMode.ThreadPolicy.Builder().detectAll().penaltyLog().build());
      StrictMode.setVmPolicy(new StrictMode.VmPolicy.Builder().detectAll().penaltyLog().build());
    }
    try {
      jankStats = JankStats.createAndTrack(getWindow(), frameData -> {
        if (frameData.isJank()) PmsPerformanceMonitor.record(MainActivity.this, "ui_jank", frameData.getFrameDurationUiNanos() / 1000000L);
      });
    } catch (Exception monitorError) {
      android.util.Log.w("AureliaPerformance", "JankStats could not start.", monitorError);
    }
  }

  @Override public void onTrimMemory(int level) {
    super.onTrimMemory(level);
    PmsPerformanceMonitor.record(this, "memory_trim", Math.max(0, level));
    if (level >= android.content.ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN) {
      PmsPerformanceMonitor.persist(this);
      clearPhotoThumbnailCache();
    }
  }

  private void js(String script) {
    runOnUiThread(() -> {
      if (bridge != null && bridge.getWebView() != null) bridge.getWebView().evaluateJavascript(script, null);
    });
  }
  private static String q(String value) { return JSONObject.quote(value == null ? "" : value); }
  private void folderResult(String id, boolean ok, String message) {
    js("window.aureliaNativeBackupFolderResult && window.aureliaNativeBackupFolderResult(" + q(id) + "," + ok + "," + q(message) + ")");
  }
  private void backupResult(String id, boolean ok, String error) {
    backupResult(id, ok, error, "");
  }
  private void backupResult(String id, boolean ok, String error, String fileName) {
    if (ok) prefs.edit().putBoolean("drive_storage_full", false).apply();
    else if (error != null && error.startsWith("DRIVE_STORAGE_FULL:")) prefs.edit().putBoolean("drive_storage_full", true).apply();
    js("window.aureliaNativeDeviceBackupResult && window.aureliaNativeDeviceBackupResult(" + q(id) + "," + ok + "," + q(error) + "," + q(fileName) + ")");
  }
  private void recoveryResult(String id, boolean ok, String message, String fileName) {
    js("window.aureliaNativeEncryptedRestoreResult && window.aureliaNativeEncryptedRestoreResult(" + q(id) + "," + ok + "," + q(message) + "," + q(fileName) + ")");
  }
  private static String sha256(byte[] bytes) throws Exception {
    byte[] digest = MessageDigest.getInstance("SHA-256").digest(bytes);
    StringBuilder out = new StringBuilder();
    for (byte b : digest) out.append(String.format(java.util.Locale.ROOT, "%02x", b & 0xff));
    return out.toString();
  }
  private byte[] readDocument(Uri uri) throws Exception {
    try (InputStream in = getContentResolver().openInputStream(uri);
         java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream()) {
      if (in == null) throw new IllegalStateException("Could not read saved backup for verification");
      byte[] buffer = new byte[16384]; int count;
      while ((count = in.read(buffer)) != -1) out.write(buffer, 0, count);
      return out.toByteArray();
    }
  }
  private void writeDocument(Uri uri, byte[] bytes) throws Exception {
    try (OutputStream out = getContentResolver().openOutputStream(uri, "wt")) {
      if (out == null) throw new IllegalStateException("Could not open backup destination");
      out.write(bytes); out.flush();
    }
  }
  private static final class BackupCandidate {
    final Uri uri;
    final long modified;
    final boolean valid;
    final boolean protectedNew;
    BackupCandidate(Uri uri, long modified, boolean valid, boolean protectedNew) {
      this.uri = uri; this.modified = modified; this.valid = valid; this.protectedNew = protectedNew;
    }
  }

  private boolean isManagedBackupName(String name) {
    return name != null && name.matches("^aurelia-backup-.*\\.json$");
  }

  private boolean isStructurallyValidBackup(byte[] bytes) {
    try {
      JSONObject backup = new JSONObject(new String(bytes, StandardCharsets.UTF_8));
      JSONObject data = backup.optJSONObject("data");
      if (backup.optInt("v", -1) != 4 || data == null
          || data.optJSONArray("rooms") == null || data.optJSONArray("b") == null
          || data.optJSONObject("set") == null) return false;
      JSONObject archive = backup.optJSONObject("photoArchive");
      if (archive != null) {
        java.util.Iterator<String> keys = archive.keys();
        while (keys.hasNext()) {
          String key = keys.next();
          String value = archive.optString(key, "");
          if (key.isEmpty() || !value.matches("(?i)^data:image/.*")) return false;
        }
      }
      JSONObject integrity = backup.optJSONObject("integrity");
      if (integrity != null) {
        if (!"SHA-256".equals(integrity.optString("algorithm", ""))
            || !integrity.optString("digest", "").matches("(?i)^[a-f0-9]{64}$")) return false;
      }
      return true;
    } catch (Exception invalid) {
      return false;
    }
  }

  /**
   * Retain the three newest structurally valid managed backups. The just-written,
   * read-back-verified backup is pinned so provider timestamp quirks cannot evict it.
   * Only Aurelia backup JSON files are eligible; unrelated files are never touched.
   */
  private void pruneBackupFilesToRetention(Uri root, Uri protectedNew, int maximum) throws Exception {
    Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(
        root, DocumentsContract.getDocumentId(root));
    String[] projection = {
      DocumentsContract.Document.COLUMN_DOCUMENT_ID,
      DocumentsContract.Document.COLUMN_DISPLAY_NAME,
      DocumentsContract.Document.COLUMN_LAST_MODIFIED
    };
    java.util.ArrayList<BackupCandidate> candidates = new java.util.ArrayList<>();
    try (Cursor cursor = getContentResolver().query(children, projection, null, null, null)) {
      if (cursor == null) throw new IllegalStateException("Could not list the selected backup folder for retention.");
      int idCol = cursor.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_DOCUMENT_ID);
      int nameCol = cursor.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_DISPLAY_NAME);
      int modifiedCol = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_LAST_MODIFIED);
      while (cursor.moveToNext()) {
        String name = cursor.getString(nameCol);
        if (!isManagedBackupName(name)) continue;
        Uri fileUri = DocumentsContract.buildDocumentUriUsingTree(root, cursor.getString(idCol));
        long modified = modifiedCol >= 0 && !cursor.isNull(modifiedCol) ? cursor.getLong(modifiedCol) : 0L;
        boolean protectedFile = fileUri.equals(protectedNew);
        boolean valid = isStructurallyValidBackup(readDocument(fileUri));
        candidates.add(new BackupCandidate(fileUri, modified, valid, protectedFile));
      }
    }
    candidates.sort((a, b) -> {
      if (a.protectedNew != b.protectedNew) return a.protectedNew ? -1 : 1;
      if (a.valid != b.valid) return a.valid ? -1 : 1;
      return Long.compare(b.modified, a.modified);
    });
    int retainedValid = 0;
    Exception deletionFailure = null;
    for (BackupCandidate candidate : candidates) {
      boolean keep = candidate.valid && retainedValid < maximum;
      if (keep) { retainedValid++; continue; }
      try {
        if (!DocumentsContract.deleteDocument(getContentResolver(), candidate.uri)) {
          throw new IllegalStateException("The storage provider refused to remove an obsolete backup.");
        }
      } catch (Exception e) {
        if (deletionFailure == null) deletionFailure = e;
        else deletionFailure.addSuppressed(e);
      }
    }
    if (deletionFailure != null) throw new IllegalStateException(
        "Backup was saved, but one or more obsolete backup files could not be removed.", deletionFailure);
  }

  private String writeToSelectedFolder(String name, String payload, String requestId) {
    String saved = prefs.getString("backup_tree_uri", null);
    if (saved == null || saved.isEmpty()) return "No backup folder permission is saved.";
    Uri tree = Uri.parse(saved);
    Uri root = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
    byte[] bytes = payload.getBytes(StandardCharsets.UTF_8);
    Uri stage = null, published = null;
    String stageName = name + ".staging-" + requestId.replaceAll("[^A-Za-z0-9_-]", "") + ".tmp";
    try {
      stage = DocumentsContract.createDocument(getContentResolver(), root, "application/json", stageName);
      if (stage == null) throw new IllegalStateException("Could not create staging backup in the selected folder.");
      writeDocument(stage, bytes);
      if (!sha256(bytes).equals(sha256(readDocument(stage)))) throw new IllegalStateException("Staging backup failed SHA-256 read-back verification.");
      published = DocumentsContract.createDocument(getContentResolver(), root, "application/json", name);
      if (published == null) throw new IllegalStateException("Could not publish the verified backup.");
      writeDocument(published, bytes);
      if (!sha256(bytes).equals(sha256(readDocument(published)))) throw new IllegalStateException("Published backup failed SHA-256 read-back verification.");
      try { if (!DocumentsContract.deleteDocument(getContentResolver(), stage)) android.util.Log.w("AureliaBackup", "Could not remove staging backup file."); } catch (Exception cleanupError) { android.util.Log.w("AureliaBackup", "Could not remove staging backup file.", cleanupError); }
      try {
        pruneBackupFilesToRetention(root, published, 3);
        return null;
      } catch (Exception cleanupError) {
        android.util.Log.e("AureliaBackup", "Backup is verified, but retention cleanup failed", cleanupError);
        return "WARN:Backup saved and verified, but retention cleanup was incomplete. Check the folder; older backup files may remain.";
      }
    } catch (Exception e) {
      if (published != null) try { if (!DocumentsContract.deleteDocument(getContentResolver(), published)) android.util.Log.w("AureliaBackup", "Could not remove failed published backup."); } catch (Exception cleanupError) { android.util.Log.w("AureliaBackup", "Could not remove failed published backup.", cleanupError); }
      if (stage != null) try { if (!DocumentsContract.deleteDocument(getContentResolver(), stage)) android.util.Log.w("AureliaBackup", "Could not remove failed backup staging file."); } catch (Exception cleanupError) { android.util.Log.w("AureliaBackup", "Could not remove failed backup staging file.", cleanupError); }
      return e.getMessage() == null ? "Backup write or verification failed." : e.getMessage();
    }
  }
  private void saveDocument(String id, String name, String mime, byte[] bytes, boolean isBackup) {
    pendingFileRequestId = id == null ? "" : id;
    pendingIsBackup = isBackup;
    pendingBytes = bytes == null ? new byte[0] : bytes;
    Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
    intent.addCategory(Intent.CATEGORY_OPENABLE);
    intent.setType(mime == null || mime.isEmpty() ? "application/octet-stream" : mime);
    intent.putExtra(Intent.EXTRA_TITLE, name == null || name.isEmpty() ? "backup.json" : name);
    startActivityForResult(intent, CREATE_BACKUP_FILE);
  }


  private java.io.File localPhotoBackupDir() throws java.io.IOException {
    return PmsBackupService.localBackupCategoryDirectory(this, "GuestPhotos");
  }
  private void copyPhotoToLocalBackup(String key) throws Exception {
    java.io.File source = photoFile(key);
    if (!source.isFile()) throw new IllegalStateException("Encrypted guest photo is unavailable for local backup.");
    // readPhoto authenticates encrypted envelopes and migrates legacy plaintext files in place.
    readPhoto(source, key);
    assertPhotoEnvelopeFile(source);
    byte[] sourceDigest = sha256(source);
    java.io.File directory = localPhotoBackupDir();
    java.io.File destination = new java.io.File(directory, "aurelia-photo-" + key + ".bin");
    if (destination.isFile() && java.util.Arrays.equals(sourceDigest, sha256(destination))) return;
    java.io.File[] existingBackups = directory.listFiles((dir, name) -> name.matches("^aurelia-photo-[A-Za-z0-9_-]{1,120}\\.bin$"));
    if (existingBackups == null) throw new IllegalStateException("Local guest photo backup directory could not be enumerated for retention.");
    long retainedBytes = 0L;
    int retainedCount = 0;
    for (java.io.File existing : existingBackups) {
      if (!existing.isFile()) continue;
      retainedCount++;
      retainedBytes = Math.addExact(retainedBytes, existing.length());
    }
    long replacedBytes = destination.isFile() ? destination.length() : 0L;
    int resultingCount = destination.isFile() ? retainedCount : retainedCount + 1;
    long resultingBytes = Math.addExact(retainedBytes - replacedBytes, source.length());
    if (resultingCount > MAX_LOCAL_PHOTO_BACKUP_COUNT || resultingBytes > MAX_LOCAL_PHOTO_BACKUP_BYTES) {
      throw new IllegalStateException("Local encrypted guest photo backups reached the configured 5,000-file or 2 GiB retention limit. Existing backups were preserved.");
    }
    java.io.File staging = new java.io.File(destination.getParentFile(), "." + destination.getName() + ".staging");
    java.io.File previous = new java.io.File(destination.getParentFile(), "." + destination.getName() + ".previous");
    if (previous.exists() && !destination.exists() && !previous.renameTo(destination)) {
      throw new IllegalStateException("Could not recover the previous verified guest photo backup.");
    }
    if (previous.exists() && destination.exists() && !previous.delete()) {
      throw new IllegalStateException("Could not clear an obsolete photo backup staging file.");
    }
    try (java.io.FileInputStream input = new java.io.FileInputStream(source);
         java.io.FileOutputStream output = new java.io.FileOutputStream(staging)) {
      byte[] buffer = new byte[8192];
      int count;
      while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
      output.flush();
      output.getFD().sync();
    }
    if (!java.util.Arrays.equals(sourceDigest, sha256(staging))) {
      staging.delete();
      throw new SecurityException("Encrypted guest photo local backup failed SHA-256 verification.");
    }
    assertPhotoEnvelopeFile(staging);
    if (destination.exists() && !destination.renameTo(previous)) {
      staging.delete();
      throw new IllegalStateException("Could not stage the previous verified guest photo backup.");
    }
    if (!staging.renameTo(destination)) {
      staging.delete();
      if (previous.exists()) previous.renameTo(destination);
      throw new IllegalStateException("Could not publish the verified guest photo backup; previous copy was retained.");
    }
    if (!java.util.Arrays.equals(sourceDigest, sha256(destination))) {
      destination.delete();
      if (previous.exists()) previous.renameTo(destination);
      throw new SecurityException("Published guest photo backup failed SHA-256 verification; previous copy was restored.");
    }
    if (previous.exists() && !previous.delete()) android.util.Log.w("AureliaPhoto", "Verified new guest photo was published, but obsolete staging copy could not be deleted.");
  }
  private void backupAllPhotosToLocal() throws Exception {
    java.io.File[] files = photoDir().listFiles((dir, name) -> name.matches("[A-Za-z0-9_-]{1,120}\\.txt"));
    if (files == null) throw new IllegalStateException("Private guest photo archive could not be enumerated for local backup.");
    for (java.io.File file : files) {
      String key = file.getName().substring(0, file.getName().length() - 4);
      copyPhotoToLocalBackup(key);
    }
  }
  private void syncAllPhotosToDrive() throws Exception {
    java.io.File[] files = photoDir().listFiles((dir, name) -> name.matches("[A-Za-z0-9_-]{1,120}\\.txt"));
    if (files == null) throw new IllegalStateException("Private guest photo archive could not be enumerated for cloud synchronization.");
    for (java.io.File file : files) {
      String key = file.getName().substring(0, file.getName().length() - 4);
      uploadPhotoToDrive(key);
    }
  }
  private static void assertPhotoEnvelope(byte[] bytes) {
    if (bytes == null || bytes.length < 1 + PHOTO_IV_BYTES + 16
        || (bytes[0] & 0xff) != PHOTO_ENVELOPE_VERSION
        || (bytes.length >= 10
            && new String(bytes, 0, 10, StandardCharsets.US_ASCII).startsWith("data:image"))) {
      throw new SecurityException("Guest photo export rejected a non-encrypted or invalid photo envelope.");
    }
  }
  private static void assertPhotoEnvelopeFile(java.io.File file) throws Exception {
    if (file == null || !file.isFile() || file.length() < 1L + PHOTO_IV_BYTES + 16L) {
      throw new SecurityException("Guest photo export rejected a missing or truncated encrypted envelope.");
    }
    try (java.io.FileInputStream input = new java.io.FileInputStream(file)) {
      byte[] prefix = new byte[10];
      int count = input.read(prefix);
      if (count < 1 || (prefix[0] & 0xff) != PHOTO_ENVELOPE_VERSION
          || new String(prefix, 0, count, StandardCharsets.US_ASCII).startsWith("data:image")) {
        throw new SecurityException("Guest photo export rejected a non-encrypted or invalid photo envelope.");
      }
    }
  }

  private static byte[] sha256(java.io.File file) throws Exception {
    java.security.MessageDigest digest = java.security.MessageDigest.getInstance("SHA-256");
    try (java.io.InputStream input = new java.io.FileInputStream(file)) {
      byte[] buffer = new byte[8192];
      int count;
      while ((count = input.read(buffer)) != -1) digest.update(buffer, 0, count);
    }
    return digest.digest();
  }

  private java.io.File photoDir() {
    java.io.File dir = new java.io.File(getFilesDir(), "aurelia_photo_archive");
    if (!dir.exists() && !dir.mkdirs()) throw new IllegalStateException("Could not create private photo archive");
    return dir;
  }
  private java.io.File photoFile(String key) {
    if (key == null || !key.matches("[A-Za-z0-9_-]{1,120}")) throw new IllegalArgumentException("Invalid photo key");
    return new java.io.File(photoDir(), key + ".txt");
  }

  private void deletePhotoBackupCopies(String key) throws Exception {
    java.io.File localCopy = new java.io.File(localPhotoBackupDir(), "aurelia-photo-" + key + ".bin");
    if (localCopy.exists() && !localCopy.delete()) {
      throw new IllegalStateException("Could not remove the encrypted local guest photo backup.");
    }

    String saved = prefs.getString("backup_tree_uri", "");
    if (saved == null || saved.isEmpty()) return;
    Uri tree = Uri.parse(saved);
    boolean granted = false;
    for (android.content.UriPermission permission : getContentResolver().getPersistedUriPermissions()) {
      if (tree.equals(permission.getUri()) && permission.isReadPermission() && permission.isWritePermission()) {
        granted = true;
        break;
      }
    }
    if (!granted) throw new SecurityException("The selected backup folder permission was revoked; reconnect it before deleting this guest photo.");
    Uri root = PmsBackupService.ensureBackupCategoryFolder(this, tree, "GuestPhotos");
    Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, DocumentsContract.getDocumentId(root));
    try (Cursor cursor = getContentResolver().query(children,
        new String[]{DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME},
        null, null, null)) {
      if (cursor == null) throw new IllegalStateException("Could not enumerate selected guest photo backups for deletion.");
      int idColumn = cursor.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_DOCUMENT_ID);
      int nameColumn = cursor.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_DISPLAY_NAME);
      String expectedName = "aurelia-photo-" + key + ".bin";
      while (cursor.moveToNext()) {
        if (!expectedName.equals(cursor.getString(nameColumn))) continue;
        Uri document = DocumentsContract.buildDocumentUriUsingTree(tree, cursor.getString(idColumn));
        if (!DocumentsContract.deleteDocument(getContentResolver(), document)) {
          throw new IllegalStateException("The selected backup provider refused to delete the encrypted guest photo copy.");
        }
      }
    }
  }
  private boolean isDriveStorageFull(Throwable error) {
    for (Throwable current = error; current != null; current = current.getCause()) {
      String message = current.getMessage();
      if (message == null) continue;
      String value = message.toLowerCase(java.util.Locale.ROOT);
      if (value.contains("quota exceeded") || value.contains("storage quota") ||
          value.contains("user storage limit") || value.contains("insufficient storage") ||
          value.contains("storage is full") || value.contains("drive is full") ||
          value.contains("no space left") || value.contains("enospc") ||
          value.contains("not enough space") || value.contains("out of storage")) return true;
    }
    return false;
  }

  private byte[] readPrivatePhotoBytes(java.io.File file, String key) throws Exception {
    // Never export the legacy plaintext format; migrate/authenticate before reading bytes.
    readPhoto(file, key);
    try (java.io.FileInputStream input = new java.io.FileInputStream(file);
         java.io.ByteArrayOutputStream output = new java.io.ByteArrayOutputStream()) {
      byte[] buffer = new byte[8192];
      int count;
      while ((count = input.read(buffer)) != -1) {
        if (output.size() + count > PHOTO_MAX_CHARS + 64) throw new SecurityException("Encrypted photo exceeds its upload size limit.");
        output.write(buffer, 0, count);
      }
      byte[] bytes = output.toByteArray();
      assertPhotoEnvelope(bytes);
      return bytes;
    }
  }

  private void pruneDuplicatePhotoDocuments(Uri root, Uri keep, String name) throws Exception {
    Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(root, DocumentsContract.getDocumentId(root));
    try (Cursor cursor = getContentResolver().query(children,
        new String[]{DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME},
        null, null, null)) {
      if (cursor == null) throw new IllegalStateException("Could not enumerate guest photo backups for duplicate cleanup.");
      int idColumn = cursor.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_DOCUMENT_ID);
      int nameColumn = cursor.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_DISPLAY_NAME);
      while (cursor.moveToNext()) {
        if (!name.equals(cursor.getString(nameColumn))) continue;
        Uri document = DocumentsContract.buildDocumentUriUsingTree(root, cursor.getString(idColumn));
        if (keep.equals(document)) continue;
        if (!DocumentsContract.deleteDocument(getContentResolver(), document)) {
          throw new IllegalStateException("The selected backup provider refused to remove a duplicate guest photo copy.");
        }
      }
    }
  }

  private void uploadPhotoToDrive(String key) throws Exception {
    String saved = prefs.getString("backup_tree_uri", "");
    if (saved == null || saved.isEmpty()) throw new IllegalStateException("Select your Google Drive backup folder before uploading guest photos.");
    Uri tree = Uri.parse(saved);
    if (!DocumentsContract.isTreeUri(tree)) throw new SecurityException("The selected Drive folder permission is invalid.");
    boolean granted = false;
    for (android.content.UriPermission permission : getContentResolver().getPersistedUriPermissions()) {
      if (tree.equals(permission.getUri()) && permission.isReadPermission() && permission.isWritePermission()) {
        granted = true; break;
      }
    }
    if (!granted) throw new SecurityException("The selected Drive folder permission was revoked. Select it again.");
    java.io.File source = photoFile(key);
    if (!source.isFile()) throw new IllegalStateException("The encrypted guest photo is not available on this device.");
    byte[] bytes = readPrivatePhotoBytes(source, key);
    Uri stage = null, published = null;
    String name = "aurelia-photo-" + key + ".bin";
    Uri root = PmsBackupService.ensureBackupCategoryFolder(this, tree, "GuestPhotos");
    try {
      stage = DocumentsContract.createDocument(getContentResolver(), root, "application/octet-stream",
          "." + name + ".staging-" + java.util.UUID.randomUUID().toString());
      if (stage == null) throw new IllegalStateException("The Drive provider refused to create a guest photo upload.");
      assertPhotoEnvelope(bytes);
      writeDocument(stage, bytes);
      byte[] stagedBytes = readDocument(stage);
      try {
        assertPhotoEnvelope(stagedBytes);
        if (!sha256(bytes).equals(sha256(stagedBytes))) throw new IllegalStateException("Guest photo upload failed encrypted read-back verification.");
      } finally {
        java.util.Arrays.fill(stagedBytes, (byte) 0);
      }
      try { published = DocumentsContract.renameDocument(getContentResolver(), stage, name); }
      catch (Exception renameUnsupported) { published = null; }
      if (published == null) {
        published = DocumentsContract.createDocument(getContentResolver(), root, "application/octet-stream", name);
        if (published == null) throw new IllegalStateException("The Drive provider refused to publish the verified guest photo.");
        writeDocument(published, bytes);
        byte[] publishedBytes = readDocument(published);
        try {
          assertPhotoEnvelope(publishedBytes);
          if (!sha256(bytes).equals(sha256(publishedBytes))) throw new IllegalStateException("Published guest photo failed encrypted read-back verification.");
        } finally {
          java.util.Arrays.fill(publishedBytes, (byte) 0);
        }
      }
      if (!published.equals(stage)) {
        try { DocumentsContract.deleteDocument(getContentResolver(), stage); } catch (Exception cleanupError) { android.util.Log.w("AureliaPhoto", "Could not remove photo staging document.", cleanupError); }
      }
      pruneDuplicatePhotoDocuments(root, published, name);
      prefs.edit().putBoolean("drive_storage_full", false).apply();
    } catch (Exception error) {
      // A failed upload removes only its staging document; the private source photo is untouched.
      if (stage != null) try { DocumentsContract.deleteDocument(getContentResolver(), stage); } catch (Exception cleanupError) { android.util.Log.w("AureliaPhoto", "Could not remove incomplete photo staging document.", cleanupError); }
      if (isDriveStorageFull(error)) prefs.edit().putBoolean("drive_storage_full", true).apply();
      throw error;
    } finally {
      java.util.Arrays.fill(bytes, (byte) 0);
    }
  }

  private void performanceResult(String id, boolean ok, String payload) {
    js("window.aureliaNativePerformanceResult && window.aureliaNativePerformanceResult(" + q(id) + "," + ok + "," + q(payload) + ")");
  }
  private void photoResult(String id, boolean ok, String payload) {
    js("window.aureliaNativePhotoResult && window.aureliaNativePhotoResult(" + q(id) + "," + ok + "," + q(payload) + ")");
  }
  private static final String PHOTO_KEY_ALIAS = "com.aurelia.pms.photo.archive.v1";
  private static final int PHOTO_ENVELOPE_VERSION = 1;
  private static final int PHOTO_MAX_CHARS = 20 * 1024 * 1024;
  private static final int MAX_LOCAL_PHOTO_BACKUP_COUNT = 5000;
  private static final long MAX_LOCAL_PHOTO_BACKUP_BYTES = 2L * 1024L * 1024L * 1024L;
  private static final int PHOTO_IV_BYTES = 12;

  private SecretKey photoArchiveKey() throws Exception {
    KeyStore store = KeyStore.getInstance("AndroidKeyStore");
    store.load(null);
    if (store.containsAlias(PHOTO_KEY_ALIAS)) {
      KeyStore.Entry entry = store.getEntry(PHOTO_KEY_ALIAS, null);
      if (!(entry instanceof KeyStore.SecretKeyEntry)) throw new SecurityException("Photo archive key type is invalid.");
      return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
    }
    java.io.File[] existing = photoDir().listFiles((dir, name) -> name.endsWith(".txt"));
    if (existing != null) for (java.io.File file : existing) {
      try (java.io.FileInputStream input = new java.io.FileInputStream(file)) {
        if (input.read() == PHOTO_ENVELOPE_VERSION) {
          throw new SecurityException("Photo archive Keystore key is missing; refusing to replace it.");
        }
      }
    }
    KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
    generator.init(new KeyGenParameterSpec.Builder(PHOTO_KEY_ALIAS,
        KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
        .setKeySize(256)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setRandomizedEncryptionRequired(true)
        .build());
    return generator.generateKey();
  }

  private byte[] photoAad(String key) {
    if (key == null || !key.matches("[A-Za-z0-9_-]{1,120}(:thumbnail)?")) throw new IllegalArgumentException("Invalid photo key");
    return ("com.aurelia.pms|photo-archive|" + key + "|v1").getBytes(StandardCharsets.UTF_8);
  }

  private java.io.File photoThumbnailCacheDir() {
    java.io.File dir = new java.io.File(getCacheDir(), "aurelia-photo-thumbnails");
    if (!dir.exists() && !dir.mkdirs()) throw new IllegalStateException("Could not create the encrypted photo thumbnail cache.");
    return dir;
  }
  private java.io.File photoThumbnailFile(String key) {
    if (key == null || !key.matches("[A-Za-z0-9_-]{1,120}")) throw new IllegalArgumentException("Invalid photo thumbnail key");
    return new java.io.File(photoThumbnailCacheDir(), key + ".thumb");
  }
  private void trimPhotoThumbnailCache() {
    java.io.File[] files = photoThumbnailCacheDir().listFiles((dir, name) -> name.endsWith(".thumb"));
    if (files == null) return;
    java.util.Arrays.sort(files, java.util.Comparator.comparingLong(java.io.File::lastModified));
    long total = 0;
    for (java.io.File file : files) total += Math.max(0L, file.length());
    for (java.io.File file : files) {
      if (total <= PHOTO_THUMBNAIL_CACHE_MAX_BYTES) break;
      long length = Math.max(0L, file.length());
      if (file.delete()) total = Math.max(0L, total - length);
    }
  }
  private void clearPhotoThumbnailCache() {
    java.io.File dir = new java.io.File(getCacheDir(), "aurelia-photo-thumbnails");
    java.io.File[] files = dir.listFiles((parent, name) -> name.endsWith(".thumb"));
    if (files == null) return;
    for (java.io.File file : files) {
      try { if (!file.delete() && file.exists()) android.util.Log.w("AureliaPhoto", "Could not evict an encrypted thumbnail cache entry."); }
      catch (Exception cleanupError) { android.util.Log.w("AureliaPhoto", "Could not evict an encrypted thumbnail cache entry.", cleanupError); }
    }
  }

  private void showGuestPhoto(String key, boolean preferThumbnail, String requestId) {
    final long photoViewStartedAt = android.os.SystemClock.elapsedRealtime();
    if (key == null || !key.matches("[A-Za-z0-9_-]{1,120}")) {
      photoResult(requestId, false, "Invalid guest photo reference.");
      return;
    }
    photoExecutor.execute(() -> {
      byte[] encoded = null;
      Bitmap bitmap = null;
      try {
        boolean thumbnail = preferThumbnail;
        java.io.File source = thumbnail ? photoThumbnailFile(key) : photoFile(key);
        if (thumbnail && !source.isFile()) { thumbnail = false; source = photoFile(key); }
        if (!source.isFile()) throw new IllegalStateException("Guest photo is not available on this device.");
        String data = readPhoto(source, thumbnail ? key + ":thumbnail" : key);
        int comma = data.indexOf(',');
        if (comma < 0) throw new SecurityException("Guest photo envelope is invalid.");
        encoded = Base64.decode(data.substring(comma + 1), Base64.DEFAULT);
        if (encoded.length == 0 || encoded.length > MAX_GUEST_PHOTO_BYTES) throw new SecurityException("Guest photo exceeds the preview limit.");
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(encoded, 0, encoded.length, bounds);
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0 || bounds.outWidth > 8192 || bounds.outHeight > 8192) {
          throw new SecurityException("Guest photo dimensions are invalid.");
        }
        int targetEdge = thumbnail ? 320 : 1440;
        long targetPixels = thumbnail ? 120000L : 1800000L;
        long pixels = (long) bounds.outWidth * (long) bounds.outHeight;
        int sampleSize = 1;
        while (sampleSize < 64 && (bounds.outWidth / sampleSize > targetEdge ||
            bounds.outHeight / sampleSize > targetEdge || pixels / ((long) sampleSize * sampleSize) > targetPixels)) sampleSize *= 2;
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inSampleSize = sampleSize;
        options.inPreferredConfig = Bitmap.Config.RGB_565;
        bitmap = BitmapFactory.decodeByteArray(encoded, 0, encoded.length, options);
        if (bitmap == null) throw new IllegalArgumentException("Guest photo could not be decoded.");
        final Bitmap displayBitmap = bitmap;
        bitmap = null;
        runOnUiThread(() -> {
          if (isFinishing() || isDestroyed()) {
            if (!displayBitmap.isRecycled()) displayBitmap.recycle();
            photoResult(requestId, false, "Aurelia closed before the guest photo could be displayed.");
            return;
          }
          if (photoPreviewOpen) {
            if (!displayBitmap.isRecycled()) displayBitmap.recycle();
            photoResult(requestId, false, "Close the current photo preview before opening another.");
            return;
          }
          photoPreviewOpen = true;
          ImageView image = new ImageView(this);
          image.setAdjustViewBounds(true);
          image.setScaleType(ImageView.ScaleType.FIT_CENTER);
          android.util.DisplayMetrics metrics = getResources().getDisplayMetrics();
          int width = Math.max(1, Math.round(metrics.widthPixels * 0.88f));
          int height = Math.max(1, Math.round(metrics.heightPixels * 0.68f));
          image.setLayoutParams(new ViewGroup.LayoutParams(width, height));
          image.setImageBitmap(displayBitmap);
          AlertDialog dialog = new AlertDialog.Builder(this)
              .setTitle("Guest ID Photo")
              .setView(image)
              .setPositiveButton("Close", (d, which) -> d.dismiss())
              .create();
          dialog.setOnDismissListener(d -> {
            photoPreviewOpen = false;
            image.setImageDrawable(null);
            if (!displayBitmap.isRecycled()) displayBitmap.recycle();
          });
          if (dialog.getWindow() != null) {
            dialog.getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);
          }
          dialog.show();
          if (dialog.getWindow() != null) dialog.getWindow().setLayout(width, height + 120);
          photoResult(requestId, true, "opened");
        });
      } catch (Exception error) {
        if (bitmap != null && !bitmap.isRecycled()) bitmap.recycle();
        String message = error.getMessage() == null ? "Guest photo preview failed." : error.getMessage();
        runOnUiThread(() -> photoResult(requestId, false, message));
      } finally {
        if (encoded != null) java.util.Arrays.fill(encoded, (byte) 0);
        PmsPerformanceMonitor.record(MainActivity.this, "photo_view",
            android.os.SystemClock.elapsedRealtime() - photoViewStartedAt);
      }
    });
  }

  private byte[] readGuestPhotoSource(Uri uri) throws Exception {
    if (uri == null || !"content".equalsIgnoreCase(uri.getScheme())) throw new SecurityException("The selected photo URI is invalid.");
    try (android.os.ParcelFileDescriptor descriptor = getContentResolver().openFileDescriptor(uri, "r")) {
      if (descriptor == null) throw new IllegalStateException("The selected photo could not be opened.");
      try (java.io.FileInputStream input = new java.io.FileInputStream(descriptor.getFileDescriptor());
           java.io.ByteArrayOutputStream output = new java.io.ByteArrayOutputStream()) {
        byte[] buffer = new byte[8192];
        int count;
        while ((count = input.read(buffer)) != -1) {
          if (output.size() + count > MAX_GUEST_PHOTO_BYTES) throw new IllegalArgumentException("Selected photo exceeds the 20 MB processing limit.");
          output.write(buffer, 0, count);
        }
        byte[] result = output.toByteArray();
        if (result.length == 0) throw new IllegalArgumentException("Selected photo is empty.");
        return result;
      }
    }
  }

  private void restorePhotoImportTarget(java.io.File target, java.io.File backup, boolean published) {
    if (published && target.exists() && !target.delete()) {
      android.util.Log.e("AureliaPhoto", "Could not remove a failed staged photo publication; the previous encrypted copy remains in its recovery file.");
    }
    if (backup != null && backup.exists() && !backup.renameTo(target)) {
      android.util.Log.e("AureliaPhoto", "Could not restore the previous encrypted photo after an import failure; recovery copy retained at " + backup.getName());
    }
  }

  private void importGuestPhotoFromUri(Uri uri, String key) throws Exception {
    long photoStartedAt = android.os.SystemClock.elapsedRealtime();
    byte[] source = null, compressed = null, thumbnailBytes = null;
    Bitmap decoded = null, scaled = null, thumbnail = null;
    java.io.File stagedOriginal = null, stagedThumbnail = null, originalBackup = null, thumbnailBackup = null;
    java.io.File original = null, thumb = null;
    boolean originalPublished = false, thumbnailPublished = false;
    try {
      original = photoFile(key);
      thumb = photoThumbnailFile(key);
      String transactionId = java.util.UUID.randomUUID().toString().replace("-", "");
      stagedOriginal = new java.io.File(original.getParentFile(), "." + key + ".import-" + transactionId + ".tmp");
      stagedThumbnail = new java.io.File(thumb.getParentFile(), "." + key + ".import-" + transactionId + ".tmp");
      originalBackup = new java.io.File(original.getParentFile(), "." + key + ".previous-" + transactionId + ".tmp");
      thumbnailBackup = new java.io.File(thumb.getParentFile(), "." + key + ".previous-" + transactionId + ".tmp");

      source = readGuestPhotoSource(uri);
      BitmapFactory.Options bounds = new BitmapFactory.Options();
      bounds.inJustDecodeBounds = true;
      BitmapFactory.decodeByteArray(source, 0, source.length, bounds);
      if (bounds.outWidth <= 0 || bounds.outHeight <= 0 || bounds.outWidth > 8192 || bounds.outHeight > 8192) {
        throw new IllegalArgumentException("Selected photo dimensions are invalid or exceed 8192 pixels.");
      }
      long pixels = (long) bounds.outWidth * (long) bounds.outHeight;
      int sampleSize = 1;
      while ((pixels / ((long) sampleSize * sampleSize)) > MAX_GUEST_PHOTO_PIXELS) sampleSize *= 2;
      BitmapFactory.Options decode = new BitmapFactory.Options();
      decode.inSampleSize = sampleSize;
      decode.inPreferredConfig = Bitmap.Config.ARGB_8888;
      decoded = BitmapFactory.decodeByteArray(source, 0, source.length, decode);
      if (decoded == null) throw new IllegalArgumentException("Selected photo could not be decoded.");
      float scale = Math.min(1f, 1600f / Math.max(decoded.getWidth(), decoded.getHeight()));
      int width = Math.max(1, Math.round(decoded.getWidth() * scale));
      int height = Math.max(1, Math.round(decoded.getHeight() * scale));
      scaled = (width == decoded.getWidth() && height == decoded.getHeight()) ? decoded : Bitmap.createScaledBitmap(decoded, width, height, true);
      java.io.ByteArrayOutputStream originalOutput = new java.io.ByteArrayOutputStream();
      if (!scaled.compress(Bitmap.CompressFormat.JPEG, 82, originalOutput)) throw new IllegalStateException("Could not compress the selected guest photo.");
      compressed = originalOutput.toByteArray();
      String originalData = "data:image/jpeg;base64," + Base64.encodeToString(compressed, Base64.NO_WRAP);
      writePhoto(stagedOriginal, key, originalData);
      if (!originalData.equals(readPhoto(stagedOriginal, key))) throw new SecurityException("Encrypted guest photo read-back verification failed.");

      float thumbScale = Math.min(1f, 160f / Math.max(scaled.getWidth(), scaled.getHeight()));
      int thumbWidth = Math.max(1, Math.round(scaled.getWidth() * thumbScale));
      int thumbHeight = Math.max(1, Math.round(scaled.getHeight() * thumbScale));
      thumbnail = Bitmap.createScaledBitmap(scaled, thumbWidth, thumbHeight, true);
      java.io.ByteArrayOutputStream thumbOutput = new java.io.ByteArrayOutputStream();
      if (!thumbnail.compress(Bitmap.CompressFormat.JPEG, 68, thumbOutput)) throw new IllegalStateException("Could not create the guest photo thumbnail.");
      thumbnailBytes = thumbOutput.toByteArray();
      String thumbnailData = "data:image/jpeg;base64," + Base64.encodeToString(thumbnailBytes, Base64.NO_WRAP);
      writePhoto(stagedThumbnail, key + ":thumbnail", thumbnailData);
      if (!thumbnailData.equals(readPhoto(stagedThumbnail, key + ":thumbnail"))) throw new SecurityException("Encrypted guest photo thumbnail verification failed.");

      // Both encrypted files are completely written and authenticated before the current pair is touched.
      if (original.exists() && !original.renameTo(originalBackup)) {
        throw new IllegalStateException("Could not preserve the previous guest photo before publishing its replacement.");
      }
      if (thumb.exists() && !thumb.renameTo(thumbnailBackup)) {
        if (originalBackup.exists() && !originalBackup.renameTo(original)) {
          android.util.Log.e("AureliaPhoto", "Previous guest photo recovery file could not be restored.");
        }
        throw new IllegalStateException("Could not preserve the previous guest photo thumbnail before publishing its replacement.");
      }
      if (!stagedOriginal.renameTo(original)) {
        throw new IllegalStateException("Could not publish the verified guest photo; the previous photo was preserved.");
      }
      originalPublished = true;
      if (!stagedThumbnail.renameTo(thumb)) {
        throw new IllegalStateException("Could not publish the verified guest photo thumbnail; the previous photo was preserved.");
      }
      thumbnailPublished = true;

      if (originalBackup.exists() && !originalBackup.delete()) android.util.Log.w("AureliaPhoto", "An obsolete encrypted photo recovery file could not be removed.");
      if (thumbnailBackup.exists() && !thumbnailBackup.delete()) android.util.Log.w("AureliaPhoto", "An obsolete encrypted thumbnail recovery file could not be removed.");
      try { trimPhotoThumbnailCache(); }
      catch (Exception cacheError) { android.util.Log.w("AureliaPhoto", "Guest photo was saved, but thumbnail cache cleanup was incomplete.", cacheError); }
    } catch (Exception error) {
      if (original != null && originalBackup != null) restorePhotoImportTarget(original, originalBackup, originalPublished);
      if (thumb != null && thumbnailBackup != null) restorePhotoImportTarget(thumb, thumbnailBackup, thumbnailPublished);
      throw error;
    } finally {
      if (stagedOriginal != null && stagedOriginal.exists() && !stagedOriginal.delete()) android.util.Log.w("AureliaPhoto", "Could not remove failed original photo staging file.");
      if (stagedThumbnail != null && stagedThumbnail.exists() && !stagedThumbnail.delete()) android.util.Log.w("AureliaPhoto", "Could not remove failed thumbnail staging file.");
      if (source != null) java.util.Arrays.fill(source, (byte) 0);
      if (compressed != null) java.util.Arrays.fill(compressed, (byte) 0);
      if (thumbnailBytes != null) java.util.Arrays.fill(thumbnailBytes, (byte) 0);
      if (thumbnail != null && thumbnail != scaled && !thumbnail.isRecycled()) thumbnail.recycle();
      if (scaled != null && scaled != decoded && !scaled.isRecycled()) scaled.recycle();
      if (decoded != null && !decoded.isRecycled()) decoded.recycle();
      PmsPerformanceMonitor.record(this, "photo_import", android.os.SystemClock.elapsedRealtime() - photoStartedAt);
    }
  }

  private void validatePhotoData(String value) {
    if (value == null || value.length() > PHOTO_MAX_CHARS ||
        !value.matches("(?i)^data:image/(png|jpeg|webp);base64,[a-z0-9+/]*={0,2}$")) {
      throw new IllegalArgumentException("Photo must be a bounded PNG, JPEG or WebP data URL.");
    }
  }

  private void writePhoto(java.io.File file, String key, String value) throws Exception {
    validatePhotoData(value);
    byte[] plain = value.getBytes(StandardCharsets.UTF_8);
    byte[] encrypted = null, iv = null, packed = null;
    android.util.AtomicFile atomic = new android.util.AtomicFile(file);
    java.io.FileOutputStream output = null;
    try {
      Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
      cipher.init(Cipher.ENCRYPT_MODE, photoArchiveKey());
      cipher.updateAAD(photoAad(key));
      iv = cipher.getIV();
      encrypted = cipher.doFinal(plain);
      if (iv == null || iv.length != PHOTO_IV_BYTES) throw new SecurityException("Photo encryption IV is invalid.");
      packed = new byte[1 + PHOTO_IV_BYTES + encrypted.length];
      packed[0] = (byte) PHOTO_ENVELOPE_VERSION;
      System.arraycopy(iv, 0, packed, 1, PHOTO_IV_BYTES);
      System.arraycopy(encrypted, 0, packed, 1 + PHOTO_IV_BYTES, encrypted.length);
      output = atomic.startWrite();
      output.write(packed);
      output.flush();
      output.getFD().sync();
      atomic.finishWrite(output);
      output = null;
    } catch (Exception error) {
      if (output != null) atomic.failWrite(output);
      throw error;
    } finally {
      java.util.Arrays.fill(plain, (byte) 0);
      if (encrypted != null) java.util.Arrays.fill(encrypted, (byte) 0);
      if (iv != null) java.util.Arrays.fill(iv, (byte) 0);
      if (packed != null) java.util.Arrays.fill(packed, (byte) 0);
    }
  }

  private String readPhoto(java.io.File file, String key) throws Exception {
    byte[] packed = null, iv = null, encrypted = null, plain = null;
    try (java.io.FileInputStream input = new android.util.AtomicFile(file).openRead();
         java.io.ByteArrayOutputStream output = new java.io.ByteArrayOutputStream()) {
      byte[] buffer = new byte[8192];
      int count;
      while ((count = input.read(buffer)) != -1) {
        if (output.size() + count > PHOTO_MAX_CHARS + 64) throw new SecurityException("Photo archive file exceeds its size limit.");
        output.write(buffer, 0, count);
      }
      packed = output.toByteArray();
      if (packed.length == 0) throw new SecurityException("Photo archive file is empty.");
      if (packed[0] != (byte) PHOTO_ENVELOPE_VERSION) {
        String legacy = new String(packed, StandardCharsets.UTF_8);
        validatePhotoData(legacy);
        writePhoto(file, key, legacy);
        return legacy;
      }
      if (packed.length < 1 + PHOTO_IV_BYTES + 16) throw new SecurityException("Encrypted photo envelope is truncated.");
      iv = java.util.Arrays.copyOfRange(packed, 1, 1 + PHOTO_IV_BYTES);
      encrypted = java.util.Arrays.copyOfRange(packed, 1 + PHOTO_IV_BYTES, packed.length);
      Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
      cipher.init(Cipher.DECRYPT_MODE, photoArchiveKey(), new GCMParameterSpec(128, iv));
      cipher.updateAAD(photoAad(key));
      plain = cipher.doFinal(encrypted);
      String value = new String(plain, StandardCharsets.UTF_8);
      validatePhotoData(value);
      return value;
    } finally {
      if (packed != null) java.util.Arrays.fill(packed, (byte) 0);
      if (iv != null) java.util.Arrays.fill(iv, (byte) 0);
      if (encrypted != null) java.util.Arrays.fill(encrypted, (byte) 0);
      if (plain != null) java.util.Arrays.fill(plain, (byte) 0);
    }
  }

  private void printHtmlDocument(String html, String title, int paperWidthMm, String requestId) {
    final String safeRequestId = requestId == null ? "" : requestId;
    final String safeTitle = title == null || title.trim().isEmpty()
      ? "Aurelia PMS document" : title.replaceAll("[\\\\p{Cntrl}]", " ").trim();
    try {
      if (html == null || html.isEmpty() || html.length() > 8 * 1024 * 1024) {
        throw new IllegalArgumentException("The print document is empty or exceeds the 8 MB safety limit.");
      }
      if (paperWidthMm != 0 && paperWidthMm != 58 && paperWidthMm != 80) {
        throw new IllegalArgumentException("Unsupported thermal paper width.");
      }
      android.webkit.WebView printView = new android.webkit.WebView(MainActivity.this);
      android.webkit.WebSettings printSettings = printView.getSettings();
      printSettings.setJavaScriptEnabled(false);
      printSettings.setAllowFileAccess(false);
      printSettings.setAllowContentAccess(false);
      printSettings.setBlockNetworkLoads(true);
      java.util.concurrent.atomic.AtomicBoolean printDispatched = new java.util.concurrent.atomic.AtomicBoolean(false);
      printView.setWebViewClient(new android.webkit.WebViewClient() {
        @Override public void onPageFinished(android.webkit.WebView view, String url) {
          if (!printDispatched.compareAndSet(false, true)) return;
          try {
            android.print.PrintManager manager = (android.print.PrintManager) getSystemService(PRINT_SERVICE);
            if (manager == null) throw new IllegalStateException("Android print service is unavailable.");
            android.print.PrintAttributes.MediaSize mediaSize = android.print.PrintAttributes.MediaSize.ISO_A4;
            if (paperWidthMm == 80 || paperWidthMm == 58) {
              int widthMils = paperWidthMm == 80 ? 3150 : 2283;
              int contentHeightMils = Math.max(2500,
                Math.min(120000, Math.round(view.getContentHeight() * 1000f / 96f) + 500));
              String paperId = paperWidthMm == 80 ? "AURELIA_80MM_ROLL" : "AURELIA_58MM_ROLL";
              String paperLabel = paperWidthMm == 80 ? "80 mm Thermal Roll" : "58 mm Thermal Roll";
              mediaSize = new android.print.PrintAttributes.MediaSize(paperId, paperLabel, widthMils, contentHeightMils);
            }
            android.print.PrintAttributes attributes = new android.print.PrintAttributes.Builder()
              .setMediaSize(mediaSize)
              .setResolution(new android.print.PrintAttributes.Resolution("aurelia", "Aurelia", 300, 300))
              .setMinMargins(android.print.PrintAttributes.Margins.NO_MARGINS)
              .build();
            android.print.PrintDocumentAdapter adapter = view.createPrintDocumentAdapter(safeTitle);
            android.print.PrintJob job = manager.print(safeTitle, adapter, attributes);
            if (job == null) throw new IllegalStateException("Android did not create the print job.");
            if (!safeRequestId.isEmpty()) {
              js("window.aureliaNativePrintResult && window.aureliaNativePrintResult(" +
                q(safeRequestId) + ",true," + q("Android print dialog opened.") + ")");
            }
          } catch (Exception error) {
            android.util.Log.e("AureliaPrint", "Unable to create print job", error);
            if (!safeRequestId.isEmpty()) {
              js("window.aureliaNativePrintResult && window.aureliaNativePrintResult(" +
                q(safeRequestId) + ",false," + q("Could not open Android print dialog.") + ")");
            }
            android.widget.Toast.makeText(MainActivity.this, "Could not open the print dialog.", android.widget.Toast.LENGTH_LONG).show();
          }
        }
        @Override public void onReceivedError(android.webkit.WebView view, android.webkit.WebResourceRequest request, android.webkit.WebResourceError error) {
          if (request != null && request.isForMainFrame() && printDispatched.compareAndSet(false, true)) {
            String message = error == null ? "Print document failed to load." : String.valueOf(error.getDescription());
            android.util.Log.e("AureliaPrint", message);
            if (!safeRequestId.isEmpty()) {
              js("window.aureliaNativePrintResult && window.aureliaNativePrintResult(" +
                q(safeRequestId) + ",false," + q("Print document failed to load.") + ")");
            }
          }
        }
      });
      printView.loadDataWithBaseURL("https://aurelia.local/", html, "text/html", "UTF-8", null);
    } catch (Exception error) {
      android.util.Log.e("AureliaPrint", "Unable to prepare print view", error);
      if (!safeRequestId.isEmpty()) {
        js("window.aureliaNativePrintResult && window.aureliaNativePrintResult(" +
          q(safeRequestId) + ",false," + q("Could not prepare the document for printing.") + ")");
      }
      android.widget.Toast.makeText(MainActivity.this, "Could not prepare the document for printing.", android.widget.Toast.LENGTH_LONG).show();
    }
  }

  private void shareImageFile(String name, String mime, byte[] bytes, String phone) {
    try {
      java.io.File dir = new java.io.File(getCacheDir(), "shared");
      if (!dir.exists()) dir.mkdirs();
      String safeName = name == null ? "invoice.png" : name.replaceAll("[^A-Za-z0-9._-]", "_");
      java.io.File file = new java.io.File(dir, safeName);
      try (java.io.FileOutputStream out = new java.io.FileOutputStream(file)) { out.write(bytes); out.flush(); }
      Uri uri = androidx.core.content.FileProvider.getUriForFile(MainActivity.this, getPackageName() + ".fileprovider", file);
      Intent send = new Intent(Intent.ACTION_SEND);
      send.setType(mime == null ? "image/png" : mime);
      send.putExtra(Intent.EXTRA_STREAM, uri);
      send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
      if (phone != null && !phone.isEmpty()) send.putExtra("jid", phone.replaceAll("\\D", "") + "@s.whatsapp.net");
      startActivity(Intent.createChooser(send, "Share invoice"));
    } catch (Exception e) {
      try { saveDocument("share-fallback", name, mime, bytes, false); } catch (Exception fallbackError) { android.util.Log.e("AureliaShare", "Image sharing and save fallback both failed.", fallbackError); android.widget.Toast.makeText(MainActivity.this, "Could not share or save the invoice image.", android.widget.Toast.LENGTH_LONG).show(); }
    }
  }

  public void handleAureliaNativeMessage(String raw) {
      String operationType = "", operationRequestId = "";
      try {
        JSONObject obj = new JSONObject(raw);
        final String type = obj.optString("type", "");
        final String requestId = obj.optString("requestId", "");
        operationType = type; operationRequestId = requestId;
        if ("performanceRecord".equals(type)) {
          PmsPerformanceMonitor.record(this, obj.optString("category", ""), obj.optLong("value", -1L));
        } else if ("performanceSnapshot".equals(type)) {
          performanceResult(requestId, true, PmsPerformanceMonitor.snapshot(this));
        } else if ("performanceClear".equals(type)) {
          PmsPerformanceMonitor.clear(this);
          performanceResult(requestId, true, "cleared");
        } else if ("photoPickAndStore".equals(type)) {
          String key = obj.optString("key", "");
          if (!key.matches("[A-Za-z0-9_-]{1,120}")) throw new IllegalArgumentException("Invalid guest photo key.");
          if (!pendingPhotoPickRequestId.isEmpty()) throw new IllegalStateException("Another guest photo selection is already active.");
          pendingPhotoPickRequestId = requestId;
          pendingPhotoPickKey = key;
          runOnUiThread(() -> {
            try {
              Intent picker;
              if (Build.VERSION.SDK_INT >= 33) {
                picker = new Intent(android.provider.MediaStore.ACTION_PICK_IMAGES);
                picker.setType("image/*");
              } else {
                picker = new Intent(Intent.ACTION_GET_CONTENT);
                picker.setType("image/*");
                picker.addCategory(Intent.CATEGORY_OPENABLE);
              }
              startActivityForResult(picker, PICK_GUEST_PHOTO);
            } catch (Exception pickerError) {
              String failedRequest = pendingPhotoPickRequestId;
              pendingPhotoPickRequestId = "";
              pendingPhotoPickKey = "";
              photoResult(failedRequest, false, "Android photo picker could not start.");
            }
          });
        } else if ("photoBackupLocal".equals(type)) {
          String key = obj.optString("key", "");
          long photoBackupStartedAt = android.os.SystemClock.elapsedRealtime();
          try {
            copyPhotoToLocalBackup(key);
            photoResult(requestId, true, "backed-up");
          } finally {
            PmsPerformanceMonitor.record(this, "photo_backup", android.os.SystemClock.elapsedRealtime() - photoBackupStartedAt);
          }
        } else if ("photoViewThumbnail".equals(type) || "photoViewOriginal".equals(type)) {
          String key = obj.optString("key", "");
          showGuestPhoto(key, "photoViewThumbnail".equals(type), requestId);
        } else if ("photoUploadToDrive".equals(type)) {
          String key = obj.optString("key", "");
          if (key.isEmpty()) throw new IllegalArgumentException("Guest photo key is required.");
          long photoBackupStartedAt = android.os.SystemClock.elapsedRealtime();
          try {
            uploadPhotoToDrive(key);
            photoResult(requestId, true, "uploaded");
          } finally {
            PmsPerformanceMonitor.record(this, "photo_backup", android.os.SystemClock.elapsedRealtime() - photoBackupStartedAt);
          }
        } else if ("photoDelete".equals(type)) {
          String key = obj.optString("key", "");
          java.io.File file = photoFile(key);
          deletePhotoBackupCopies(key);
          if (file.exists() && !file.delete()) throw new IllegalStateException("Could not remove the guest photo from device storage.");
          try {
            java.io.File thumbnail = photoThumbnailFile(key);
            if (thumbnail.exists() && !thumbnail.delete()) android.util.Log.w("AureliaPhoto", "Could not remove the disposable thumbnail cache entry.");
          } catch (Exception cleanupError) { android.util.Log.w("AureliaPhoto", "Could not remove the disposable thumbnail cache entry.", cleanupError); }
          photoResult(requestId, true, "deleted");
        } else if ("chooseDeviceBackupFolder".equals(type)) {
          runOnUiThread(() -> {
            folderRequestId = requestId;
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
            startActivityForResult(intent, PICK_BACKUP_FOLDER);
          });
        } else if ("backupAllPhotosLocal".equals(type)) {
          backupExecutor.execute(() -> {
            try { backupAllPhotosToLocal(); js("window.aureliaNativePhotoSyncResult && window.aureliaNativePhotoSyncResult(true,'local')"); }
            catch (Exception photoBackupError) { android.util.Log.w("AureliaPhoto", "Existing guest photos could not all be copied to local Backups/GuestPhotos.", photoBackupError); js("window.aureliaNativePhotoSyncResult && window.aureliaNativePhotoSyncResult(false,'local')"); }
          });
        } else if ("syncGuestPhotosToDrive".equals(type)) {
          backupExecutor.execute(() -> {
            try { syncAllPhotosToDrive(); js("window.aureliaNativePhotoSyncResult && window.aureliaNativePhotoSyncResult(true,'google')"); }
            catch (Exception photoSyncError) { android.util.Log.w("AureliaPhoto", "Existing encrypted guest photos could not all be synchronized to Drive Backups/GuestPhotos.", photoSyncError); js("window.aureliaNativePhotoSyncResult && window.aureliaNativePhotoSyncResult(false,'google')"); }
          });
        } else if ("recognizeId".equals(type)) {
          String imageData = obj.optString("data", "");
          if (imageData.isEmpty() || imageData.length() > MAX_ID_SCAN_BASE64_CHARS) throw new IllegalArgumentException("ID scan image exceeds the encoded input limit.");
          byte[] imageBytes = Base64.decode(imageData, Base64.DEFAULT);
          if (imageBytes.length == 0 || imageBytes.length > MAX_ID_SCAN_BYTES) {
            java.util.Arrays.fill(imageBytes, (byte) 0);
            throw new IllegalArgumentException("ID scan image exceeds the decoded input limit.");
          }
          Bitmap decodedBitmap = null;
          try {
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(imageBytes, 0, imageBytes.length, bounds);
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0 ||
                bounds.outWidth > MAX_ID_SCAN_DIMENSION || bounds.outHeight > MAX_ID_SCAN_DIMENSION) {
              throw new IllegalArgumentException("ID scan image dimensions are invalid or too large.");
            }
            int sampleSize = 1;
            while (((long) bounds.outWidth / sampleSize) * ((long) bounds.outHeight / sampleSize) > MAX_ID_SCAN_PIXELS) sampleSize *= 2;
            BitmapFactory.Options decodeOptions = new BitmapFactory.Options();
            decodeOptions.inSampleSize = sampleSize;
            decodedBitmap = BitmapFactory.decodeByteArray(imageBytes, 0, imageBytes.length, decodeOptions);
          } finally {
            java.util.Arrays.fill(imageBytes, (byte) 0);
          }
          if (decodedBitmap == null) throw new IllegalArgumentException("Could not decode ID image.");
          final Bitmap bitmap = decodedBitmap;
          InputImage image = InputImage.fromBitmap(bitmap, 0);
          TextRecognizer recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);
          recognizer.process(image)
            .addOnSuccessListener(result -> {
              JSONObject payload = new JSONObject();
              try { payload.put("status", "OK"); payload.put("text", result.getText()); payload.put("imageWidth", bitmap.getWidth()); payload.put("imageHeight", bitmap.getHeight()); org.json.JSONArray lineItems = new org.json.JSONArray(); for (com.google.mlkit.vision.text.Text.TextBlock block : result.getTextBlocks()) { for (com.google.mlkit.vision.text.Text.Line line : block.getLines()) { android.graphics.Rect box = line.getBoundingBox(); JSONObject item = new JSONObject(); item.put("text", line.getText()); if (box != null) { item.put("left", box.left); item.put("top", box.top); item.put("right", box.right); item.put("bottom", box.bottom); } item.put("confidence", line.getConfidence()); item.put("rotation", line.getAngle()); lineItems.put(item); } } payload.put("lines", lineItems); } catch (Exception serializationError) { android.util.Log.e("AureliaOCR", "Could not serialize OCR result.", serializationError); payload = new JSONObject(); try { payload.put("status", "ERROR"); payload.put("message", "Could not serialize OCR result."); } catch (Exception fallbackError) { android.util.Log.e("AureliaOCR", "Could not serialize OCR error result.", fallbackError); } }
              js("window.aureliaNativeOcrResult && window.aureliaNativeOcrResult(" + q(requestId) + "," + q(payload.toString()) + ")");
              bitmap.recycle();
              recognizer.close();
            })
            .addOnFailureListener(error -> {
              JSONObject payload = new JSONObject();
              try { payload.put("status", "ERROR"); payload.put("message", error == null ? "Text recognition failed" : String.valueOf(error.getMessage())); } catch (Exception serializationError) { android.util.Log.e("AureliaOCR", "Could not serialize OCR failure.", serializationError); payload = new JSONObject(); try { payload.put("status", "ERROR"); payload.put("message", "OCR result serialization failed."); } catch (Exception fallbackError) { android.util.Log.e("AureliaOCR", "Could not serialize OCR fallback error.", fallbackError); } }
              js("window.aureliaNativeOcrResult && window.aureliaNativeOcrResult(" + q(requestId) + "," + q(payload.toString()) + ")");
              bitmap.recycle();
              recognizer.close();
            });
        } else if ("deviceBackupStatus".equals(type)) {
          String savedTree = prefs.getString("backup_tree_uri", "");
          boolean selected = false;
          if (!savedTree.isEmpty()) {
            Uri savedUri = Uri.parse(savedTree);
            for (android.content.UriPermission permission : getContentResolver().getPersistedUriPermissions()) {
              if (savedUri.equals(permission.getUri()) && permission.isReadPermission() && permission.isWritePermission()) { selected = true; break; }
            }
            if (!selected) prefs.edit().remove("backup_tree_uri").apply();
          }
          boolean backupExists = false; // Never enumerate outside the user-selected Backups directory.
          final boolean folderSelected = selected, matchingBackupExists = backupExists;
          final boolean driveFull = prefs.getBoolean("drive_storage_full", false);
          js("window.aureliaNativeDeviceBackupStatusResult && window.aureliaNativeDeviceBackupStatusResult(" + q(requestId) + "," + folderSelected + "," + matchingBackupExists + "," + driveFull + ")");
        } else if ("selectBackupToRestore".equals(type)) {
          runOnUiThread(() -> {
            restoreRequestId = requestId;
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("*/*");
            intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/vnd.aurelia.pms-backup", "application/octet-stream"});
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
            startActivityForResult(intent, PICK_BACKUP_FILE);
          });
        } else if ("restoreLatestCloudBackup".equals(type)) {
          final String selectedTree = prefs.getString("backup_tree_uri", "");
          if (selectedTree.isEmpty()) throw new IllegalStateException("Select the original backup folder before restoring.");
          CapacitorPmsStoragePlugin.restoreNativeBackupFromTree(selectedTree,
              (ok, fileName, error) -> recoveryResult(requestId, ok, error, fileName));
        } else if ("restoreSelectedBackup".equals(type)) {
          final Uri selectedBackup = pendingRestoreUri;
          pendingRestoreUri = null;
          if (selectedBackup == null) throw new IllegalStateException("Select a backup file before confirming restore.");
          CapacitorPmsStoragePlugin.restoreNativeBackup(selectedBackup.toString(),
              (ok, fileName, error) -> recoveryResult(requestId, ok, error, fileName));
        } else if ("restoreLatestLocalBackup".equals(type)) {
          CapacitorPmsStoragePlugin.restoreNativeBackup("",
              (ok, fileName, error) -> recoveryResult(requestId, ok, error, fileName));
        } else if ("backupDeviceNow".equals(type)) {
          final String destination = obj.optString("destination", "local");
          final String folderUri = "google".equals(destination) ? prefs.getString("backup_tree_uri", "") : "";
          final boolean allowPortableRecovery = "google".equals(destination) && !folderUri.isEmpty();
          CapacitorPmsStoragePlugin.createNativeBackup(folderUri, allowPortableRecovery,
              (ok, fileName, error) -> backupResult(requestId, ok, error, fileName));
        } else if ("openUrl".equals(type)) {
          String url = obj.optString("url", "");
          Uri target = Uri.parse(url);
          String scheme = target.getScheme() == null ? "" : target.getScheme().toLowerCase(java.util.Locale.ROOT);
          if ("upi".equals(scheme)) {
            String pa = target.getQueryParameter("pa"), amount = target.getQueryParameter("am"), currency = target.getQueryParameter("cu");
            if (!"pay".equalsIgnoreCase(target.getHost()) || target.getUserInfo() != null || target.getPort() != -1 ||
                target.getFragment() != null || !target.getPath().isEmpty() ||
                pa == null || !pa.matches("[A-Za-z0-9._-]{2,64}@[A-Za-z0-9.-]{2,64}") ||
                amount == null || !amount.matches("[0-9]{1,9}\\.[0-9]{2}") || !"INR".equals(currency) || url.length() > 2048)
              throw new SecurityException("Invalid Aurelia UPI payment intent");
          } else if ("https".equals(scheme)) {
            if (!"wa.me".equals(target.getHost()) || target.getUserInfo() != null || target.getPort() != -1 ||
                !target.getPath().matches("/[0-9]{10,15}") || target.getQueryParameter("text") == null ||
                target.getFragment() != null || url.length() > 8192)
              throw new SecurityException("External URL is not on the Aurelia allowlist");
          } else throw new SecurityException("Unsupported URL scheme");
          runOnUiThread(() -> { try { Intent intent = new Intent(Intent.ACTION_VIEW, target); startActivity(intent); } catch (Exception e) { js("window.aureliaNativeActionResult && window.aureliaNativeActionResult(" + q(requestId) + ",false," + q("Could not open link") + ")"); } });
        } else if ("openSmsComposer".equals(type)) {
          String phone = obj.optString("phone", "");
          String body = obj.optString("body", "");
          if (!phone.matches("[0-9]{10,15}") || body.trim().isEmpty() || body.length() > 1600)
            throw new SecurityException("Invalid SMS compose request");
          runOnUiThread(() -> {
            try {
              Intent intent = new Intent(Intent.ACTION_SENDTO, Uri.fromParts("smsto", phone, null));
              intent.putExtra("sms_body", body);
              startActivity(intent);
              js("window.aureliaSmsComposerResult && window.aureliaSmsComposerResult(" + q(requestId) + ",true," + q("") + ")");
            } catch (Exception error) {
              js("window.aureliaSmsComposerResult && window.aureliaSmsComposerResult(" + q(requestId) + ",false," + q("Android SMS composer could not be opened.") + ")");
            }
          });
        } else if ("shareText".equals(type)) {
          String title = obj.optString("title", "Share");
          String text = obj.optString("text", "");
          runOnUiThread(() -> { try { Intent intent = new Intent(Intent.ACTION_SEND); intent.setType("text/plain"); intent.putExtra(Intent.EXTRA_TEXT, text); startActivity(Intent.createChooser(intent, title)); } catch (Exception e) { js("window.aureliaNativeActionResult && window.aureliaNativeActionResult(" + q(requestId) + ",false," + q("Sharing is unavailable") + ")"); } });
        } else if ("printInvoice".equals(type)) {
          String html = obj.optString("html", "");
          String title = obj.optString("title", "Aurelia PMS document");
          int paperWidthMm = obj.optInt("paperWidthMm", 0);
          runOnUiThread(() -> printHtmlDocument(html, title, paperWidthMm, requestId));
        } else if ("shareInvoicePng".equals(type) || "shareImage".equals(type)) {
          String name = obj.optString("name", "invoice.png");
          String mime = obj.optString("mime", "image/png");
          byte[] bytes = Base64.decode(obj.optString("data", ""), Base64.DEFAULT);
          runOnUiThread(() -> shareImageFile(name, mime, bytes, obj.optString("phone", "")));
        } else if ("saveFile".equals(type)) {
          byte[] bytes = Base64.decode(obj.optString("data", ""), Base64.DEFAULT);
          String name = obj.optString("name", "backup.json");
          String mime = obj.optString("mime", "application/octet-stream");
          runOnUiThread(() -> saveDocument(requestId, name, mime, bytes, false));
        }
      } catch (Exception error) {
        String message = error.getMessage() == null ? "Native backup operation failed." : error.getMessage();
        if ("photoUploadToDrive".equals(operationType) && isDriveStorageFull(error)) {
          prefs.edit().putBoolean("drive_storage_full", true).apply();
          message = "DRIVE_STORAGE_FULL:Google Drive storage is full. Aurelia is continuing to save PMS text records on this device; guest photo uploads are paused.";
        }
        if ("photoPickAndStore".equals(operationType) || "photoBackupLocal".equals(operationType) || "photoViewThumbnail".equals(operationType) || "photoViewOriginal".equals(operationType) || "photoUploadToDrive".equals(operationType) || "photoDelete".equals(operationType)) photoResult(operationRequestId, false, message);
        else if ("backupDeviceNow".equals(operationType)) backupResult(operationRequestId, false, message);
        else if ("selectBackupToRestore".equals(operationType)) js("window.aureliaNativeBackupFileSelected && window.aureliaNativeBackupFileSelected(" + q(operationRequestId) + ",false," + q(message) + ")");
        else if ("restoreSelectedBackup".equals(operationType)) recoveryResult(operationRequestId, false, message, "");
        else if ("deviceBackupStatus".equals(operationType)) js("window.aureliaNativeDeviceBackupStatusResult && window.aureliaNativeDeviceBackupStatusResult(" + q(operationRequestId) + ",false)");
        else if ("openSmsComposer".equals(operationType)) js("window.aureliaSmsComposerResult && window.aureliaSmsComposerResult(" + q(operationRequestId) + ",false," + q(message) + ")");
      }
    }

  @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
    super.onActivityResult(requestCode, resultCode, data);
    if (requestCode == PICK_GUEST_PHOTO) {
      final String selectedRequestId = pendingPhotoPickRequestId;
      final String selectedKey = pendingPhotoPickKey;
      pendingPhotoPickRequestId = "";
      pendingPhotoPickKey = "";
      if (resultCode == RESULT_OK && data != null && data.getData() != null) {
        final Uri selectedPhoto = data.getData();
        photoExecutor.execute(() -> {
          try {
            importGuestPhotoFromUri(selectedPhoto, selectedKey);
            photoResult(selectedRequestId, true, "stored");
          } catch (Exception importError) {
            String message = importError.getMessage() == null ? "Selected guest photo could not be stored securely." : importError.getMessage();
            photoResult(selectedRequestId, false, message);
          }
        });
      } else {
        photoResult(selectedRequestId, false, "Photo selection cancelled.");
      }
    } else if (requestCode == PICK_BACKUP_FOLDER) {
      if (resultCode == RESULT_OK && data != null && data.getData() != null) {
        Uri uri = data.getData();
        try {
          int grantFlags = data.getFlags() &
            (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
          getContentResolver().takePersistableUriPermission(uri, grantFlags);
          PmsBackupService.validateBackupFolder(MainActivity.this, uri);
          String previousTree = prefs.getString("backup_tree_uri", "");
          prefs.edit().putString("backup_tree_uri", uri.toString()).apply();
          if (!previousTree.isEmpty() && !previousTree.equals(uri.toString())) {
            Uri previousUri = Uri.parse(previousTree);
            for (android.content.UriPermission previousPermission : getContentResolver().getPersistedUriPermissions()) {
              if (previousUri.equals(previousPermission.getUri())) {
                int previousFlags = (previousPermission.isReadPermission() ? Intent.FLAG_GRANT_READ_URI_PERMISSION : 0)
                    | (previousPermission.isWritePermission() ? Intent.FLAG_GRANT_WRITE_URI_PERMISSION : 0);
                try { getContentResolver().releasePersistableUriPermission(previousUri, previousFlags); }
                catch (Exception releaseError) { android.util.Log.w("AureliaBackup", "The previous backup-folder grant could not be released after switching destinations.", releaseError); }
                break;
              }
            }
          }
          String label = uri.getLastPathSegment();
          try (Cursor cursor = getContentResolver().query(
              DocumentsContract.buildDocumentUriUsingTree(uri, DocumentsContract.getTreeDocumentId(uri)),
              new String[]{DocumentsContract.Document.COLUMN_DISPLAY_NAME}, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) label = cursor.getString(0);
          }
          folderResult(folderRequestId, true, label == null ? "Selected folder" : label);
        } catch (Exception e) {
          String previousTree = prefs.getString("backup_tree_uri", "");
          if (!uri.toString().equals(previousTree)) {
            try { getContentResolver().releasePersistableUriPermission(uri, data.getFlags() &
                (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION)); }
            catch (Exception releaseError) { android.util.Log.w("AureliaBackup", "Could not release the failed new SAF folder grant.", releaseError); }
          }
          folderResult(folderRequestId, false, "Selected folder could not be verified for read and write access. The previous backup destination was preserved; choose another folder.");
        }
      } else folderResult(folderRequestId, false, "No folder selected");
    } else if (requestCode == PICK_BACKUP_FILE) {
      final String selectedRequestId = restoreRequestId;
      restoreRequestId = "";
      if (resultCode == RESULT_OK && data != null && data.getData() != null) {
        try {
          Uri selectedBackup = data.getData();
          getContentResolver().takePersistableUriPermission(selectedBackup, data.getFlags() & Intent.FLAG_GRANT_READ_URI_PERMISSION);
          pendingRestoreUri = selectedBackup;
          String displayName = selectedBackup.getLastPathSegment();
          try (Cursor cursor = getContentResolver().query(selectedBackup, new String[]{DocumentsContract.Document.COLUMN_DISPLAY_NAME}, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) displayName = cursor.getString(0);
          }
          js("window.aureliaNativeBackupFileSelected && window.aureliaNativeBackupFileSelected(" + q(selectedRequestId) + ",true," + q(displayName == null ? "Selected backup" : displayName) + ")");
        } catch (Exception selectionError) {
          pendingRestoreUri = null;
          js("window.aureliaNativeBackupFileSelected && window.aureliaNativeBackupFileSelected(" + q(selectedRequestId) + ",false," + q("Could not retain access to the selected backup file") + ")");
        }
      } else js("window.aureliaNativeBackupFileSelected && window.aureliaNativeBackupFileSelected(" + q(selectedRequestId) + ",false," + q("No backup file selected") + ")");
    } else if (requestCode == CREATE_BACKUP_FILE) {
      final String completedId = pendingFileRequestId;
      final boolean isBackup = pendingIsBackup;
      final byte[] expected = pendingBytes;
      pendingBytes = new byte[0];
      pendingIsBackup = false;
      if (resultCode == RESULT_OK && data != null && data.getData() != null) {
        final Uri destination = data.getData();
        backupExecutor.execute(() -> {
          try {
            writeDocument(destination, expected);
            if (isBackup && !sha256(expected).equals(sha256(readDocument(destination)))) throw new IllegalStateException("Saved backup failed SHA-256 read-back verification.");
            if (isBackup) backupResult(completedId, true, "");
            else js("window.aureliaNativeFileSaveResult && window.aureliaNativeFileSaveResult(" + q(completedId) + ",true,'')");
          } catch (Exception e) {
            String message = e.getMessage() == null ? "Could not save or verify the selected file." : e.getMessage();
            if (isBackup) backupResult(completedId, false, message);
            else js("window.aureliaNativeFileSaveResult && window.aureliaNativeFileSaveResult(" + q(completedId) + ",false," + q(message) + ")");
          }
        });
      } else if (isBackup) backupResult(completedId, false, "Save cancelled");
      else js("window.aureliaNativeFileSaveResult && window.aureliaNativeFileSaveResult(" + q(completedId) + ",false,'Save cancelled')");
    }
  }
}
`;
fs.writeFileSync(javaPath, java);
console.log('Installed SAF folder picker, persistent folder access, backup writing, individual-file save picker, and manifest permissions.');
