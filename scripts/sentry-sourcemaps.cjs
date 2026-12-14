const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const { execFile } = require('child_process');

const RELEASE_NAME = /^[A-Za-z0-9_.@+-]{1,200}$/;
const PUBLIC_DSN = /^https:\/\/[a-z0-9]+@[a-z0-9.-]+\/[0-9]+$/i;

function stripSourceMappingURL(code) {
  return String(code)
    .replace(/^[ \t]*\/\/[@#][ \t]*sourceMappingURL=.*$/gm, '')
    .replace(/\/\*#\s*sourceMappingURL=[\s\S]*?\*\//g, '')
    .replace(/\n{3,}/g, '\n\n');
}

function finalizeMappedCode(code, map, webPath) {
  if (!map) throw new Error('Source map was not produced for ' + webPath);
  const parsed = typeof map === 'string' ? JSON.parse(map) : map;
  if (!parsed.sourcesContent || parsed.sourcesContent.some(source => typeof source !== 'string' || !source.length)) {
    throw new Error('Source map is missing embedded sources for ' + webPath);
  }
  const debugId = randomUUID();
  parsed.file = webPath;
  parsed.debug_id = debugId;
  let output = stripSourceMappingURL(code).replace(/\s*$/, '\n');
  output += '//# debugId=' + debugId + '\n';
  if (/sourceMappingURL\s*=/.test(output)) throw new Error('Production JavaScript still references a source map: ' + webPath);
  return { code: output, map: parsed, debugId };
}

function writeSourceMap(sourceMapDir, webPath, map, code) {
  if (!sourceMapDir || !webPath || path.isAbsolute(webPath) || typeof code !== 'string') {
    throw new TypeError('A source-map directory, relative web path and companion JavaScript are required');
  }
  const root = path.resolve(sourceMapDir);
  const jsTarget = path.resolve(root, webPath);
  const mapTarget = path.resolve(root, webPath + '.map');
  for (const target of [jsTarget, mapTarget]) {
    const relative = path.relative(root, target);
    if (!relative || relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative)) {
      throw new Error('Source-map output path escapes its destination directory');
    }
  }
  const debugId = String(map && map.debug_id || '');
  if (!map || map.file !== webPath || !debugId || !Array.isArray(map.sourcesContent) ||
      !code.includes('//# debugId=' + debugId)) {
    throw new Error('Source map and companion JavaScript do not match: ' + webPath);
  }
  fs.mkdirSync(path.dirname(jsTarget), { recursive: true });
  fs.writeFileSync(jsTarget, code, 'utf8');
  fs.writeFileSync(mapTarget, JSON.stringify(map));
  return mapTarget;
}

function walk(directory, visitor) {
  if (!fs.existsSync(directory)) return;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(file, visitor);
    else visitor(file);
  }
}

function assertProductionHasNoSourceMaps(wwwDir) {
  const problems = [];
  walk(wwwDir, file => {
    if (file.endsWith('.map')) problems.push('packaged source map ' + path.relative(wwwDir, file));
    if (/\.(?:html|js|mjs)$/i.test(file)) {
      const source = fs.readFileSync(file, 'utf8');
      if (/sourceMappingURL\s*=/.test(source)) problems.push('sourceMappingURL in ' + path.relative(wwwDir, file));
    }
  });
  return problems;
}

function assertUploadableMaps(sourceMapDir, wwwDir) {
  const problems = [];
  const maps = [];
  walk(sourceMapDir, file => {
    if (!file.endsWith('.map')) return;
    const map = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!map.debug_id || !map.sourcesContent || !map.file) {
      problems.push('incomplete source map ' + path.relative(sourceMapDir, file));
    } else {
      const companion = path.resolve(sourceMapDir, map.file);
      const relative = path.relative(path.resolve(sourceMapDir), companion);
      if (!relative || relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative) || !fs.existsSync(companion)) {
        problems.push('missing companion JavaScript ' + map.file);
      } else if (!fs.readFileSync(companion, 'utf8').includes('//# debugId=' + map.debug_id)) {
        problems.push('companion JavaScript debug id mismatch ' + map.file);
      }
    }
    maps.push(map);
  });
  if (!maps.length) problems.push('no source maps generated');
  const packaged = [];
  walk(wwwDir, file => {
    if (/\.(?:js|mjs|html)$/i.test(file)) packaged.push(fs.readFileSync(file, 'utf8'));
  });
  for (const map of maps) {
    const marker = '//# debugId=' + map.debug_id;
    if (!packaged.some(source => source.includes(marker))) problems.push('debug id is not present in packaged JavaScript');
  }
  return problems;
}

