// Puts the built package inside the page, so demo/index.html works by itself. Usage: node demo/build.mjs bundle.js
import fs from 'node:fs'; const d = new URL('.', import.meta.url);
const js = fs.readFileSync(process.argv[2], 'utf8').replace(/<\/script/gi, '<\\/script').replace(/<script/gi, '\\x3cscript').replace(/<!--/g, '\\x3c!--');
fs.writeFileSync(new URL('index.html', d), fs.readFileSync(new URL('template.html', d), 'utf8').replace('/*BUNDLE*/', () => js));
