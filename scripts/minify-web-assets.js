const fs = require('fs');
const path = require('path');
const { finalizeMappedCode, writeSourceMap } = require('./sentry-sourcemaps.cjs');
async function transformJavaScript(source, esbuild, sourcefile, externalMaps) {
  const result = await esbuild.transform(source, {
    loader: 'js',
    target: ['es2020'],
    minify: true,
    legalComments: 'none',
    sourcemap: externalMaps ? 'external' : false,
    sourcesContent: Boolean(externalMaps),
    sourcefile
  });
  let code = result.code;
  if (externalMaps) {
    const finalized = finalizeMappedCode(code, result.map, sourcefile);
    writeSourceMap(externalMaps.dir, sourcefile, finalized.map, finalized.code);
    code = finalized.code;
  }
  if (/sourceMappingURL\s*=/.test(code)) throw new Error('Production JavaScript must not contain source-map references: ' + sourcefile);
  return code;
}
function applyProductionScriptNonce(html, nonce) {
  if (!nonce) return html;
  if (!/^[A-Za-z0-9+/_=-]{16,128}$/.test(nonce)) throw new TypeError('A valid production script nonce is required');
  const metaPattern = /<meta\s+http-equiv=(["'])Content-Security-Policy\1\s+content=(["'])([\s\S]*?)\2\s*\/?\s*>/i;
  const meta = html.match(metaPattern);
  if (!meta) throw new Error('Production HTML must declare a Content-Security-Policy meta element');
  const sourceScriptDirective = meta[3].match(/(?:^|;)\s*script-src\s+([^;]*)/i);
  if (!sourceScriptDirective) throw new Error('Source CSP must define script-src');
  const sourceScriptSources = sourceScriptDirective[1].trim().split(/\s+/);
  if (!sourceScriptSources.includes("'self'") || sourceScriptSources.includes("'unsafe-eval'")) {
    throw new Error('Source CSP script policy is not an accepted production baseline');
  }
  let policy = meta[3].replace(/(?:^|;)\s*script-src-attr\s+[^;]*/ig, '');
  policy = policy.replace(/(?:^|;)\s*script-src\s+[^;]*/i, match =>
    (match.startsWith(';') ? ';' : '') + " script-src 'self' 'nonce-" + nonce + "'; script-src-attr 'none'"
  );
  if (policy === meta[3] || /script-src\s+[^;]*unsafe-inline/i.test(policy)) {
    throw new Error('Production script policy could not be hardened');
  }
  html = html.replace(meta[0], meta[0].replace(meta[3], policy));
  let nonceCount = 0;
  html = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi, (tag, rawAttributes, source) => {
    const attributes = rawAttributes || '';
    const typeMatch = attributes.match(/\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const type = String(typeMatch?.[1] || typeMatch?.[2] || typeMatch?.[3] || '').toLowerCase();
    const external = /\bsrc\s*=/i.test(attributes);
    const dataScript = type && !['module', 'text/javascript', 'application/javascript'].includes(type);
    if (external || dataScript || !source.trim() || /\bnonce\s*=/i.test(attributes)) return tag;
    nonceCount++;
    return '<script' + attributes + ' nonce="' + nonce + '">' + source + '</script>';
  });
  if (nonceCount < 1) throw new Error('No executable inline scripts received the production nonce');
  return html;
}
async function minifyInlineScripts(html, esbuild, externalMaps) {
  const pattern = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  const matches = [...html.matchAll(pattern)];
  let output = '', cursor = 0, minifiedCount = 0;
  for (const match of matches) {
    output += html.slice(cursor, match.index);
    const attributes = match[1] || '', source = match[2] || '';
    const typeMatch = attributes.match(/\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const type = String(typeMatch?.[1] || typeMatch?.[2] || typeMatch?.[3] || '').toLowerCase();
    const external = /\bsrc\s*=/i.test(attributes);
    const dataScript = type && !['module', 'text/javascript', 'application/javascript'].includes(type);
    if (external || dataScript || !source.trim()) output += match[0];
    else {
      const sourcefile = externalMaps ? 'inline-script-' + minifiedCount + '.js' : 'inline-script.js';
      const minified = await transformJavaScript(source, esbuild, sourcefile, externalMaps);
      output += '<script' + attributes + '>' + minified + '</script>';
      minifiedCount++;
    }
    cursor = match.index + match[0].length;
  }
  output += html.slice(cursor);
  return { html: output, count: minifiedCount };
}
async function walkJavaScriptFiles(directory, visitor) {
  if (!fs.existsSync(directory)) return;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) await walkJavaScriptFiles(file, visitor);
    else if (entry.isFile() && /\.(?:mjs|js)$/i.test(entry.name)) await visitor(file);
  }
}
async function minifyWebAssets({ outputDir, esbuild, scriptNonce, sourceMapDir } = {}) {
  if (!outputDir || !esbuild || typeof esbuild.transform !== 'function') throw new TypeError('Web asset output directory and esbuild transform API are required');
  const htmlPath = path.join(outputDir, 'index.html');
  if (!fs.existsSync(htmlPath)) throw new Error('Prepared index.html is missing before minification');
  const externalMaps = sourceMapDir ? { dir: sourceMapDir } : null;
  const productionHtml = applyProductionScriptNonce(fs.readFileSync(htmlPath, 'utf8'), scriptNonce);
  const inline = await minifyInlineScripts(productionHtml, esbuild, externalMaps);
  if (inline.count < 1) throw new Error('No inline WebView scripts were minified');
  fs.writeFileSync(htmlPath, inline.html, 'utf8');
  let modulesMinified = 0;
  for (const directory of ['src', 'scripts']) {
    await walkJavaScriptFiles(path.join(outputDir, directory), async file => {
      const source = fs.readFileSync(file, 'utf8');
      const webPath = path.relative(outputDir, file).split(path.sep).join('/');
      fs.writeFileSync(file, await transformJavaScript(source, esbuild, webPath, externalMaps), 'utf8');
      modulesMinified++;
    });
  }
  if (modulesMinified < 1) throw new Error('No production WebView JavaScript modules were minified');
  return Object.freeze({ inlineScriptsMinified: inline.count, modulesMinified, scriptNonceApplied: Boolean(scriptNonce) });
}
module.exports = { minifyWebAssets, applyProductionScriptNonce };
