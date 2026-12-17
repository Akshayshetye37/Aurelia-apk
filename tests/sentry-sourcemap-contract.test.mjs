import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const { minifyWebAssets } = require('../scripts/minify-web-assets.js');
const { applySentryBuildMetadata, assertUploadableMaps, planSentrySourceMapUpload, uploadSentrySourceMaps, writeSourceMap } = require('../scripts/sentry-sourcemaps.cjs');
const workflow = fs.readFileSync(new URL('../.github/workflows/sentry-sourcemaps.yml', import.meta.url), 'utf8');
const apkWorkflow = fs.readFileSync(new URL('../.github/workflows/android-apk.yml', import.meta.url), 'utf8');
const signingWorkflow = fs.readFileSync(new URL('../.github/workflows/build-apk.yml', import.meta.url), 'utf8');
const prepareWeb = fs.readFileSync(new URL('../scripts/prepare-web.js', import.meta.url), 'utf8');

test('production minification writes external source maps and packages neither maps nor sourceMappingURL', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aurelia-sentry-maps-'));
  const outputDir = path.join(root, 'www');
  const sourceMapDir = path.join(root, 'build', 'sentry-sourcemaps');
  fs.mkdirSync(path.join(outputDir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(outputDir, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(outputDir, 'index.html'),
    '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'self\'; script-src \'self\' \'unsafe-inline\'">' +
    '<script>(()=>{const longVariableName=1+2;window.__minifyCheck=longVariableName})()</script>');
  fs.writeFileSync(path.join(outputDir, 'src', 'calculation.mjs'),
    'export function calculateLongName(longArgument){const internalLongName=longArgument+1;return internalLongName}');
  fs.writeFileSync(path.join(outputDir, 'scripts', 'stay-extension.js'),
    '(()=>{const stayExtensionLongName=()=>true;stayExtensionLongName()})()');
  try {
    await minifyWebAssets({ outputDir, esbuild, scriptNonce: 'B'.repeat(24), sourceMapDir });
    const html = fs.readFileSync(path.join(outputDir, 'index.html'), 'utf8');
    const moduleCode = fs.readFileSync(path.join(outputDir, 'src', 'calculation.mjs'), 'utf8');
    assert.doesNotMatch(html + moduleCode, /sourceMappingURL/);
    assert.match(html, /debugId=[0-9a-f-]{36}/);
    assert.equal([...fs.readdirSync(outputDir, { recursive: true })].some(file => String(file).endsWith('.map')), false);
    const mapPath = path.join(sourceMapDir, 'src', 'calculation.mjs.map');
    const map = JSON.parse(fs.readFileSync(mapPath, 'utf8'));
    assert.equal(map.file, 'src/calculation.mjs');
    assert.match(moduleCode, new RegExp('debugId=' + map.debug_id));
    assert.match(map.sourcesContent.join('\n'), /calculateLongName/);
    const module = await import(pathToFileURL(path.join(outputDir, 'src', 'calculation.mjs')).href);
    assert.equal(module.calculateLongName(5), 6);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('source map upload is planned without putting the auth token on the command line', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aurelia-sentry-upload-'));
  const wwwDir = path.join(root, 'www');
  const sourceMapDir = path.join(root, 'maps');
  fs.mkdirSync(path.join(wwwDir, 'assets'), { recursive: true });
  fs.mkdirSync(sourceMapDir, { recursive: true });
  const debugId = '11111111-2222-4333-8444-555555555555';
  fs.writeFileSync(path.join(wwwDir, 'assets', 'app.js'), 'function saved(){return 1}\n//# debugId=' + debugId + '\n');
  const map = {
    version: 3, file: 'assets/app.js', debug_id: debugId, sources: ['assets/app.js'], sourcesContent: ['function saved(){return 1}'], mappings: 'AAAA'
  };
  writeSourceMap(sourceMapDir, 'assets/app.js', map, 'function saved(){return 1}\n//# debugId=' + debugId + '\n');
  assert.throws(() => writeSourceMap(sourceMapDir, '../escape.js', map, 'function saved(){return 1}\n//# debugId=' + debugId), /escapes its destination/);
  assert.throws(() => writeSourceMap(sourceMapDir, 'assets/other.js', map, 'function saved(){return 1}\n//# debugId=' + debugId), /do not match/);
  try {
    const missing = planSentrySourceMapUpload({ sourceMapDir, wwwDir, env: {} });
    assert.equal(missing.upload, false);
    assert.ok(missing.problems.includes('missing-token'));
    const token = 'sentry-token-must-stay-in-env';
    const ready = planSentrySourceMapUpload({
      sourceMapDir, wwwDir,
      env: { SENTRY_AUTH_TOKEN: token, SENTRY_ORG: 'aurelia', SENTRY_PROJECT: 'pms', AURELIA_SENTRY_RELEASE: 'aurelia-pms@abc123' }
    });
    assert.equal(ready.upload, true);
    assert.deepEqual(assertUploadableMaps(sourceMapDir, wwwDir), []);
    assert.equal(fs.readFileSync(path.join(sourceMapDir, 'assets', 'app.js'), 'utf8').includes('debugId=' + debugId), true);
    fs.rmSync(path.join(sourceMapDir, 'assets', 'app.js'));
    assert.ok(assertUploadableMaps(sourceMapDir, wwwDir).some(problem => problem.includes('missing companion JavaScript')));
    writeSourceMap(sourceMapDir, 'assets/app.js', map, 'function saved(){return 1}\n//# debugId=' + debugId + '\n');
    assert.equal(ready.tokenInArgs, false);
    assert.ok(ready.args.includes('--url-prefix') && ready.args.includes('https://localhost/'));
    assert.equal(ready.args[0], 'sourcemap');
    assert.equal(ready.args[1], 'upload');
    assert.equal(ready.args.includes('--org'), false);
    assert.equal(ready.args.includes('--project'), false);
    assert.equal(ready.args.includes(token), false);
    const calls = [];
    const result = await uploadSentrySourceMaps({
      sourceMapDir, wwwDir, required: true,
      env: { SENTRY_AUTH_TOKEN: token, SENTRY_ORG: 'aurelia', SENTRY_PROJECT: 'pms', AURELIA_SENTRY_RELEASE: 'aurelia-pms@abc123', SENTRY_CLI_PATH: '/fake/sentry-cli' },
      execFile(file, args, env) { calls.push({ file, args, tokenPresent: env.SENTRY_AUTH_TOKEN === token }); }
    });
    assert.equal(result.uploaded, true);
    assert.equal(calls[0].file, '/fake/sentry-cli');
    assert.equal(calls[0].tokenPresent, true);
    assert.equal(calls[0].args.includes(token), false);
    let defaultCliPath;
    await uploadSentrySourceMaps({
      sourceMapDir, wwwDir, required: true,
      env: { SENTRY_AUTH_TOKEN: token, SENTRY_ORG: 'aurelia', SENTRY_PROJECT: 'pms', AURELIA_SENTRY_RELEASE: 'aurelia-pms@abc123' },
      execFile(file) { defaultCliPath = file; }
    });
    assert.equal(defaultCliPath, path.join(process.cwd(), 'node_modules', '.bin', 'sentry-cli'));
    assert.equal(fs.existsSync(defaultCliPath), true);
    await assert.rejects(() => uploadSentrySourceMaps({ sourceMapDir, wwwDir, env: {}, required: true, execFile() {} }), /required but not ready/);
    const skipped = await uploadSentrySourceMaps({ sourceMapDir, wwwDir, env: {}, required: false, execFile() { throw new Error('should not run'); } });
    assert.equal(skipped.uploaded, false);
    fs.writeFileSync(path.join(wwwDir, 'leaked.js.map'), '{}');
    const leaked = planSentrySourceMapUpload({
      sourceMapDir, wwwDir,
      env: { SENTRY_AUTH_TOKEN: token, SENTRY_ORG: 'aurelia', SENTRY_PROJECT: 'pms', AURELIA_SENTRY_RELEASE: 'aurelia-pms@abc123' }
    });
    assert.equal(leaked.upload, false);
    assert.match(leaked.problems.join('\n'), /packaged source map/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('build metadata injects only validated public DSN data and the upload workflow cannot sign an APK', () => {
  const html = '<meta name="aurelia-sentry-dsn" content=""><meta name="aurelia-sentry-release" content=""><meta name="aurelia-sentry-environment" content="">';
  const disabled = applySentryBuildMetadata(html, {});
  assert.match(disabled, /aurelia-sentry-dsn" content=""/);
  const enabled = applySentryBuildMetadata(html, {
    AURELIA_SENTRY_DSN: 'https://abc123@o123.ingest.sentry.io/456',
    GITHUB_SHA: 'abc123def456',
    AURELIA_SENTRY_ENVIRONMENT: 'production'
  });
  assert.match(enabled, /content="https:\/\/abc123@o123\.ingest\.sentry\.io\/456"/);
  assert.match(enabled, /content="aurelia-pms@abc123def456"/);
  assert.throws(() => applySentryBuildMetadata(html, { AURELIA_SENTRY_DSN: 'http://abc@host/1' }), /https public DSN/);
  assert.match(prepareWeb, /sourceMapDir/);
  assert.match(prepareWeb, /aurelia-sentry\.js/);
  assert.match(prepareWeb, /assertProductionHasNoSourceMaps/);
  assert.equal(typeof assertUploadableMaps, 'function');
  assert.equal(typeof writeSourceMap, 'function');
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /push:\s*branches:\s*- main/);
  assert.match(workflow, /github\.ref_protected/);
  assert.match(workflow, /refs\/heads\/main/);
  assert.match(workflow, /environment: aurelia-qualification/);
  assert.match(workflow, /persist-credentials: false/);
  assert.match(workflow, /github\.ref == 'refs\/heads\/main' && github\.ref_protected/);
  assert.doesNotMatch(workflow, /EXPECTED_PR_NUMBER|EXPECTED_HEAD_REF|pulls\//);
  assert.match(workflow, /SENTRY_ORG: aurelia-9z/);
  assert.match(workflow, /SENTRY_PROJECT: aurelia-apk/);
  assert.match(workflow, /node_modules\/\.bin\/sentry-cli sourcemap upload/);
  assert.doesNotMatch(workflow, /npm run sentry:sourcemaps|--auth-token|--validate|AURELIA_SENTRY_UPLOAD_REQUIRED/);
  const beforeUploadSecret = workflow.split('- name: Upload source maps with the Sentry CLI')[0];
  assert.doesNotMatch(beforeUploadSecret, /SENTRY_AUTH_TOKEN/);
  const uploadSecretStep = workflow.split('- name: Upload source maps with the Sentry CLI')[1];
  assert.ok(uploadSecretStep.includes('SENTRY_AUTH_TOKEN: ${{ secrets.AURELIA_SENTRY_AUTH_TOKEN }}'));
  assert.doesNotMatch(workflow, /secrets\.SENTRY_AUTH_TOKEN/);
  assert.doesNotMatch(workflow, /pull_request:|gradle|assemble(?:Debug|Release)|keystore|signingConfigs|release-signing|build-apk|android-apk/i);
  assert.match(signingWorkflow, /workflow_dispatch:/);
  assert.match(signingWorkflow, /github\.ref == 'refs\/heads\/feat\/first-launch-property-onboarding-20261203'/);
  assert.match(signingWorkflow, /github\.ref_protected/);
  assert.match(signingWorkflow, /AURELIA_SENTRY_DSN: \$\{\{ secrets\.AURELIA_SENTRY_DSN \}\}/);
  assert.match(signingWorkflow, /AURELIA_SENTRY_RELEASE: aurelia-pms@\$\{\{ github\.sha \}\}/);
  assert.match(signingWorkflow, /AURELIA_SENTRY_ENVIRONMENT: production/);
  assert.match(signingWorkflow, /npm ci --no-audit --no-fund/);
  assert.doesNotMatch(signingWorkflow, /SENTRY_AUTH_TOKEN|SENTRY_ORG|SENTRY_PROJECT|assembleRelease|signingConfigs|keystore/i);
  assert.doesNotMatch(apkWorkflow, /sentry/i);
});
