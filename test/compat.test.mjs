import { test } from 'node:test'; import assert from 'node:assert/strict'; import http from 'node:http';
import OpenAI from 'openai'; import Anthropic from '@anthropic-ai/sdk';
import { guard, KillSwitch, Vault } from '../dist/index.js';

const KEY = 'sk-proj-aB3dE5fG7hJ9kL1mN2pQ4rS6tU8vW0xY';
const REAL = ['S1234567D', 'bob.lim@abc.com.sg', '91234567', 'John Tan', KEY];
const PROMPT = `Client John Tan, NRIC S1234567D, email bob.lim@abc.com.sg, call 91234567. key ${KEY}`;
const noLeak = (s, vals = REAL) => { const t = typeof s === 'string' ? s : JSON.stringify(s); for (const v of vals) assert.ok(!t.includes(v), `leaked ${v} in ${t.slice(0, 300)}`); };

async function server(reply, { status = 200, headers = {} } = {}) {
  const seen = [];
  const s = http.createServer((q, r) => {
    let b = '';
    q.on('data', d => b += d).on('end', () => {
      const body = JSON.parse(b); seen.push(body);
      if (status >= 400) { r.writeHead(status, { 'content-type': 'application/json', ...headers }); r.end(JSON.stringify({ error: { message: 'boom', type: 'server_error' } })); return; }
      const out = reply(body);
      if (Array.isArray(out)) {
        r.writeHead(200, { 'content-type': 'text/event-stream', ...headers });
        for (const e of out) r.write((e.type ? `event: ${e.type}\n` : '') + `data: ${JSON.stringify(e)}\n\n`);
        if (out.length && !out[0].type) r.write('data: [DONE]\n\n');
        r.end();
      } else {
        r.writeHead(200, { 'content-type': 'application/json', ...headers });
        r.end(JSON.stringify(out));
      }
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
const chat = (content) => ({ id: 'c', object: 'chat.completion', model: 'm', choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }] });
const userText = b => b.messages.at(-1).content;
const ask = (c, content = PROMPT, extra = {}) => c.chat.completions.create({ model: 'm', messages: [{ role: 'user', content }], ...extra });
const split = (s, n = 4) => { const o = []; for (let i = 0; i < s.length; i += n) o.push(s.slice(i, i + n)); return o; };
const readNDJSON = async rs => {
  const dec = new TextDecoder(); let buf = '';
  for await (const chunk of rs) buf += dec.decode(chunk, { stream: true });
  buf += dec.decode();
  return buf.trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
};
async function withClearSpy(fn) {
  const orig = Vault.prototype.clear;
  let cleared = 0;
  Vault.prototype.clear = function () { orig.call(this); assert.equal(this.size, 0); cleared++; };
  try { return await fn(() => cleared, () => { cleared = 0; }); }
  finally { Vault.prototype.clear = orig; }
}

test('withResponse restores data (non-streaming and streaming), executes eagerly once, and asResponse rejects NOT_COVERED', async () => {
  const oai = await server(b => b.stream
    ? [...split('Hi [PERSON_01]').map(content => ({ choices: [{ index: 0, delta: { content }, finish_reason: null }] })), { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }]
    : b.input
      ? { id: 'r', object: 'response', output: [{ type: 'message', content: [{ type: 'output_text', text: 'Resp [PERSON_01]', annotations: [] }] }] }
      : chat('Chat ' + userText(b)),
    { headers: { 'x-request-id': 'req-oai-1' } });
  const ant = await server(b => b.stream
    ? [{ type: 'message_start', message: { id: 'm', content: [] } }, { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, ...split('Hi [PERSON_01]').map(text => ({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } })), { type: 'content_block_stop', index: 0 }, { type: 'message_stop' }]
    : { id: 'm', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'Claude [PERSON_01]' }] },
    { headers: { 'request-id': 'req-ant-1' } });
  try {
    const oc = oai.openai();
    // Eager call and single execution even if both promise and withResponse() are used.
    const req = ask(oc);
    for (let i = 0; i < 200 && !oai.seen.length; i++) await new Promise(r => setTimeout(r, 10));
    assert.equal(oai.seen.length, 1);
    const { data: d1, response: r1, request_id: id1 } = await req.withResponse();
    const d1Direct = await req;
    assert.equal(oai.seen.length, 1);
    assert.equal(d1Direct, d1);
    assert.equal(id1, 'req-oai-1');
    assert.ok(r1 instanceof Response);
    assert.ok(d1.choices[0].message.content.includes('John Tan'));
    noLeak(oai.seen);

    const { data: respData, request_id: respId } = await oc.responses.create({ model: 'm', input: PROMPT }).withResponse();
    assert.equal(respData.output_text, 'Resp John Tan');
    assert.equal(respId, 'req-oai-1');

    const { data: oStream, response: rs1, request_id: sid1 } = await ask(oc, PROMPT, { stream: true }).withResponse();
    assert.equal(sid1, 'req-oai-1');
    assert.ok(rs1 instanceof Response);
    let oText = '';
    for await (const ch of oStream) oText += ch.choices[0]?.delta?.content ?? '';
    assert.equal(oText, 'Hi John Tan');

    const ac = ant.claude();
    const { data: aData, response: aResp, request_id: aId } = await ac.messages.create({ model: 'm', max_tokens: 9, messages: [{ role: 'user', content: PROMPT }] }).withResponse();
    assert.equal(aData.content[0].text, 'Claude John Tan');
    assert.equal(aId, 'req-ant-1');
    assert.ok(aResp instanceof Response);
    noLeak(ant.seen);

    const { data: aStream, request_id: aSid } = await ac.messages.create({ model: 'm', max_tokens: 9, stream: true, messages: [{ role: 'user', content: PROMPT }] }).withResponse();
    assert.equal(aSid, 'req-ant-1');
    let aText = '';
    for await (const e of aStream) aText += e.delta?.text ?? '';
    assert.equal(aText, 'Hi John Tan');

    await assert.rejects(ask(oc).asResponse(), { code: 'NOT_COVERED' });
    await assert.rejects(oc.responses.create({ model: 'm', input: PROMPT }).asResponse(), { code: 'NOT_COVERED' });
    await assert.rejects(ac.messages.create({ model: 'm', max_tokens: 9, messages: [{ role: 'user', content: PROMPT }] }).asResponse(), { code: 'NOT_COVERED' });
  } finally {
    oai.close(); ant.close();
  }
});

test('watch mode preserves SDK withResponse() and asResponse() behaviour', async () => {
  const oai = await server(b => chat('Echo ' + userText(b)), { headers: { 'x-request-id': 'w-oai' } });
  const ant = await server(() => ({ id: 'm', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'Raw' }] }), { headers: { 'request-id': 'w-ant' } });
  try {
    const oc = oai.openai({ watch: true });
    const wr1 = await ask(oc).withResponse();
    assert.equal(wr1.request_id, 'w-oai');
    assert.ok(wr1.response instanceof Response);
    assert.equal(wr1.data.choices[0].message.content, 'Echo ' + PROMPT);

    const raw1 = await ask(oc).asResponse();
    assert.ok(raw1 instanceof Response);
    const body1 = await raw1.json();
    assert.equal(body1.choices[0].message.content, 'Echo ' + PROMPT);

    const ac = ant.claude({ watch: true });
    const wr2 = await ac.messages.create({ model: 'm', max_tokens: 9, messages: [{ role: 'user', content: PROMPT }] }).withResponse();
    assert.equal(wr2.request_id, 'w-ant');
    assert.equal(wr2.data.content[0].text, 'Raw');

    const raw2 = await ac.messages.create({ model: 'm', max_tokens: 9, messages: [{ role: 'user', content: PROMPT }] }).asResponse();
    assert.ok(raw2 instanceof Response);
    assert.equal((await raw2.json()).content[0].text, 'Raw');

    await assert.rejects(ask(oai.openai({ watch: true, allowHosts: ['api.openai.com'] })).withResponse(), { code: 'HOST_NOT_ALLOWED' });
    await assert.rejects(ask(oai.openai({ watch: true, allowHosts: ['api.openai.com'] })).asResponse(), { code: 'HOST_NOT_ALLOWED' });
  } finally {
    oai.close(); ant.close();
  }
});

