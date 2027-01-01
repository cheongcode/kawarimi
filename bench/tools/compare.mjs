// Use bench/unseen-singapore.json and bench/unseen-international.json, which kawarimi was never tuned on.
// Runs several open-source tools on the same made-up messages, each with the strongest options we found in its docs.
// Set up in any folder: npm i kawarimi flare-redact llm-redact @openmasq/redact @newmean-ai/pii @huggingface/transformers
// Then: node compare.mjs <tool> <messages.json>
import fs from 'node:fs';
const [, , name, file] = process.argv;
const tools = {
  kawarimi: async () => { const { Vault } = await import('kawarimi'); return t => new Vault().swapAll([t])[0]; },
  'flare-redact': async () => { const { createVault } = await import('flare-redact'); return t => createVault({ enable: ['pii', 'entities'] }).redact(t); },
  'llm-redact': async () => { const { redact } = await import('llm-redact'), { pl } = await import('llm-redact/locales/pl'), de = Object.values(await import('llm-redact/locales/de'))[0]; return t => redact(t, { locales: [pl, de] }).text; },
  openmasq: async () => {
    const { pseudonymize, detectLocalNer } = await import('@openmasq/redact'), { createNerPredict } = await import('@openmasq/redact/ner'), predict = await createNerPredict();
    return async t => { const r = await pseudonymize(t, { vault: {}, detectLocal: x => detectLocalNer(x, predict) }); if (r.modelError) throw new Error(r.modelError); return r.text; };
  },
  'newmean-pii': async () => { const { createRedactor } = await import('@newmean-ai/pii'), r = await createRedactor({ size: 'large' }); return async t => (await r.redact(t)).text; },
};
if (!tools[name] || !file) { console.error(`Usage: node compare.mjs <${Object.keys(tools).join('|')}> <messages.json>`); process.exit(2); }
const run = await tools[name](), { sensitive, harmless } = JSON.parse(fs.readFileSync(file, 'utf8'));
const TITLE = /^(?:mr|mrs|ms|mdm|madam|miss|dr|puan|encik|cik|kak|abang|uncle|aunty|auntie|cher|teacher|cikgu)\.?\s+/i;
// A value counts as caught when none of its words can still be read.
const words = s => s.match(/[\p{L}\p{N}\p{M}]{2,}/gu) ?? [], count = (s, w) => s.split(w).length - 1;
const caught = (t, o, v) => { const w = words(v.replace(TITLE, '')); return w.length ? w.every(x => count(o, x) < count(t, x)) : !o.includes(v); };
let hit = 0, all = 0, wrong = 0;
for (const { t, hide } of sensitive) { const o = await run(t); for (const v of hide) { all++; if (caught(t, o, v)) hit++; } }
for (const t of harmless) if (await run(t) !== t) wrong++;
console.log(`${name}: caught ${hit}/${all} (${Math.round(hit / all * 100)}%), touched ${wrong}/${harmless.length} harmless messages`);
process.exit(0);
