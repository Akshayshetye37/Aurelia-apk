'use strict';

const FORBIDDEN_PERMISSIONS = Object.freeze([
  'android.permission.CAMERA',
  'android.permission.READ_EXTERNAL_STORAGE',
  'android.permission.WRITE_EXTERNAL_STORAGE',
  'android.permission.MANAGE_EXTERNAL_STORAGE',
  'android.permission.ACCESS_FINE_LOCATION',
  'android.permission.ACCESS_COARSE_LOCATION',
  'android.permission.ACCESS_BACKGROUND_LOCATION',
  'android.permission.ACCESS_MEDIA_LOCATION',
  'android.permission.READ_MEDIA_IMAGES',
  'android.permission.READ_MEDIA_VIDEO',
  'android.permission.READ_MEDIA_AUDIO',
  'android.permission.READ_MEDIA_VISUAL_USER_SELECTED',
  'android.permission.READ_CONTACTS',
  'android.permission.WRITE_CONTACTS',
  'android.permission.RECORD_AUDIO',
  'android.permission.SYSTEM_ALERT_WINDOW',
  'android.permission.WRITE_SETTINGS',
  'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
  'android.permission.PACKAGE_USAGE_STATS',
  'android.permission.REQUEST_INSTALL_PACKAGES',
  'android.permission.QUERY_ALL_PACKAGES',
  'android.permission.SCHEDULE_EXACT_ALARM',
  'android.permission.ACCESS_NOTIFICATION_POLICY'
]);