test('no unhandled rejections when only one of the promises is used and handled', async () => {
  const unhandled = [];
  const onUnhandled = err => unhandled.push(err);
  process.on('unhandledRejection', onUnhandled);
  const fail = await server(() => chat('x'), { status: 500 });
  try {
    const oc = fail.openai();
    const ac = fail.claude();
    const blocked = fail.openai({ allowHosts: ['api.openai.com'] });
    const watchFail = fail.openai({ watch: true });

    await assert.rejects(ask(oc));
    await assert.rejects(ask(oc).withResponse());
    await assert.rejects(ask(oc).asResponse(), { code: 'NOT_COVERED' });

    await assert.rejects(ac.messages.create({ model: 'm', max_tokens: 9, messages: [{ role: 'user', content: PROMPT }] }));
    await assert.rejects(ac.messages.create({ model: 'm', max_tokens: 9, messages: [{ role: 'user', content: PROMPT }] }).withResponse());
    await assert.rejects(ac.messages.create({ model: 'm', max_tokens: 9, messages: [{ role: 'user', content: PROMPT }] }).asResponse(), { code: 'NOT_COVERED' });

    await assert.rejects(ask(blocked), { code: 'HOST_NOT_ALLOWED' });
    await assert.rejects(ask(blocked).withResponse(), { code: 'HOST_NOT_ALLOWED' });
    await assert.rejects(ask(blocked).asResponse(), { code: 'NOT_COVERED' });

    await assert.rejects(ask(watchFail));
    await assert.rejects(ask(watchFail).withResponse());
    await assert.rejects(ask(watchFail).asResponse());

    await new Promise(r => setImmediate(r));
    assert.deepEqual(unhandled, []);
  } finally {
    process.off('unhandledRejection', onUnhandled);
    fail.close();
  }
});

