const path = require('path');
const { uploadSentrySourceMaps } = require('./sentry-sourcemaps.cjs');

const root = path.join(__dirname, '..');
uploadSentrySourceMaps({
  sourceMapDir: path.join(root, 'build', 'sentry-sourcemaps'),
  wwwDir: path.join(root, 'www'),
  env: process.env,
  required: process.env.AURELIA_SENTRY_UPLOAD_REQUIRED === 'true'
}).then(result => {
  if (result.uploaded) console.log('Sentry source map upload finished. No map files are packaged in www.');
  else console.log('Sentry source map upload skipped: ' + result.reason);
}).catch(error => {
  console.error(error && error.message ? error.message : error);
  process.exitCode = 1;
});
