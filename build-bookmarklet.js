#!/usr/bin/env node
/* Regenerates grafana-noc-alert.bookmarklet.txt and the drag button in
 * v2.html from grafana-noc-alert.src.js. v1.html and
 * grafana-noc-alert.v1.bookmarklet.txt are frozen and never rebuilt.   Usage: node build-bookmarklet.js
 *
 * - strips comments and indentation
 * - keeps line breaks as %0A (avoids any semicolon / ASI problems)
 * - encodes % as %25 so CSS keyframes and "85%" titles survive URL decoding
 */
const fs = require('fs');
const path = require('path');
const dir = __dirname;

const src = fs.readFileSync(path.join(dir, 'grafana-noc-alert.src.js'), 'utf8');

const code = src
  .replace(/\/\*[\s\S]*?\*\//g, '')                 // block comments
  .split('\n')
  .map(l => l.replace(/(^|\s)\/\/.*$/, '').trim())  // line comments + indent
  .filter(Boolean)
  .join('\n');

new Function(code); // throws if the stripped code is not valid JS

const bookmarklet = 'javascript:' + code.replace(/%/g, '%25').replace(/\n/g, '%0A');

// round-trip check: what the browser decodes must equal the stripped code
if (decodeURIComponent(bookmarklet.slice('javascript:'.length)) !== code) {
  throw new Error('bookmarklet does not round-trip');
}

fs.writeFileSync(path.join(dir, 'grafana-noc-alert.bookmarklet.txt'), bookmarklet + '\n');

const htmlPath = path.join(dir, 'v2.html');
const html = fs.readFileSync(htmlPath, 'utf8');
const attr = bookmarklet
  .replace(/&/g, '&amp;').replace(/"/g, '&quot;')
  .replace(/</g, '&lt;').replace(/>/g, '&gt;');
const out = html.replace(/(<a class="bm" href=")[^"]*(")/, (_, a, b) => a + attr + b);
if (out === html && !html.includes(attr)) throw new Error('drag button not found in v2.html');
fs.writeFileSync(htmlPath, out);

console.log('bookmarklet: ' + bookmarklet.length + ' chars -> bookmarklet.txt + v2.html');

/* the frozen v1 page must still carry exactly the frozen v1 bookmarklet */
const v1 = fs.readFileSync(path.join(dir, 'grafana-noc-alert.v1.bookmarklet.txt'), 'utf8').trim();
const v1Attr = v1.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
if (!fs.readFileSync(path.join(dir, 'v1.html'), 'utf8').includes('<a class="bm" href="' + v1Attr + '"')) {
  throw new Error('v1.html no longer matches grafana-noc-alert.v1.bookmarklet.txt');
}
console.log('v1: frozen page and bookmarklet match');