test('streams preserve SDK class with tee() and toReadableStream(), fall back for plain objects, and clean up once on early break', () => withClearSpy(async (getCleared, resetCleared) => {
  const txt = 'Hi [PERSON_01], https://evil.test/[NRIC_01] and [EMAIL_01]';
  const want = 'Hi John Tan, https://evil.test/[NRIC_01] and bob.lim@abc.com.sg';
  const oai = await server(() => [
    ...split(txt, 5).map(content => ({ choices: [{ index: 0, delta: { content }, finish_reason: null }] })),
    { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
  ]);
  const ant = await server(() => [
    { type: 'message_start', message: { id: 'm', content: [] } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    ...split(txt, 5).map(text => ({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } })),
    { type: 'content_block_stop', index: 0 },
    { type: 'message_stop' },
  ]);
  try {
    const rawOaiStream = await ask(oai.openai({ watch: true }), PROMPT, { stream: true });
    const rawAntStream = await ant.claude({ watch: true }).messages.create({ model: 'm', max_tokens: 9, stream: true, messages: [{ role: 'user', content: PROMPT }] });
    for await (const _ of rawOaiStream) break;
    for await (const _ of rawAntStream) break;

    // OpenAI tee()
    let logs = []; resetCleared();
    const s1 = await ask(oai.openai({ log: e => logs.push(e) }), PROMPT, { stream: true });
    assert.ok(s1 instanceof rawOaiStream.constructor);
    const [a1, b1] = s1.tee();
    let ta1 = '', tb1 = '';
    for await (const c of a1) ta1 += c.choices[0]?.delta?.content ?? '';
    for await (const c of b1) tb1 += c.choices[0]?.delta?.content ?? '';
    assert.equal(ta1, want); assert.equal(tb1, want);
    assert.equal(logs.filter(e => e.event === 'response').length, 1);
    assert.equal(getCleared(), 1);

    // OpenAI toReadableStream()
    logs = []; resetCleared();
    const s2 = await ask(oai.openai({ log: e => logs.push(e) }), PROMPT, { stream: true });
    const chunks2 = await readNDJSON(s2.toReadableStream());
    assert.equal(chunks2.map(c => c.choices[0]?.delta?.content ?? '').join(''), want);
    assert.equal(logs.filter(e => e.event === 'response').length, 1);
    assert.equal(getCleared(), 1);

    // OpenAI early break
    logs = []; resetCleared();
    const s3 = await ask(oai.openai({ log: e => logs.push(e) }), PROMPT, { stream: true });
    for await (const _ of s3) break;
    assert.equal(logs.filter(e => e.event === 'response').length, 1);
    assert.equal(getCleared(), 1);

    // OpenAI early cancel on toReadableStream before reading
    logs = []; resetCleared();
    const s4 = await ask(oai.openai({ log: e => logs.push(e) }), PROMPT, { stream: true });
    await s4.toReadableStream().cancel();
    assert.equal(logs.filter(e => e.event === 'response').length, 1);
    assert.equal(getCleared(), 1);

    // OpenAI tee() early break on both branches
    logs = []; resetCleared();
    const s5 = await ask(oai.openai({ log: e => logs.push(e) }), PROMPT, { stream: true });
    const [a5, b5] = s5.tee();
    for await (const _ of a5) break;
    for await (const _ of b5) break;
    assert.equal(logs.filter(e => e.event === 'response').length, 1);
    assert.equal(getCleared(), 1);

    // Anthropic tee()
    logs = []; resetCleared();
    const as1 = await ant.claude({ log: e => logs.push(e) }).messages.create({ model: 'm', max_tokens: 9, stream: true, messages: [{ role: 'user', content: PROMPT }] });
    assert.ok(as1 instanceof rawAntStream.constructor);
    const [aa1, ab1] = as1.tee();
    let ua1 = '', ub1 = '';
    for await (const e of aa1) ua1 += e.delta?.text ?? '';
    for await (const e of ab1) ub1 += e.delta?.text ?? '';
    assert.equal(ua1, want); assert.equal(ub1, want);
    assert.equal(logs.filter(e => e.event === 'response').length, 1);
    assert.equal(getCleared(), 1);

    // Anthropic toReadableStream()
    logs = []; resetCleared();
    const as2 = await ant.claude({ log: e => logs.push(e) }).messages.create({ model: 'm', max_tokens: 9, stream: true, messages: [{ role: 'user', content: PROMPT }] });
    const aChunks2 = await readNDJSON(as2.toReadableStream());
    assert.equal(aChunks2.map(e => e.delta?.text ?? '').join(''), want);
    assert.equal(logs.filter(e => e.event === 'response').length, 1);
    assert.equal(getCleared(), 1);

    // Anthropic early break
    logs = []; resetCleared();
    const as3 = await ant.claude({ log: e => logs.push(e) }).messages.create({ model: 'm', max_tokens: 9, stream: true, messages: [{ role: 'user', content: PROMPT }] });
    for await (const _ of as3) break;
    assert.equal(logs.filter(e => e.event === 'response').length, 1);
    assert.equal(getCleared(), 1);

    // Fallback when r is a plain object rather than an SDK Stream class
    const ctrl = new AbortController();
    const plainClient = {
      baseURL: 'http://127.0.0.1',
      chat: {
        completions: {
          create: async () => ({
            controller: ctrl,
            async *[Symbol.asyncIterator]() {
              yield { choices: [{ index: 0, delta: { content: 'Hello [PERSON_01]' }, finish_reason: null }] };
              yield { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] };
            },
          }),
        },
      },
    };
    logs = []; resetCleared();
    const ps = await ask(guard(plainClient, { log: e => logs.push(e) }), PROMPT, { stream: true });
    assert.equal(ps.controller, ctrl);
    assert.equal(Object.getPrototypeOf(ps), Object.prototype);
    let pt = '';
    for await (const c of ps) pt += c.choices[0]?.delta?.content ?? '';
    assert.equal(pt, 'Hello John Tan');
    assert.equal(logs.filter(e => e.event === 'response').length, 1);
    assert.equal(getCleared(), 1);
  } finally {
    oai.close(); ant.close();
  }
}));

