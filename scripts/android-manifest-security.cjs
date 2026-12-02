'use strict';

const FORBIDDEN_PERMISSIONS = Object.freeze([
  'android.permission.CAMERA',
  'android.permission.READ_EXTERNAL_STORAGE',
  'android.permission.WRITE_EXTERNAL_STORAGE',
  'android.permission.MANAGE_EXTERNAL_STORAGE'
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
  let android = findGroovyBlock(gradle, 'android');
  let buildTypes = android && findGroovyBlock(gradle, 'buildTypes', android.open + 1, android.close);
  if (!buildTypes) throw new Error('Android buildTypes block was not found.');
  if (!findGroovyBlock(gradle, 'debug', buildTypes.open + 1, buildTypes.close)) {
    const lineStart = gradle.lastIndexOf('\n', buildTypes.start) + 1;
    const indent = (gradle.slice(lineStart, buildTypes.start).match(/^[ \t]*/) || [''])[0];
    const newline = gradle.includes('\r\n') ? '\r\n' : '\n';
    const prefix = gradle.slice(0, buildTypes.close).replace(/[ \t\r\n]*$/, '');
    gradle = prefix + newline + indent + '    debug {' + newline + indent + '    }' + newline + indent + gradle.slice(buildTypes.close);
  }
  for (const variant of ['debug', 'release']) {
    android = findGroovyBlock(gradle, 'android');
    buildTypes = android && findGroovyBlock(gradle, 'buildTypes', android.open + 1, android.close);
    const block = buildTypes && findGroovyBlock(gradle, variant, buildTypes.open + 1, buildTypes.close);
    if (!block) throw new Error('Android ' + variant + ' buildType block was not found.');
    gradle = insertGroovyBlockSetting(gradle, block, 'signingConfig signingConfigs.aureliaRelease');
  }
  return gradle;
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
      "\n        proguardFiles getDefaultProguardFile('proguard-android-optimize.txt'), 'proguard-rules.pro'" + trailing;
  }
  return gradle.slice(0, release.open + 1) + body + gradle.slice(release.close);
}

module.exports = {
  FORBIDDEN_PERMISSIONS,
  stripForbiddenPermissions,
  disableManifestBackup,
  configureGroovyBuildTypeSigning,
  hardenGroovyReleaseBuild
};
