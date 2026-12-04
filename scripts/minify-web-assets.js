const fs = require('fs');
const path = require('path');
async function transformJavaScript(source, esbuild, sourcefile) {
  const result = await esbuild.transform(source, { loader: 'js', target: ['es2020'], minify: true, legalComments: 'none', sourcemap: false, sourcefile });
  if (/sourceMappingURL\s*=/.test(result.code)) throw new Error('Production JavaScript must not contain source-map references: ' + sourcefile);
  return result.code;
}
async function minifyInlineScripts(html, esbuild) {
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
      const minified = await transformJavaScript(source, esbuild, 'inline-script.js');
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
async function minifyWebAssets({ outputDir, esbuild } = {}) {
  if (!outputDir || !esbuild || typeof esbuild.transform !== 'function') throw new TypeError('Web asset output directory and esbuild transform API are required');
  const htmlPath = path.join(outputDir, 'index.html');
  if (!fs.existsSync(htmlPath)) throw new Error('Prepared index.html is missing before minification');
  const inline = await minifyInlineScripts(fs.readFileSync(htmlPath, 'utf8'), esbuild);
  if (inline.count < 1) throw new Error('No inline WebView scripts were minified');
  fs.writeFileSync(htmlPath, inline.html, 'utf8');
  let modulesMinified = 0;
  for (const directory of ['src', 'scripts']) {
    await walkJavaScriptFiles(path.join(outputDir, directory), async file => {
      const source = fs.readFileSync(file, 'utf8');
      fs.writeFileSync(file, await transformJavaScript(source, esbuild, path.relative(outputDir, file)), 'utf8');
      modulesMinified++;
    });
  }
  if (modulesMinified < 1) throw new Error('No production WebView JavaScript modules were minified');
  return Object.freeze({ inlineScriptsMinified: inline.count, modulesMinified });
}
module.exports = { minifyWebAssets };
