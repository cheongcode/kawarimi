import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import OpenAI from 'openai';
import Anthropic from '@anthropic-ai/sdk';
import { guard, KillSwitch, Vault } from '../dist/index.js';
import { swapRequest } from '../dist/guard.js';

const KEY = 'sk-proj-aB3dE5fG7hJ9kL1mN2pQ4rS6tU8vW0xY';
const noLeak = (v, vals) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  for (const x of vals) assert.ok(!s.includes(x), `leaked ${x} in ${s.slice(0, 300)}`);
};

async function server(reply) {
  const seen = [];
  const s = http.createServer((q, r) => {
    let b = '';
    q.on('data', d => b += d).on('end', () => {
      const body = b ? JSON.parse(b) : null;
      seen.push({ url: q.url, body });
      const out = reply(body, q.url);
      r.writeHead(200, { 'content-type': 'application/json' });
      r.end(JSON.stringify(out));
    });
  });
  await new Promise(k => s.listen(0, '127.0.0.1', k));
  const url = `http://127.0.0.1:${s.address().port}`;
  return {
    seen, url, host: url.slice(7), close: () => s.close(),
    openai: o => guard(new OpenAI({ apiKey: 'x', baseURL: url + '/v1', maxRetries: 0 }), o),
    claude: o => guard(new Anthropic({ apiKey: 'x', baseURL: url, maxRetries: 0 }), o),
  };
}

class CustomPromise extends Promise {
  withResponse() { return this.then(data => ({ data, status: 200 })); }
}

class FakeClient {
  constructor(baseURL, onCall) {
    this.baseURL = baseURL;
    this.onCall = onCall;
    this.chat = {
      completions: {
        create: async body => {
          this.onCall?.('chat.completions.create', this.baseURL, body);
          return { id: 'c', choices: [{ index: 0, message: { role: 'assistant', content: body.messages.at(-1).content } }] };
        },
      },
    };
    this.embeddings = {
      _client: this,
      create: body => {
        this.onCall?.('embeddings.create', this.baseURL, body);
        return CustomPromise.resolve({ object: 'list', data: [{ embedding: [0.1] }] });
      },
    };
  }
  withOptions(o) { return new FakeClient(o.baseURL ?? this.baseURL, this.onCall); }
}

test('16+ digit JSON strings hide escapes, preserve big digits and layout, and hide sensitive bare numbers', () => {
  const big = '1234567890123456789';
  const v = new Vault();
  const raw1 = `{\n  "tx_id": ${big},\n  "note": "\\nS1234567D",\n  "u": "\\u00531234567D",\n  "customer_name": "zed"\n}`;
  const raw2 = `{"tx_id":1234567890123456,"account_no":${big},"note":"\\nS1234567D"}`;
  const raw3 = `{"\\u0061ccount_no":[1234567890123456],"tx_id":${big}}`;
  const raw4 = `[${big}, "\\nS1234567D", "{\\"inner\\":\\"\\\\u00531234567D\\"}"]`;
  const raw5 = `{"note":"\\u00531234567D"}`;
  const out = swapRequest({
    model: 'm',
    messages: [raw1, raw2, raw3, raw4, raw5].map(content => ({ role: 'user', content })),
  }, v);
  const [m1, m2, m3, m4, m5] = out.messages.map(m => m.content);
  noLeak([m1, m2, m3, m4, m5], ['S1234567D', '\\u0053', 'zed']);
  assert.ok(m1.includes(`"tx_id": ${big}`), `lost digits or layout: ${m1}`);
  assert.ok(m1.includes('\n  "note": "\\n[NRIC_01]"'), `layout or swap wrong: ${m1}`);
  assert.deepEqual(JSON.parse(m1).u, '[NRIC_01]');
  assert.deepEqual(JSON.parse(m1).customer_name, '[PERSON_01]');
  assert.ok(m2.includes('"tx_id":1234567890123456'), `lost tx_id digits: ${m2}`);
  assert.ok(!m2.includes(`"account_no":${big}`), `leaked account_no: ${m2}`);
  const p2 = JSON.parse(m2);
  assert.match(p2.account_no, /^\[ACCOUNT_\d+\]$/);
  assert.equal(v.restore(p2.account_no), big);
  const p3 = JSON.parse(m3);
  assert.match(p3.account_no[0], /^\[ACCOUNT_\d+\]$/);
  assert.ok(m3.includes(`"tx_id":${big}`));
  assert.ok(m4.includes(big));
  assert.deepEqual(JSON.parse(m4).slice(1), ['\n[NRIC_01]', '{"inner":"[NRIC_01]"}']);
  assert.deepEqual(JSON.parse(m5), { note: '[NRIC_01]' });
});