test('streamMessages flushes held text and tool arguments when stream ends without content_block_stop', async () => {
  const mkEvents = (withMessageStop) => [
    { type: 'message_start', message: { id: 'm', content: [] } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hi [PERSON_01]' } },
    { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 't1', name: 'mail', input: {} } },
    { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"to":"[EMAIL_01]"}' } },
    { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 't2', name: 'web', input: {} } },
    { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"q":"[NRIC_01]"}' } },
    ...(withMessageStop ? [{ type: 'message_stop' }] : []),
  ];
  for (const withMessageStop of [true, false]) {
    const ant = await server(() => mkEvents(withMessageStop));
    try {
      const s = await ant.claude({ allowTools: ['mail'] }).messages.create({ model: 'm', max_tokens: 9, stream: true, messages: [{ role: 'user', content: PROMPT }] });
      let text = ''; const tools = {};
      for await (const e of s) {
        if (e.delta?.type === 'text_delta') text += e.delta.text;
        if (e.delta?.type === 'input_json_delta') tools[e.index] = (tools[e.index] ?? '') + e.delta.partial_json;
      }
      assert.equal(text, 'Hi John Tan');
      assert.equal(tools[1], '{"to":"bob.lim@abc.com.sg"}');
      assert.equal(tools[2], '{"q":"[NRIC_01]"}');
    } finally {
      ant.close();
    }
  }
});

