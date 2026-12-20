const fs = require('fs');
const { randomBytes } = require('crypto');
const path = require('path');
const vm = require('vm');
const esbuild = require('esbuild');
const { minifyWebAssets } = require('./minify-web-assets');
const { applySentryBuildMetadata, assertProductionHasNoSourceMaps, finalizeMappedCode, writeSourceMap } = require('./sentry-sourcemaps.cjs');

const root = path.join(__dirname, '..');
const sourceHtml = path.join(root, 'index.html');
const outputDir = path.join(root, 'www');
const sourceAssets = path.join(root, 'assets');
const sourceUpi = path.join(root, 'src', 'aurelia-upi');
const sourceDining = path.join(root, 'src', 'dining');
const qrBundle = path.join(outputDir, 'assets', 'qrcode.min.js');

async function main() {
  if (!fs.existsSync(sourceHtml)) throw new Error('index.html not found');
  if (!fs.existsSync(sourceUpi)) throw new Error('Aurelia UPI browser modules are missing.');
  if (!fs.existsSync(sourceDining)) throw new Error('Aurelia Dining calculation module is missing.');

  fs.rmSync(outputDir, { recursive: true, force: true });
  fs.mkdirSync(outputDir, { recursive: true });
  fs.copyFileSync(sourceHtml, path.join(outputDir, 'index.html'));

  if (fs.existsSync(sourceAssets)) {
    fs.cpSync(sourceAssets, path.join(outputDir, 'assets'), { recursive: true });
  }
  fs.mkdirSync(path.dirname(qrBundle), { recursive: true });

  // qrcode@1.5.4 no longer ships its precompiled build/ browser bundle in npm.
  // Bundle its browser entry locally; no CDN or runtime network access is used.
  await esbuild.build({
    entryPoints: [path.join(root, 'scripts', 'qr-browser-entry.cjs')],
    bundle: true,
    platform: 'browser',
    format: 'iife',
    globalName: 'QRCode',
    target: ['es2020'],
    minify: true,
    legalComments: 'eof',
    outfile: qrBundle,
    logLevel: 'warning'
  });

  const qrSandbox = {};
  vm.runInNewContext(fs.readFileSync(qrBundle, 'utf8'), qrSandbox, { timeout: 5000 });
  if (typeof qrSandbox.QRCode?.toString !== 'function') {
    throw new Error('Local QR bundle does not expose SVG generation.');
  }
  const smokeSvg = await qrSandbox.QRCode.toString('AURELIA-UPI-SMOKE-250.00', {
    type: 'svg', width: 128, margin: 1, errorCorrectionLevel: 'M'
  });
  if (!String(smokeSvg).includes('<svg')) throw new Error('Local SVG QR smoke test failed.');

  const sourceMapDir = path.join(root, 'build', 'sentry-sourcemaps');
  fs.rmSync(sourceMapDir, { recursive: true, force: true });
  fs.mkdirSync(sourceMapDir, { recursive: true });
  const preparedHtml = path.join(outputDir, 'index.html');
  fs.writeFileSync(preparedHtml, applySentryBuildMetadata(fs.readFileSync(preparedHtml, 'utf8'), process.env));
  const sentryBundle = await esbuild.build({
    entryPoints: [path.join(root, 'scripts', 'sentry-browser-entry.mjs')],
    bundle: true,
    write: false,
    outfile: path.join(outputDir, 'assets', 'aurelia-sentry.js'),
    platform: 'browser',
    format: 'iife',
    target: ['es2020'],
    minify: true,
    legalComments: 'none',
    sourcemap: 'external',
    sourcesContent: true,
    logLevel: 'warning'
  });
  const sentryJs = sentryBundle.outputFiles.find(file => file.path.endsWith('.js'));
  const sentryMap = sentryBundle.outputFiles.find(file => file.path.endsWith('.js.map'));
  if (!sentryJs || !sentryMap) throw new Error('Sentry browser bundle did not emit JavaScript and an external source map.');
  const finalizedSentry = finalizeMappedCode(sentryJs.text, sentryMap.text, 'assets/aurelia-sentry.js');
  fs.mkdirSync(path.dirname(path.join(outputDir, 'assets', 'aurelia-sentry.js')), { recursive: true });
  fs.writeFileSync(path.join(outputDir, 'assets', 'aurelia-sentry.js'), finalizedSentry.code);
  writeSourceMap(sourceMapDir, 'assets/aurelia-sentry.js', finalizedSentry.map, finalizedSentry.code);
  const sentrySandbox = {
    console,
    navigator: { userAgent: 'AureliaSentrySmoke' },
    location: { href: 'https://localhost/index.html' },
    document: { querySelector() { return { getAttribute() { return ''; } }; } },
    fetch() { throw new Error('Sentry startup sent a network request without a DSN.'); }
  };
  sentrySandbox.window = sentrySandbox;
  sentrySandbox.globalThis = sentrySandbox;
  sentrySandbox.self = sentrySandbox;
  vm.runInNewContext(finalizedSentry.code, sentrySandbox, { timeout: 5000 });

  fs.cpSync(sourceUpi, path.join(outputDir, 'src', 'aurelia-upi'), { recursive: true });
  fs.cpSync(sourceDining, path.join(outputDir, 'src', 'dining'), { recursive: true });

  for (const required of [
    path.join(outputDir, 'assets', 'aurelia-upi.css'),
    path.join(outputDir, 'assets', 'qrcode.min.js'),
    path.join(outputDir, 'assets', 'aurelia-sentry.js'),
    path.join(outputDir, 'src', 'aurelia-upi', 'app.mjs'),
    path.join(outputDir, 'src', 'aurelia-upi', 'domain.mjs'),
    path.join(outputDir, 'src', 'aurelia-upi', 'repository.mjs'),
    path.join(outputDir, 'src', 'dining', 'calculations.mjs')
  ]) {
    if (!fs.existsSync(required)) throw new Error('Prepared web asset is missing: ' + path.relative(outputDir, required));
  }

  // Ship the local PMS repository and domain modules as browser-native ES modules.
  // Gateway/provider adapters are deliberately excluded from this bundle.
  const copyDirectory = (source, destination, label) => {
    if (!fs.existsSync(source)) throw new Error(label + ' source directory is missing: ' + source);
    fs.cpSync(source, destination, { recursive: true });
  };
  const sourceModules = path.join(outputDir, 'src');
  fs.mkdirSync(sourceModules, { recursive: true });
  copyDirectory(path.join(root, 'src', 'storage'), path.join(sourceModules, 'storage'), 'PMS storage');
  copyDirectory(path.join(root, 'src', 'performance'), path.join(sourceModules, 'performance'), 'PMS performance');
  copyDirectory(path.join(root, 'src', 'folios'), path.join(sourceModules, 'folios'), 'PMS folio');
  copyDirectory(path.join(root, 'src', 'bookings'), path.join(sourceModules, 'bookings'), 'PMS booking');
  copyDirectory(path.join(root, 'src', 'security'), path.join(sourceModules, 'security'), 'PMS security');
  copyDirectory(path.join(root, 'src', 'reports'), path.join(sourceModules, 'reports'), 'PMS reports');
  copyDirectory(path.join(root, 'src', 'onboarding'), path.join(sourceModules, 'onboarding'), 'PMS onboarding');
  copyDirectory(path.join(root, 'src', 'printing'), path.join(sourceModules, 'printing'), 'PMS printing');
  copyDirectory(path.join(root, 'src', 'communication'), path.join(sourceModules, 'communication'), 'Guest communication');

  const paymentModules = path.join(sourceModules, 'payments');
  fs.mkdirSync(paymentModules, { recursive: true });
  for (const name of [
    'canonical.mjs',
    'payment-safety-gate.mjs',
    'settlement-service.mjs',
    'repository-settlement-service.mjs'
  ]) {
    const source = path.join(root, 'src', 'payments', name);
    if (!fs.existsSync(source)) throw new Error('PMS accounting module is missing: ' + source);
    fs.copyFileSync(source, path.join(paymentModules, name));
  }

  for (const required of [
    path.join(sourceModules, 'storage', 'pms-bootstrap-coordinator.mjs'),
    path.join(sourceModules, 'performance', 'dirty-state.mjs'),
    path.join(sourceModules, 'storage', 'capacitor-pms-storage.mjs'),
    path.join(sourceModules, 'folios', 'folio-accounting-service.mjs'),
    path.join(sourceModules, 'folios', 'folio-document-model.mjs'),
    path.join(sourceModules, 'reports', 'room-register.mjs'),
    path.join(sourceModules, 'onboarding', 'property-setup.mjs'),
    path.join(sourceModules, 'printing', 'print-service.mjs'),
    path.join(sourceModules, 'printing', 'native-printer-transport.mjs'),
    path.join(sourceModules, 'communication', 'guest-message-drafts.mjs'),
    path.join(paymentModules, 'repository-settlement-service.mjs')
  ]) {
    if (!fs.existsSync(required)) throw new Error('Prepared PMS module is missing: ' + path.relative(outputDir, required));
  }

  const stayExtensionSource = path.join(root, 'scripts', 'stay-extension.js');
  if (!fs.existsSync(stayExtensionSource)) throw new Error('Stay extension rules are missing.');
  const scriptsOutput = path.join(outputDir, 'scripts');
  fs.mkdirSync(scriptsOutput, { recursive: true });
  fs.copyFileSync(stayExtensionSource, path.join(scriptsOutput, 'stay-extension.js'));

  const scriptNonce = randomBytes(18).toString('base64');
  const minifyStats = await minifyWebAssets({ outputDir, esbuild, scriptNonce, sourceMapDir });
  const unpackagedMaps = assertProductionHasNoSourceMaps(outputDir);
  if (unpackagedMaps.length) throw new Error('Production web bundle leaked source maps: ' + unpackagedMaps.join('; '));
  console.log('Minified production WebView scripts and PMS modules (' +
    minifyStats.inlineScriptsMinified + ' inline scripts, ' + minifyStats.modulesMinified + ' modules); nonce-based script CSP applied; external Sentry source maps were written outside www and no sourceMappingURL was packaged.');
  console.log('Prepared Aurelia PMS web app, local SVG QR engine, Aurelia UPI and Bluetooth ESC/POS printing modules.');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