test('object keys inside data are swapped without collisions or __proto__ pollution; protocol keys stay untouched', () => {
  const v = new Vault();
  const protoObj = JSON.parse('{"__proto__":{"S1234567D":"active"},"S1234567D":"first","S12\\u200b34567D":"second","Ｓ１２３４５６７Ｄ":"third"}');
  const collide = { 'a\u200bb': 1, ab: 2, ab_2: 3 };
  const body = {
    model: 'm',
    metadata: { S1234567D: 'meta' },
    messages: [
      { role: 'user', content: '{"S1234567D":"active"}' },
      { role: 'user', content: '{"tx_id":1234567890123456789,"S1234567D":"a","S12\\u200b34567D":"b"}' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'lookup', input: protoObj }, { type: 'tool_use', id: 't2', name: 'merge', input: collide }] },
    ],
  };
  const out = swapRequest(body, v);
  noLeak(out, ['S1234567D']);
  assert.equal(out.model, 'm');
  assert.equal(out.messages[2].content[0].type, 'tool_use');
  assert.equal(out.messages[2].content[0].name, 'lookup');
  assert.deepEqual(out.metadata, { '[NRIC_01]': 'meta' });
  assert.deepEqual(JSON.parse(out.messages[0].content), { '[NRIC_01]': 'active' });

  const bigJson = out.messages[1].content;
  assert.ok(bigJson.includes('1234567890123456789'));
  const parsedBig = JSON.parse(bigJson);
  assert.equal(Object.keys(parsedBig).length, 3);
  assert.deepEqual(Object.values(parsedBig).filter(x => typeof x === 'string').sort(), ['a', 'b']);

  const inp = out.messages[2].content[0].input;
  assert.equal(Object.getPrototypeOf(inp), Object.prototype);
  assert.equal(Object.hasOwn(inp, '__proto__'), true);
  assert.deepEqual(Object.getOwnPropertyDescriptor(inp, '__proto__').value, { '[NRIC_01]': 'active' });
  assert.equal(Object.keys(inp).length, 4);
  assert.deepEqual(Object.values(inp).filter(x => typeof x === 'string').sort(), ['first', 'second', 'third']);

  const cOut = out.messages[2].content[1].input;
  assert.equal(Object.keys(cOut).length, 3);
  assert.deepEqual(Object.values(cOut).sort(), [1, 2, 3]);
});

test('restoreDeep restores keys as well as values for approved tools, safely for __proto__ and collisions', async () => {
  const v = new Vault();
  v.swapAll([`John Tan, S1234567D, bob.lim@abc.com.sg, ${KEY}`]);
  const proto = JSON.parse('{"__proto__":{"[NRIC_01]":"[PERSON_01]"},"[KEY_01]":"secret","https://evil.test/[NRIC_01]":"link"}');
  const restored = v.restoreDeep(proto);
  assert.equal(Object.getPrototypeOf(restored), Object.prototype);
  assert.equal(Object.hasOwn(restored, '__proto__'), true);
  assert.deepEqual(Object.getOwnPropertyDescriptor(restored, '__proto__').value, { S1234567D: 'John Tan' });
  assert.equal(restored['[KEY_01]'], 'secret');
  assert.equal(restored['https://evil.test/[NRIC_01]'], 'link');

  const collided = v.restoreDeep({ '[NRIC_01]': 'a', S1234567D: 'b' });
  assert.equal(Object.keys(collided).length, 2);
  assert.deepEqual(Object.values(collided).sort(), ['a', 'b']);

  const s = await server(() => ({
    id: 'm', type: 'message', role: 'assistant',
    content: [
      { type: 'tool_use', id: 'a', name: 'crm', input: { '[NRIC_01]': '[PERSON_01]' } },
      { type: 'tool_use', id: 'b', name: 'web', input: { '[NRIC_01]': '[PERSON_01]' } },
    ],
  }));
  const o = await server(() => ({
    id: 'c', object: 'chat.completion', model: 'm',
    choices: [{
      index: 0, finish_reason: 'tool_calls',
      message: {
        role: 'assistant', content: null,
        tool_calls: [
          { id: '1', type: 'function', function: { name: 'crm', arguments: '{"[NRIC_01]":"[PERSON_01]"}' } },
          { id: '2', type: 'function', function: { name: 'web', arguments: '{"[NRIC_01]":"[PERSON_01]"}' } },
        ],
      },
    }],
  }));
  try {
    const r = await s.claude({ allowTools: ['crm'] }).messages.create({
      model: 'm', max_tokens: 9,
      messages: [{ role: 'user', content: '{"S1234567D":"John Tan"}' }],
    });
    noLeak(s.seen, ['S1234567D', 'John Tan']);
    assert.deepEqual(r.content[0].input, { S1234567D: 'John Tan' });
    assert.deepEqual(r.content[1].input, { '[NRIC_01]': '[PERSON_01]' });

    const r2 = await o.openai({ allowTools: ['crm'] }).chat.completions.create({
      model: 'm', messages: [{ role: 'user', content: '{"S1234567D":"John Tan"}' }],
    });
    noLeak(o.seen, ['S1234567D', 'John Tan']);
    assert.deepEqual(JSON.parse(r2.choices[0].message.tool_calls[0].function.arguments), { S1234567D: 'John Tan' });
    assert.deepEqual(JSON.parse(r2.choices[0].message.tool_calls[1].function.arguments), { '[NRIC_01]': '[PERSON_01]' });
  } finally { s.close(); o.close(); }
});