function stripForbiddenPermissions(manifest) {
  if (typeof manifest !== 'string') throw new TypeError('Android manifest must be a string');
  const newline = manifest.includes('\r\n') ? '\r\n' : '\n';
  const lines = manifest.split(/\r?\n/);
  const filtered = lines.filter(line => {
    if (!line.includes('<uses-permission')) return true;
    return !FORBIDDEN_PERMISSIONS.some(permission =>
      line.includes('android:name="' + permission + '"') ||
      line.includes("android:name='" + permission + "'"));
  });
  let output = filtered.join(newline);
  const manifestTag = /<manifest\b[^>]*>/;
  if (!manifestTag.test(output)) throw new Error('Android manifest root element was not found.');
  output = output.replace(manifestTag, tag => /xmlns:tools\s*=/.test(tag)
    ? tag
    : tag.replace(/>$/, ' xmlns:tools="http://schemas.android.com/tools">'));
  const removalMarkers = FORBIDDEN_PERMISSIONS.map(permission =>
    '  <uses-permission android:name="' + permission + '" tools:node="remove" />').join(newline);
  const applicationStart = output.search(/<application\b/);
  const manifestEnd = output.indexOf('</manifest>');
  const insertionPoint = applicationStart >= 0 ? applicationStart : manifestEnd;
  if (insertionPoint < 0) throw new Error('Android manifest insertion point was not found.');
  return output.slice(0, insertionPoint) + removalMarkers + newline + output.slice(insertionPoint);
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

function findGroovyBlock(source, name, start = 0, end = source.length) {
  const pattern = new RegExp('\\b' + name + '\\s*\\{', 'g');
  pattern.lastIndex = start;
  const match = pattern.exec(source);
  if (!match || match.index >= end) return null;
  const open = source.indexOf('{', match.index);
  let depth = 0;
  let quote = null;
  let triple = false;
  let lineComment = false;
  let blockComment = false;
  for (let i = open; i < end; i += 1) {
    const ch = source[i];
    const next = source[i + 1];
    if (lineComment) { if (ch === '\n') lineComment = false; continue; }
    if (blockComment) { if (ch === '*' && next === '/') { blockComment = false; i += 1; } continue; }
    if (quote) {
      if (ch === '\\') { i += 1; continue; }
      if (triple) {
        if (source.startsWith(quote.repeat(3), i)) { quote = null; triple = false; i += 2; }
      } else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '/' && next === '/') { lineComment = true; i += 1; continue; }
    if (ch === '/' && next === '*') { blockComment = true; i += 1; continue; }
    if (ch === "'" || ch === '"') {
      quote = ch;
      triple = source.startsWith(ch.repeat(3), i);
      if (triple) i += 2;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return { start: match.index, open, close: i };
    }
  }
  throw new Error('Unbalanced Groovy block for ' + name + '.');
}

function insertGroovyBlockSetting(source, block, setting) {
  const body = source.slice(block.open + 1, block.close);
  if (body.split(/\r?\n/).some(line => line.trim() === setting)) return source;
  const lineStart = source.lastIndexOf('\n', block.start) + 1;
  const indent = (source.slice(lineStart, block.start).match(/^[ \t]*/) || [''])[0];
  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  const prefix = source.slice(0, block.close).replace(/[ \t\r\n]*$/, '');
  return prefix + newline + indent + '    ' + setting + newline + indent + source.slice(block.close);
}

function configureGroovyBuildTypeSigning(gradle) {
  if (typeof gradle !== 'string') throw new TypeError('Gradle configuration must be a string');
  const android = findGroovyBlock(gradle, 'android');
  const buildTypes = android && findGroovyBlock(gradle, 'buildTypes', android.open + 1, android.close);
  const release = buildTypes && findGroovyBlock(gradle, 'release', buildTypes.open + 1, buildTypes.close);
  if (!release) throw new Error('Android release buildType block was not found.');
  return insertGroovyBlockSetting(gradle, release, 'signingConfig signingConfigs.aureliaRelease');
}
function hardenGroovyReleaseBuild(gradle) {
  if (typeof gradle !== 'string') throw new TypeError('Gradle configuration must be a string');
  const android = findGroovyBlock(gradle, 'android');
  const buildTypes = android && findGroovyBlock(gradle, 'buildTypes', android.open + 1, android.close);
  const release = buildTypes && findGroovyBlock(gradle, 'release', buildTypes.open + 1, buildTypes.close);
  if (!release) throw new Error('Android release buildType block was not found; refusing to ship an unhardened release configuration.');
  let body = gradle.slice(release.open + 1, release.close);
  const propertyIndent = (body.match(/(?:^|\n)([ \t]+)\S/) || [null, '        '])[1];
  const setBoolean = (source, key, value) => {
    const pattern = new RegExp('(^\\s*' + key + '\\s+)\\w+', 'm');
    if (pattern.test(source)) return source.replace(pattern, '$1' + value);
    const trailing = source.match(/[ \t\r\n]*$/)[0];
    return source.slice(0, source.length - trailing.length) + '\n' + propertyIndent + key + ' ' + value + trailing;
  };
  body = setBoolean(body, 'minifyEnabled', 'true');
  body = setBoolean(body, 'shrinkResources', 'true');
  body = setBoolean(body, 'debuggable', 'false');
  body = body.replace(/getDefaultProguardFile\s*\(\s*['"]proguard-android(?:-optimize)?\.txt['"]\s*\)/,
    "getDefaultProguardFile('proguard-android-optimize.txt')");
  if (!body.includes('proguard-rules.pro')) {
    const trailing = body.match(/[ \t\r\n]*$/)[0];
    body = body.slice(0, body.length - trailing.length) + '\n' + propertyIndent + "proguardFiles getDefaultProguardFile('proguard-android-optimize.txt'), 'proguard-rules.pro'" + trailing;
  }
  return gradle.slice(0, release.open + 1) + body + gradle.slice(release.close);
}

function configureCapacitorSdkVersions(source, compileSdkVersion, targetSdkVersion, minSdkVersion = 30) {
  if (typeof source !== 'string') throw new TypeError('Capacitor variables.gradle source must be a string');
  if (!Number.isSafeInteger(minSdkVersion) || minSdkVersion < 30 ||
      !Number.isSafeInteger(targetSdkVersion) || targetSdkVersion < minSdkVersion ||
      !Number.isSafeInteger(compileSdkVersion) || compileSdkVersion < targetSdkVersion) {
    throw new TypeError('Android 11+ is required: SDK versions must satisfy minSdkVersion >= 30 and minSdkVersion <= targetSdkVersion <= compileSdkVersion.');
  }
  for (const [name, value] of [['minSdkVersion', minSdkVersion], ['compileSdkVersion', compileSdkVersion], ['targetSdkVersion', targetSdkVersion]]) {
    if (!Number.isSafeInteger(value) || value < 1) throw new TypeError(name + ' must be a positive integer');
    const matches = source.split(String.fromCharCode(10)).filter(line => line.trim().split('=')[0].trim() === name);
    if (matches.length !== 1) throw new Error('Expected exactly one ' + name + ' assignment in generated variables.gradle.');
    const line = matches[0];
    const equalAt = line.indexOf('=');
    const suffix = line.slice(equalAt + 1);
    const trimmed = suffix.trimStart();
    const digits = trimmed.match(/^[0-9]+/);
    if (!digits) throw new Error(name + ' must use a numeric assignment in generated variables.gradle.');
    const leading = suffix.slice(0, suffix.length - trimmed.length);
    const updated = line.slice(0, equalAt + 1) + leading + value + trimmed.slice(digits[0].length);
    source = source.replace(line, updated);
  }
  return source;
}

module.exports = {
  FORBIDDEN_PERMISSIONS,
  stripForbiddenPermissions,
  disableManifestBackup,
  configureGroovyBuildTypeSigning,
  hardenGroovyReleaseBuild,
  configureCapacitorSdkVersions
};