function planSentrySourceMapUpload({ sourceMapDir, wwwDir, env }) {
  const problems = [
    ...assertProductionHasNoSourceMaps(wwwDir),
    ...assertUploadableMaps(sourceMapDir, wwwDir)
  ];
  const org = String(env.SENTRY_ORG || '').trim();
  const project = String(env.SENTRY_PROJECT || '').trim();
  const release = String(env.AURELIA_SENTRY_RELEASE || '').trim();
  const token = String(env.SENTRY_AUTH_TOKEN || '');
  if (!org || !project || !RELEASE_NAME.test(release)) problems.push('missing-coordinates');
  if (!token) problems.push('missing-token');
  const args = [
    'sourcemap', 'upload',
    '--release', release,
    '--url-prefix', 'https://localhost/',
    sourceMapDir
  ];
  return {
    upload: problems.length === 0,
    problems,
    args,
    tokenInArgs: args.some(arg => token && arg.includes(token))
  };
}

function uploadSentrySourceMaps({ sourceMapDir, wwwDir, env, required = false, execFile: run = defaultExec }) {
  const plan = planSentrySourceMapUpload({ sourceMapDir, wwwDir, env });
  if (plan.tokenInArgs) return Promise.reject(new Error('Sentry auth token must not be passed as a command argument.'));
  if (!plan.upload) {
    if (required) return Promise.reject(new Error('Sentry source map upload is required but not ready: ' + plan.problems.join(', ')));
    return Promise.resolve({ uploaded: false, reason: plan.problems.join(', '), plan });
  }
  const cli = env.SENTRY_CLI_PATH || path.join(__dirname, '..', 'node_modules', '.bin', 'sentry-cli');
  const childEnv = { ...env };
  return Promise.resolve(run(cli, plan.args, childEnv)).then(() => ({ uploaded: true, plan }));
}

function defaultExec(file, args, env) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { env }, (error, stdout, stderr) => {
      if (stdout) process.stdout.write(stdout);
      if (stderr) process.stderr.write(stderr);
      if (error) reject(error);
      else resolve();
    });
  });
}

function replaceMeta(html, name, content) {
  const pattern = new RegExp('<meta\\s+name="' + name + '"\\s+content="[^"]*"\\s*/?>', 'i');
  if (!pattern.test(html)) throw new Error('index.html is missing required Sentry metadata: ' + name);
  if (/["'<>&]/.test(content)) throw new Error('Unsafe Sentry metadata for ' + name);
  return html.replace(pattern, '<meta name="' + name + '" content="' + content + '">');
}

function applySentryBuildMetadata(html, env = {}) {
  const dsn = String(env.AURELIA_SENTRY_DSN || '').trim();
  if (dsn && !PUBLIC_DSN.test(dsn)) throw new Error('AURELIA_SENTRY_DSN is not an https public DSN.');
  const release = String(env.AURELIA_SENTRY_RELEASE || (env.GITHUB_SHA ? 'aurelia-pms@' + env.GITHUB_SHA : '')).trim();
  if (release && !RELEASE_NAME.test(release)) throw new Error('Aurelia Sentry release metadata is not valid.');
  const environment = dsn ? String(env.AURELIA_SENTRY_ENVIRONMENT || 'production').trim() : '';
  if (environment && !RELEASE_NAME.test(environment)) throw new Error('Aurelia Sentry environment metadata is not valid.');
  let output = replaceMeta(html, 'aurelia-sentry-dsn', dsn);
  output = replaceMeta(output, 'aurelia-sentry-release', release);
  output = replaceMeta(output, 'aurelia-sentry-environment', environment);
  return output;
}

module.exports = {
  stripSourceMappingURL,
  finalizeMappedCode,
  writeSourceMap,
  assertProductionHasNoSourceMaps,
  assertUploadableMaps,
  planSentrySourceMapUpload,
  uploadSentrySourceMaps,
  applySentryBuildMetadata
};