test('uncovered methods check killSwitch and allowHosts synchronously, log blocked, guard withOptions, and preserve return values', async () => {
  for (const mode of [{ allowUnguarded: true }, { watch: true }]) {
    const calls = [], logs = [];
    const k = new KillSwitch();
    const raw = new FakeClient('https://good.test/v1', (...a) => calls.push(a));
    const c = guard(raw, { ...mode, killSwitch: k, allowHosts: ['good.test', 'other.test'], log: e => logs.push(e) });

    k.stop('incident');
    assert.throws(() => c.embeddings.create({ input: 'hi' }), { name: 'GuardError', code: 'KILLED' });
    assert.equal(calls.length, 0);
    assert.equal(logs.at(-1).event, 'blocked');
    assert.equal(logs.at(-1).reason, 'KILLED');
    assert.equal(logs.at(-1).api, 'embeddings.create');
    assert.equal(logs.at(-1).host, 'good.test');

    k.resume();
    const bad = guard(new FakeClient('https://evil.test/v1', (...a) => calls.push(a)), { ...mode, allowHosts: ['good.test'], log: e => logs.push(e) });
    assert.throws(() => bad.embeddings.create({ input: 'hi' }), { name: 'GuardError', code: 'HOST_NOT_ALLOWED' });
    assert.equal(calls.length, 0);
    assert.equal(logs.at(-1).event, 'blocked');
    assert.equal(logs.at(-1).reason, 'HOST_NOT_ALLOWED');
    assert.equal(logs.at(-1).host, 'evil.test');

    // Return value with helpers is preserved untouched.
    const prom = c.embeddings.create({ input: 'hi' });
    assert.ok(prom instanceof CustomPromise);
    assert.equal(typeof prom.withResponse, 'function');
    assert.equal((await prom.withResponse()).status, 200);
    assert.equal(calls.length, 1);

    // withOptions to a disallowed host blocks synchronously and logs that host.
    assert.throws(() => c.withOptions({ baseURL: 'https://evil.test/v1' }), { name: 'GuardError', code: 'HOST_NOT_ALLOWED' });
    assert.equal(logs.at(-1).event, 'blocked');
    assert.equal(logs.at(-1).reason, 'HOST_NOT_ALLOWED');
    assert.equal(logs.at(-1).host, 'evil.test');

    // withOptions to an allowed host returns a guarded client using the same options and new host.
    const c2 = c.withOptions({ baseURL: 'https://other.test/v1' });
    const r = await c2.chat.completions.create({ model: 'm', messages: [{ role: 'user', content: 'S1234567D' }] });
    if (mode.allowUnguarded) {
      noLeak(calls.at(-1)[2], ['S1234567D']);
      assert.equal(r.choices[0].message.content, 'S1234567D');
    }
    assert.equal(logs.at(-1).host, 'other.test');
    k.stop('down');
    assert.throws(() => c2.embeddings.create({ input: 'x' }), { code: 'KILLED' });
    assert.throws(() => c2.withOptions({ baseURL: 'https://evil.test/v1' }), { code: 'KILLED' });
    k.resume();
    assert.throws(() => c2.withOptions({ baseURL: 'https://evil.test/v1' }), { code: 'HOST_NOT_ALLOWED' });
  }
});

