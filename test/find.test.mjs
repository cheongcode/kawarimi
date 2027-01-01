import { test } from 'node:test'; import assert from 'node:assert/strict';
import { guard, KillSwitch, Vault } from '../dist/index.js'; import { findAll } from '../dist/vault.js'; import { kawarimiMiddleware } from '../dist/ai-sdk.js';

const staff = t => [...t.matchAll(/EMP-\d+/g)].map(m => ({ start: m.index, end: m.index + m[0].length, kind: 'REF' }));
const client = (opts, reply = b => b.messages.at(-1).content) => { const seen = []; return { seen, ask: content => guard({ baseURL: 'http://x.test', chat: { _client: {}, completions: { _client: {}, create: async b => { seen.push(b); return { choices: [{ message: { content: reply(b) } }] }; } } } }, opts).chat.completions.create({ messages: [{ role: 'user', content }] }) }; };

test('your own finder adds to the built-in rules, sync or async, and values come back', async () => {
  for (const find of [staff, async t => staff(t)]) {
    const c = client({ find }), r = await c.ask('EMP-204 is John Tan'), sent = JSON.stringify(c.seen[0]);
    assert.ok(!/EMP-204|John/.test(sent)); assert.match(sent, /\[REF_01\] is \[PERSON_01\]/); assert.equal(r.choices[0].message.content, 'EMP-204 is John Tan');
  }
});
test('it sees cleaned text, and an unknown kind is still hidden', async () => {
  const c = client({ find: t => { const i = t.indexOf('falcon'); return i < 0 ? [] : [{ start: i, end: i + 6, kind: 'PROJECT' }]; } });
  await c.ask('project fal\u200bcon'); assert.match(JSON.stringify(c.seen[0]), /project \[VALUE_01\]/);
});
test('a finder that fails or returns bad positions stops the call', async () => {
  for (const find of [() => { throw new Error('S1234567D'); }, async () => { throw new Error('x'); }, () => [{ start: 5, end: 2 }], () => [{ start: 0, end: 999 }], () => 'no']) {
    const log = [], c = client({ find, log: e => log.push(e) });
    await assert.rejects(c.ask('hello S1234567D'), e => e.code === 'FIND_FAILED' && !e.message.includes('S1234567D')); assert.equal(c.seen.length, 0); assert.equal(log[0].event, 'blocked');
  }
});
test('it works with the Vercel AI SDK middleware', async () => {
  let sent; await kawarimiMiddleware({ find: staff }).wrapGenerate({ params: { prompt: [{ role: 'user', content: [{ type: 'text', text: 'EMP-9 left' }] }] }, model: { provider: 'p', modelId: 'm', doGenerate: async p => { sent = p; return { content: [] }; } } });
  assert.ok(!JSON.stringify(sent).includes('EMP-9'));
});

const slow = () => new Promise(r => setTimeout(() => r([]), 20));
const raw = () => { const sent = []; return { sent, baseURL: 'https://api.openai.com/v1', chat: { _client: {}, completions: { _client: {}, create: async b => { sent.push(b); return { choices: [{ message: { content: b.messages.at(-1).content } }] }; } } } }; };
const go = (c, opts, content, o) => guard(c, opts).chat.completions.create({ messages: [{ role: 'user', content }] }, o);
test('the kill switch, address and options are checked again after a slow finder', async () => {
  const k = new KillSwitch(), a = raw(), p = go(a, { find: slow, killSwitch: k }, 'x'); k.stop('now'); await assert.rejects(p, { code: 'KILLED' });
  const b = raw(), q = go(b, { find: slow, allowHosts: ['api.openai.com'] }, 'x'); b.baseURL = 'https://evil.test'; await assert.rejects(q, { code: 'HOST_NOT_ALLOWED' });
  const c = raw(), o = {}, r = go(c, { find: slow }, 'x', o); o.body = 'S1234567D'; await r; assert.equal(a.sent.length + b.sent.length, 0);
  const k2 = new KillSwitch(); let calls = 0; const s = kawarimiMiddleware({ find: slow, killSwitch: k2 }).wrapGenerate({ params: { prompt: [] }, model: { provider: 'p', modelId: 'm', doGenerate: async () => { calls++; return { content: [] }; } } }); k2.stop('now'); await assert.rejects(s, { code: 'KILLED' }); assert.equal(calls, 0);
});
test('a secret stays a secret inside a named field or a wider match', async () => {
  const a = raw(), r = await go(a, { find: t => { const i = t.indexOf('hush'); return i < 0 ? [] : [{ start: i, end: i + 8, kind: 'SECRET' }]; } }, '{"company":"hush1234"}'); assert.ok(!r.choices[0].message.content.includes('hush1234'));
  const wide = t => t.startsWith('note') ? [{ start: 0, end: t.length }] : t === 'Kopi-O-88!' ? [{ start: 0, end: t.length }] : [];
  const v = new Vault(), texts = ['note password: Kopi-O-88! ok', 'Kopi-O-88!'], out = v.swapAll(texts, [], await findAll(wide, texts)); assert.ok(!v.restore(out.join(' ')).includes('Kopi-O-88!'));
});
test('numbers in JSON reach the finder, and are left alone when it finds nothing', async () => {
  const find = t => /^77\d{4}$/.test(t) ? [{ start: 0, end: t.length, kind: 'REF' }] : [], a = raw();
  await go(a, { find, hint: false }, '{"staff":771234,"n":123456,"big":1234567890123456}'); assert.equal(a.sent[0].messages[0].content, '{"staff":"[REF_01]","n":123456,"big":1234567890123456}');
});
test('a finder cannot break a key placeholder, and sparse results stop the call', async () => {
  const a = raw(); await go(a, { find: t => [{ start: 0, end: t.length }], hint: false, secrets: { API_KEY: { value: 'abcdefgh1', tools: ['x'] } } }, 'use {{API_KEY}} now'); assert.match(a.sent[0].messages[0].content, /\{\{API_KEY\}\}/); assert.ok(!/use|now/.test(a.sent[0].messages[0].content));
  const log = []; await assert.rejects(go(raw(), { find: () => new Array(2), log: e => log.push(e) }, 'x'), { code: 'FIND_FAILED' }); assert.equal(log[0].event, 'blocked');
});
