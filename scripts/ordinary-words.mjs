// Rebuilds src/ordinary.ts: a small filter that answers "is this an everyday word, place or product?".
// Needs, in any folder: npm i subtlex-word-frequencies most-common-words-by-language all-the-cities
// Then: node scripts/ordinary-words.mjs <that folder>
import fs from 'node:fs'; import { createRequire } from 'node:module'; import path from 'node:path';
const need = createRequire(path.resolve(process.argv[2], 'x.js'));
const plain = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase(), words = new Set();
// The English list keeps capitals, so names such as John are easy to leave out.
const english = need('subtlex-word-frequencies').filter(w => /^[a-z]{3,}$/.test(w.word)).slice(0, 11000).map(w => w.word);
const names = new Set(need('subtlex-word-frequencies').filter(w => /^[A-Z][a-z]+$/.test(w.word)).map(w => plain(w.word)));
const { getWordsList } = need('most-common-words-by-language');
const others = ['german', 'french', 'spanish', 'italian', 'dutch', 'polish', 'portuguese', 'swedish'].flatMap(l => { try { return getWordsList(l, 1500); } catch { return []; } }).filter(w => w.length > 2 && !names.has(plain(w)));
const cities = need('all-the-cities').filter(c => c.population > 400000).flatMap(c => c.name.split(/[\s-]+/));
const more = `monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december english french german spanish italian dutch polish swedish portuguese japanese korean chinese hindi malay tamil indonesian thai vietnamese russian arabic turkish greek
  america american africa african asia asian europe european canada canadian mexico mexican brazil brazilian argentina chile peru colombia britain british england scotland scottish wales welsh ireland irish france germany spain italy netherlands belgium switzerland swiss austria austrian poland sweden norway norwegian denmark danish finland finnish portugal greece turkey russia ukraine china japan korea india indian pakistan bangladesh thailand vietnam indonesia malaysia malaysian singapore singaporean philippines australia australian zealand egypt kenya nigeria nigerian ghana ethiopia israel iran iraq arabia emirates california texas florida york jersey carolina dakota virginia washington oregon arizona nevada colorado ohio michigan illinois georgia
  google microsoft amazon apple facebook meta twitter linkedin instagram whatsapp telegram slack zoom github gitlab docker kubernetes linux windows android chrome firefox safari node react angular vue python java javascript typescript rust golang redis postgres mysql mongo oracle adobe intel nvidia samsung sony nintendo toyota honda nissan hyundai tesla ford boeing airbus visa mastercard paypal stripe shopify netflix spotify uber airbnb nasa unesco openai anthropic claude gemini copilot azure aws lambda terraform ansible jenkins grafana prometheus kafka spark hadoop excel word powerpoint outlook sharepoint teams jira confluence notion figma sentry datadog webpack vite eslint prettier jest mocha cypress playwright selenium npm yarn deno bun nginx apache tomcat spring django flask laravel rails symfony unicode ascii utf json xml html css http https api sdk url uri uuid sql csv pdf
  bluetooth wifi ethernet usb hdmi iphone ipad macbook galaxy pixel playstation xbox christmas easter ramadan deepavali diwali hanukkah halloween thanksgiving internet online email website app login signup changelog readme todo copyright licence license software hardware backend frontend middleware async boolean enum regex runtime namespace plugin localhost timestamp metadata payload webhook endpoint schema query parser compiler debugger`.split(/\s+/);
for (const w of [...english, ...others, ...cities, ...more]) { const p = plain(w); if (/^[a-z]{3,}$/.test(p)) words.add(p); }
// A Bloom filter: no everyday word is ever missed, and about 1 in 60 other words is mistaken for one.
const BITS = Math.ceil(words.size * 8.6 / 8) * 8, HASHES = 6, bytes = new Uint8Array(BITS / 8);
const hash = (s, seed) => { let h = seed; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h ^ h >>> 15) >>> 0; };
for (const w of words) { const a = hash(w, 2166136261), b = hash(w, 84696351) | 1; for (let i = 0; i < HASHES; i++) { const n = (a + Math.imul(i, b) >>> 0) % BITS; bytes[n >> 3] |= 1 << (n & 7); } }
fs.writeFileSync(new URL('../src/ordinary.ts', import.meta.url), `/** Made by scripts/ordinary-words.mjs from open word lists. Do not edit by hand. */
const BITS = ${BITS}, HASHES = ${HASHES};
const DATA = '${Buffer.from(bytes).toString('base64')}';
let bytes: Uint8Array | undefined;
const hash = (s: string, seed: number) => { let h = seed; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h ^ h >>> 15) >>> 0; };
/** Lower case without accents. Plain English words skip the slow Unicode step. */
export function plainWord(s: string): string {
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 127) return s.normalize('NFD').replace(/\\p{M}/gu, '').toLowerCase();
  return s.toLowerCase();
}
/** True for everyday words, places and products. About 1 in 60 unknown words is also called ordinary. */
export function isOrdinary(word: string): boolean {
  bytes ??= Uint8Array.from(atob(DATA), c => c.charCodeAt(0));
  const w = plainWord(word);
  if (w.length < 3) return true;
  const a = hash(w, 2166136261), b = hash(w, 84696351) | 1;
  for (let i = 0; i < HASHES; i++) { const n = (a + Math.imul(i, b) >>> 0) % BITS; if (!(bytes[n >> 3] & 1 << (n & 7))) return false; }
  return true;
}
`);
console.log(words.size, 'words,', (bytes.length / 1024).toFixed(1), 'KB');
