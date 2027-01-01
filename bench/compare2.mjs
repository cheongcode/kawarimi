import { Vault, isNric, isUen } from '../dist/index.js'; import { createVault } from 'flare-redact'; import { sensitive, harmless } from './holdout2.mjs';
// Give made-up IDs a valid check letter, since both tools verify it.
const fix = (s, re, ok) => s.replace(re, m => { for (const c of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') { const x = m.slice(0, m.search(/[A-Za-z]?$/)) + c; if (ok(x)) return m === m.toLowerCase() ? x.toLowerCase() : x; } return m; });
const cases = sensitive.map(([k, t, v]) => { if (k === 'nric') { const f = s => fix(s, /\b[stfgm]\d{7}[a-z]?\b/i, isNric); return [k, f(t), f(v)]; } if (k === 'uen') { const f = fix(t, /\b\d{9}[A-Z]\b/, isUen); return [k, f, f.match(/\d{9}[A-Z]/)[0]]; } return [k, t, v]; });
const tools = { merguard: t => new Vault().swapAll([t])[0], 'flare-redact': t => createVault({ enable: ['pii', 'entities'] }).redact(t) };
for (const [name, f] of Object.entries(tools)) {
  const by = {}, miss = [], wrong = [];
  for (const [k, t, v] of cases) { by[k] ??= [0, 0]; by[k][1]++; if (f(t).includes(v)) miss.push(t); else by[k][0]++; }
  for (const t of harmless) { const o = f(t); if (o !== t) wrong.push(`${t}  =>  ${o}`); }
  console.log(`\n${name}: caught ${cases.length - miss.length}/${cases.length}, wrongly swapped ${wrong.length}/${harmless.length}`);
  console.log(' ', Object.entries(by).map(([k, [a, b]]) => `${k} ${a}/${b}`).join('  '));
  if (process.argv.includes('-v') || name === 'merguard') { miss.forEach(m => console.log('  missed:', m)); wrong.forEach(m => console.log('  wrong:', m)); }
}
