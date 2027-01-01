// Messy, informal messages written by another AI that never saw this code. Every person and number is made up.
// A value counts as caught only when every letter and digit of it is hidden.
import fs from 'node:fs';
const { detect } = await import(process.argv.find(a => a.startsWith('file:')) ?? '../dist/index.js');
// A title such as mr or aunty may stay, since it names nobody.
const TITLE = /^(?:mr|mrs|ms|mdm|madam|miss|dr|puan|encik|cik|kak|abang|uncle|aunty|auntie|cher|teacher|cikgu)\.?\s+/i;
const covered = (t, whole) => { const v = whole.replace(TITLE, ''), at = t.indexOf(whole) + whole.length - v.length, spans = detect(t); return [...v].every((c, i) => !/[\p{L}\p{N}]/u.test(c) || spans.some(s => s.start <= at + i && s.end > at + i)); };
// The "unseen" sets are never used to improve the rules, so theirs is the score to quote. The others were learned from.
for (const n of ['unseen-singapore', 'unseen-international', 'messages-1', 'messages-2', 'messages-3', 'messages-international', 'messages-international-2']) {
  const { sensitive, harmless } = JSON.parse(fs.readFileSync(new URL(`${n}.json`, import.meta.url), 'utf8')), missed = [];
  let all = 0;
  for (const { t, hide } of sensitive) for (const v of hide) { all++; if (!covered(t, v)) missed.push(`${v}  in  ${t}`); }
  const wrong = harmless.filter(t => detect(t).some(s => s.kind !== 'LITERAL'));
  console.log(`${n}: caught ${all - missed.length}/${all}, wrongly hid ${wrong.length}/${harmless.length}`);
  if (process.argv.includes('-v')) { missed.forEach(m => console.log('  missed:', m)); wrong.forEach(t => console.log('  wrong:', t)); }
}
