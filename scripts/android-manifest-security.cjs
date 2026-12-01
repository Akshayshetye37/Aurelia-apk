'use strict';

const FORBIDDEN_PERMISSIONS = Object.freeze([
  'android.permission.CAMERA',
  'android.permission.READ_EXTERNAL_STORAGE',
  'android.permission.WRITE_EXTERNAL_STORAGE',
  'android.permission.MANAGE_EXTERNAL_STORAGE'
]);

function stripForbiddenPermissions(manifest) {
  if (typeof manifest !== 'string') {
    throw new TypeError('Android manifest must be a string');
  }
  const newline = manifest.includes('\r\n') ? '\r\n' : '\n';
  const lines = manifest.split(/\r?\n/);
  const filtered = lines.filter(line => {
    if (!line.includes('<uses-permission')) return true;
    return !FORBIDDEN_PERMISSIONS.some(permission =>
      line.includes('android:name="' + permission + '"') ||
      line.includes("android:name='" + permission + "'"));
  });
  return filtered.join(newline);
}

function disableManifestBackup(manifest) {
  if (typeof manifest !== 'string') throw new TypeError('Android manifest must be a string');
  const applicationTag = /<application\b([^>]*)>/;
  if (!applicationTag.test(manifest)) throw new Error('Android application manifest element was not found.');
  return manifest.replace(applicationTag, (_full, attributes) => {
    const withoutExisting = attributes.replace(/\s+android:allowBackup\s*=\s*(['"])[\s\S]*?\1/g, '');
    return '<application' + withoutExisting + ' android:allowBackup="false">';
  });
}

function hardenGroovyReleaseBuild(gradle) {
  if (typeof gradle !== 'string') throw new TypeError('Gradle configuration must be a string');
  const release = /(release\s*\{)([\s\S]*?)(\n\s*\})/m;
  const match = gradle.match(release);
  if (!match) throw new Error('Android release buildType block was not found; refusing to ship an unhardened release configuration.');

  let body = match[2];
  const setBoolean = (source, key, value) => {
    const pattern = new RegExp('(^\\s*' + key + '\\s+)\\w+', 'm');
    return pattern.test(source) ? source.replace(pattern, '$1' + value) : source + '\n        ' + key + ' ' + value;
  };
  body = setBoolean(body, 'minifyEnabled', 'true');
  body = setBoolean(body, 'shrinkResources', 'true');
  body = setBoolean(body, 'debuggable', 'false');
  body = body.replace(/getDefaultProguardFile\s*\(\s*['"]proguard-android(?:-optimize)?\.txt['"]\s*\)/,
    "getDefaultProguardFile('proguard-android-optimize.txt')");
  if (!body.includes('proguard-rules.pro')) body += "\n        proguardFiles getDefaultProguardFile('proguard-android-optimize.txt'), 'proguard-rules.pro'";
  return gradle.replace(release, match[1] + body + match[3]);
}

function configureUpiNotificationObserver(manifest, enabled) {
  if (typeof manifest !== 'string') throw new TypeError('Android manifest must be a string');
  const service = /\\s*<service\\b(?=[^>]*android:name=["']com\\.aurelia\\.pms\\.AureliaUPINotificationListener["'])[^>]*>[\\s\\S]*?<\\/service>/g;
  const withoutObserver = manifest.replace(service, '');
  if (!enabled) return withoutObserver;
  const observer = '    <service android:name="com.aurelia.pms.AureliaUPINotificationListener" ' +
    'android:label="Aurelia UPI notification observer" android:exported="true" ' +
    'android:permission="android.permission.BIND_NOTIFICATION_LISTENER_SERVICE">' +
    '<intent-filter><action android:name="android.service.notification.NotificationListenerService" /></intent-filter></service>';
  if (!withoutObserver.includes('</application>')) throw new Error('Android application closing tag was not found.');
  return withoutObserver.replace('</application>', observer + '\\n</application>');
}

module.exports = { FORBIDDEN_PERMISSIONS, stripForbiddenPermissions, disableManifestBackup, hardenGroovyReleaseBuild, configureUpiNotificationObserver };