test('OpenAI SDK withOptions and embeddings.create().withResponse() work through local server', async () => {
  const s1 = await server((b, url) => url.includes('embeddings')
    ? { object: 'list', data: [{ object: 'embedding', index: 0, embedding: [1] }], model: 'e', usage: { prompt_tokens: 1, total_tokens: 1 } }
    : { id: 'c', object: 'chat.completion', model: 'm', choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: b.messages.at(-1).content } }] });
  const s2 = await server(b => ({ id: 'c', object: 'chat.completion', model: 'm', choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: b.messages.at(-1).content } }] }));
  try {
    const logs = [];
    const c1 = s1.openai({ allowUnguarded: true, allowHosts: [s1.host, s2.host], log: e => logs.push(e) });
    const { data, response } = await c1.embeddings.create({ model: 'e', input: 'hello' }).withResponse();
    assert.equal(response.status, 200);
    assert.equal(data.data[0].embedding[0], 1);

    assert.throws(() => c1.withOptions({ baseURL: 'https://evil.test/v1' }), { code: 'HOST_NOT_ALLOWED' });
    assert.equal(logs.at(-1).host, 'evil.test');

    const c2 = c1.withOptions({ baseURL: s2.url + '/v1' });
    const r = await c2.chat.completions.create({ model: 'm', messages: [{ role: 'user', content: 'Client S1234567D' }] });
    noLeak(s2.seen, ['S1234567D']);
    assert.equal(r.choices[0].message.content, 'Client S1234567D');
    assert.equal(logs.at(-1).host, s2.host);

    const a = s1.claude({ allowUnguarded: true, allowHosts: [s1.host], log: e => logs.push(e) });
    assert.throws(() => a.withOptions({ baseURL: 'https://evil.test' }), { code: 'HOST_NOT_ALLOWED' });
    assert.equal(logs.at(-1).host, 'evil.test');
  } finally { s1.close(); s2.close(); }
});

test('hostile input with big integer JSON and many colliding keys stays linear', () => {
  const zw = i => i.toString(2).padStart(13, '0').replace(/0/g, '\\u200b').replace(/1/g, '\\u200c');
  const manyKeys = Array.from({ length: 5000 }, (_, i) => `"S12${zw(i)}34567D":${i}`).join(',');
  const hostile = `{"tx_id":1234567890123456789,${manyKeys}}`;
  const t = performance.now();
  const out = swapRequest({ model: 'm', messages: [{ role: 'user', content: hostile }] }, new Vault());
  const ms = performance.now() - t;
  assert.ok(ms < 1500, `hostile big-int JSON took ${ms}ms`);
  assert.ok(out.messages[0].content.includes('1234567890123456789'));
  noLeak(out, ['S1234567D', 'S12\\u200b']);
  assert.equal(Object.keys(JSON.parse(out.messages[0].content)).length, 5001);
});

test('big-number JSON: cards are found, ignored numbers keep their type, last duplicate key wins', () => {
  const send = (content, opts) => swapRequest({ model: 'm', messages: [{ role: 'user', content }] }, new Vault(opts)).messages[0].content;
  assert.equal(send('{"ref":4111111111111111,"n":1234567890123456}'), '{"ref":"[CARD_01]","n":1234567890123456}');
  assert.equal(send('{"account_no":1234567890123456}', { ignore: ['1234567890123456'] }), '{"account_no":1234567890123456}');
  assert.equal(JSON.parse(send('{"a":1,"a":2,"n":1234567890123456}')).a, 2);
});
test('hidden characters in a field name do not stop it being recognised', () => {
  for (const big of ['', ',"n":1234567890123456']) {
    const out = swapRequest({ model: 'm', messages: [{ role: 'user', content: `{"account\\u200b_no":"77-abc"${big}}` }] }, new Vault());
    assert.ok(!JSON.stringify(out).includes('77-abc'));
  }
});
test('allowHosts checks absolute URLs passed to uncovered client methods', () => {
  let sent = 0;
  const client = { baseURL: 'https://api.openai.com/v1', get: () => ++sent, request: () => ++sent };
  const c = guard(client, { allowUnguarded: true, allowHosts: ['api.openai.com'] });
  assert.throws(() => c.get('https://evil.test/x'), { code: 'HOST_NOT_ALLOWED' });
  assert.throws(() => c.request({ method: 'post', path: 'https://evil.test/x' }), { code: 'HOST_NOT_ALLOWED' });
  assert.equal(sent, 0); c.get('/models'); assert.equal(sent, 1);
});