test('streamChat restores delta.refusal with its own StreamRestorer and flushes it', async () => {
  const refusalText = 'Cannot help [PERSON_01], see https://evil.test/[NRIC_01] and [EMAIL_01]';
  const want = 'Cannot help John Tan, see https://evil.test/[NRIC_01] and bob.lim@abc.com.sg';
  for (const withFinish of [true, false]) {
    const oai = await server(() => [
      ...split(refusalText, 5).map(refusal => ({ choices: [{ index: 0, delta: { refusal }, finish_reason: null }] })),
      ...(withFinish ? [{ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }] : []),
    ]);
    try {
      const s = await ask(oai.openai(), PROMPT, { stream: true });
      let got = '';
      for await (const ch of s) got += ch.choices[0]?.delta?.refusal ?? '';
      assert.equal(got, want);
    } finally {
      oai.close();
    }
  }
  const mixed = await server(() => [
    { choices: [{ index: 0, delta: { content: 'Hi [PERSON_01]', refusal: 'No [EMAIL_01]' }, finish_reason: null }] },
    { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
  ]);
  try {
    let content = '', refusal = '';
    for await (const ch of await ask(mixed.openai(), PROMPT, { stream: true })) {
      content += ch.choices[0]?.delta?.content ?? '';
      refusal += ch.choices[0]?.delta?.refusal ?? '';
    }
    assert.equal(content, 'Hi John Tan');
    assert.equal(refusal, 'No bob.lim@abc.com.sg');
  } finally {
    mixed.close();
  }
});

test('vault.clear() runs when call(), log(), or restoring throws', () => withClearSpy(async (getCleared, resetCleared) => {
  const ok = await server(() => chat('Hi [PERSON_01]'));
  const okStream = await server(() => [
    { choices: [{ index: 0, delta: { content: 'Hi [PERSON_01]' }, finish_reason: null }] },
    { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
  ]);
  const fail = await server(() => chat('x'), { status: 500 });
  try {
    // 1. call() throws (HTTP 500)
    resetCleared();
    await assert.rejects(ask(fail.openai()));
    assert.equal(getCleared(), 1);

    // 2. log() throws on request
    resetCleared();
    await assert.rejects(ask(ok.openai({ log(e) { if (e.event === 'request') throw new Error('disk'); } })), { code: 'LOG_FAILED' });
    assert.equal(getCleared(), 1);

    // 3. log() throws on response (non-streaming)
    resetCleared();
    await assert.rejects(ask(ok.openai({ log(e) { if (e.event === 'response') throw new Error('disk'); } })), { code: 'LOG_FAILED' });
    assert.equal(getCleared(), 1);

    // 4. log() throws on response (streaming)
    resetCleared();
    const s = await ask(okStream.openai({ log(e) { if (e.event === 'response') throw new Error('disk'); } }), PROMPT, { stream: true });
    await assert.rejects(async () => { for await (const _ of s) { /* consume */ } }, { code: 'LOG_FAILED' });
    assert.equal(getCleared(), 1);

    // 5. log() throws on error (when call() also throws)
    resetCleared();
    await assert.rejects(ask(fail.openai({ log(e) { if (e.event === 'error') throw new Error('disk'); } })), { code: 'LOG_FAILED' });
    assert.equal(getCleared(), 1);

    // 6. restoring throws (non-streaming frozen response)
    const frozenClient = {
      baseURL: 'http://127.0.0.1',
      chat: { completions: { create: async () => ({ choices: [Object.freeze({ index: 0, message: Object.freeze({ role: 'assistant', content: 'Hi [PERSON_01]' }) })] }) } },
    };
    resetCleared();
    await assert.rejects(ask(guard(frozenClient)));
    assert.equal(getCleared(), 1);

    // 7. restoring throws (streaming frozen delta)
    const frozenStreamClient = {
      baseURL: 'http://127.0.0.1',
      chat: {
        completions: {
          create: async () => ({
            controller: new AbortController(),
            async *[Symbol.asyncIterator]() {
              yield { choices: [{ index: 0, delta: Object.freeze({ content: 'Hi [PERSON_01]' }), finish_reason: null }] };
            },
          }),
        },
      },
    };
    resetCleared();
    const fs = await ask(guard(frozenStreamClient), PROMPT, { stream: true });
    await assert.rejects(async () => { for await (const _ of fs) { /* consume */ } });
    assert.equal(getCleared(), 1);
  } finally {
    ok.close(); okStream.close(); fail.close();
  }
}));

test('streamed withResponse() gives status and headers but not the raw reply', async () => {
  const s = await server(() => [{ id: 'c', object: 'chat.completion.chunk', model: 'm', choices: [{ index: 0, delta: { content: 'Hi [PERSON_01] ' }, finish_reason: 'stop' }] }], { headers: { 'x-request-id': 'r1' } });
  try {
    const { data, response } = await ask(s.openai(), PROMPT, { stream: true }).withResponse();
    assert.equal(response.status, 200); assert.equal(response.headers.get('x-request-id'), 'r1'); assert.equal(response.body, null);
    let out = ''; for await (const c of data) out += c.choices[0].delta.content ?? '';
    assert.equal(out, 'Hi John Tan ');
  } finally { s.close(); }
});
function fakeClaude(events, controller = new AbortController()) {
  let pulls = 0;
  const stream = { controller, async *[Symbol.asyncIterator]() { pulls++; for (const e of events) yield structuredClone(e); } };
  return { pulls: () => pulls, controller, make: o => guard({ baseURL: 'http://x.test', messages: { _client: {}, create: async () => stream } }, o) };
}
const held = [{ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'done [PERSON_01]' } }];
const claudeAsk = c => c.messages.create({ stream: true, messages: [{ role: 'user', content: PROMPT }] });
test('held text is not handed over after an abort or a kill', async () => {
  const collect = async (f, o, stop) => { let out = ''; for await (const e of await claudeAsk(f.make(o))) { out += e.delta?.text ?? ''; if (e.type === 'content_block_delta') stop(); } return out; };
  const a = fakeClaude(held); assert.ok(!(await collect(a, {}, () => a.controller.abort())).includes('John'));
  const killSwitch = new KillSwitch();
  await assert.rejects(collect(fakeClaude(held), { killSwitch }, () => killSwitch.stop('x')), { code: 'KILLED' });
});
test('a second iterator fails without reading the provider again', async () => {
  const f = fakeClaude([]), st = await claudeAsk(f.make({}));
  for await (const _ of st); const before = f.pulls();
  await assert.rejects(async () => { for await (const _ of st); }, { code: 'STREAM_CONSUMED' });
  assert.equal(f.pulls(), before);
});
