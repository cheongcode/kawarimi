import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { generateText, streamText, wrapLanguageModel, tool, jsonSchema, Output, stepCountIs } from 'ai';
import { GuardError, KillSwitch, Vault } from '../dist/index.js';
import { kawarimiMiddleware } from 'kawarimi/ai-sdk';

const KEY = 'sk-proj-aB3dE5fG7hJ9kL1mN2pQ4rS6tU8vW0xY';
const REAL = ['S1234567D', 'bob.lim@abc.com.sg', '91234567', 'John Tan', KEY];
const PROMPT = `Client John Tan, NRIC S1234567D, email bob.lim@abc.com.sg, call 91234567. key ${KEY}`;
const noLeak = (s, vals = REAL) => {
  const t = typeof s === 'string' ? s : JSON.stringify(s);
  for (const v of vals) assert.ok(!t.includes(v), `leaked ${v} in ${t.slice(0, 300)}`);
};

const USAGE = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
};
const FINISH = { unified: 'stop', raw: 'stop' };

function makeModel({ provider = 'mock.chat', modelId = 'mock-1', onGenerate, onStream } = {}) {
  const seen = [];
  const model = {
    specificationVersion: 'v4',
    provider,
    modelId,
    supportedUrls: {},
    async doGenerate(params) {
      seen.push(params);
      if (!onGenerate) return { content: [{ type: 'text', text: 'ok' }], finishReason: FINISH, usage: USAGE, warnings: [] };
      return onGenerate(params, seen.length - 1);
    },
    async doStream(params) {
      seen.push(params);
      if (!onStream) {
        return {
          stream: streamOf([
            { type: 'text-start', id: 't1' },
            { type: 'text-delta', id: 't1', delta: 'ok' },
            { type: 'text-end', id: 't1' },
            { type: 'finish', finishReason: FINISH, usage: USAGE },
          ]),
        };
      }
      return onStream(params, seen.length - 1);
    },
  };
  return { model, seen };
}

function streamOf(parts, { onCancel } = {}) {
  let i = 0;
  return new ReadableStream({
    pull(controller) {
      if (i < parts.length) controller.enqueue(parts[i++]);
      else controller.close();
    },
    cancel(reason) {
      onCancel?.(reason);
    },
  });
}

const chars = s => [...s];
const lastUserText = params => {
  const u = [...params.prompt].reverse().find(m => m.role === 'user');
  return u?.content.find(p => p.type === 'text')?.text ?? '';
};

test('options: allowHosts throws GuardError UNSUPPORTED synchronously', () => {
  assert.throws(
    () => kawarimiMiddleware({ allowHosts: ['api.openai.com'] }),
    e => e instanceof GuardError && e.code === 'UNSUPPORTED',
  );
  assert.throws(
    () => kawarimiMiddleware({ allowHosts: [] }),
    e => e instanceof GuardError && e.code === 'UNSUPPORTED',
  );
});

test('allowProviders: exact match against model.provider', async () => {
  const logs = [];
  const { model, seen } = makeModel({ provider: 'openai.chat', modelId: 'gpt-test' });
  const blocked = wrapLanguageModel({
    model,
    middleware: kawarimiMiddleware({ allowProviders: ['openai'], log: e => logs.push(e) }),
  });
  await assert.rejects(
    generateText({ model: blocked, prompt: PROMPT, maxRetries: 0 }),
    e => e instanceof GuardError && e.code === 'HOST_NOT_ALLOWED',
  );
  assert.equal(seen.length, 0);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].event, 'blocked');
  assert.equal(logs[0].reason, 'HOST_NOT_ALLOWED');
  assert.equal(logs[0].api, 'ai-sdk');
  assert.equal(logs[0].host, 'openai.chat');
  assert.equal(logs[0].model, 'gpt-test');

  const allowed = wrapLanguageModel({
    model,
    middleware: kawarimiMiddleware({ allowProviders: ['openai.chat'] }),
  });
  const res = await generateText({ model: allowed, prompt: PROMPT, maxRetries: 0 });
  assert.equal(res.text, 'ok');
  assert.equal(seen.length, 1);
  noLeak(seen);
});

test('generateText: swaps whole prompt and tool descriptions in one vault, restores text, does not mutate params', async () => {
  const { model, seen } = makeModel({
    onGenerate(params) {
      return {
        content: [{ type: 'text', text: 'Reply: ' + lastUserText(params) }],
        finishReason: FINISH,
        usage: USAGE,
        warnings: [],
        request: { body: { echoed: lastUserText(params) } },
        response: { body: { rawText: 'Reply: ' + lastUserText(params) } },
      };
    },
  });
  const wrapped = wrapLanguageModel({ model, middleware: kawarimiMiddleware() });

  const rawParams = {
    prompt: [
      { role: 'system', content: 'Helping John Tan (S1234567D)', providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } } },
      { role: 'user', content: [{ type: 'text', text: PROMPT, providerOptions: { custom: { keep: 'ok' } } }] },
      {
        role: 'assistant',
        content: [
          { type: 'reasoning', text: 'Thinking about S1234567D', providerOptions: { anthropic: { signature: 'sig-123' } } },
          { type: 'text', text: 'Checking John Tan' },
          {
            type: 'tool-call',
            toolCallId: 'c1',
            toolName: 'lookup',
            input: { customer_name: 'zed', name: 'John Tan', nric: 'S1234567D', phone: 91234567 },
            providerOptions: { openai: { tag: 1 } },
          },
        ],
      },
      {
        role: 'tool',
        content: [
          { type: 'tool-result', toolCallId: 'c1', toolName: 'lookup', output: { type: 'text', value: 'Paid by John Tan S1234567D' } },
          { type: 'tool-result', toolCallId: 'c2', toolName: 'err', output: { type: 'error-text', value: 'Failed for bob.lim@abc.com.sg' } },
          { type: 'tool-result', toolCallId: 'c3', toolName: 'j', output: { type: 'json', value: { customer_name: 'John Tan', nric: 'S1234567D', secret_key: KEY } } },
          { type: 'tool-result', toolCallId: 'c4', toolName: 'ej', output: { type: 'error-json', value: { email: 'bob.lim@abc.com.sg' } } },
          { type: 'tool-result', toolCallId: 'c5', toolName: 'den', output: { type: 'execution-denied', reason: 'Denied for John Tan' } },
          { type: 'tool-result', toolCallId: 'c6', toolName: 'cnt', output: { type: 'content', value: [{ type: 'text', text: 'Call 91234567' }] } },
          { type: 'tool-approval-response', approvalId: 'a1', approved: false, reason: 'No for John Tan' },
        ],
      },
    ],
    tools: [
      {
        type: 'function',
        name: 'lookup',
        description: 'Look up client John Tan at bob.lim@abc.com.sg',
        inputSchema: {
          type: 'object',
          properties: {
            nric: { type: 'string', description: 'NRIC like S1234567D' },
          },
        },
        providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } },
      },
    ],
    providerOptions: { openai: { user: 'opaque' } },
  };
  const copy = structuredClone(rawParams);
  const r = await wrapped.doGenerate(rawParams);

  assert.deepEqual(rawParams, copy);
  // Reasoning passed through unchanged with its providerOptions, so check every other part for noLeak.
  const sent = seen[0];
  const assistantMsg = sent.prompt.find(m => m.role === 'assistant');
  assert.deepEqual(assistantMsg.content[0], copy.prompt[2].content[0]);
  const withoutReasoning = {
    ...sent,
    prompt: sent.prompt.map(m =>
      m.role === 'assistant' ? { ...m, content: m.content.filter(p => p.type !== 'reasoning') } : m,
    ),
  };
  noLeak(withoutReasoning, [...REAL, 'zed']);

  // Same value gets the same tag across system, user, tool messages and tool description.
  const sysContent = sent.prompt.find(m => m.role === 'system' && m.content.startsWith('Helping'))?.content;
  const userContent = lastUserText(sent);
  const toolDesc = sent.tools[0].description;
  const personTag = sysContent.match(/\[PERSON_\d+\]/)?.[0];
  assert.ok(personTag);
  assert.ok(userContent.includes(personTag));
  assert.ok(toolDesc.includes(personTag));
  assert.equal(sent.tools[0].name, 'lookup');
  assert.deepEqual(sent.tools[0].providerOptions, { anthropic: { cacheControl: { type: 'ephemeral' } } });
  assert.deepEqual(sent.providerOptions, { openai: { user: 'opaque' } });

  // Restored text has real PII back except KEY; request/response bodies keep swapped data.
  for (const v of REAL.slice(0, 4)) assert.ok(r.content[0].text.includes(v), `missing ${v}`);
  assert.ok(!r.content[0].text.includes(KEY));
  noLeak(r.request.body);
  noLeak(r.response.body);
});

test('generateText: one fresh vault per call, structured output and structuredOutputText', async () => {
  const { model, seen } = makeModel({
    onGenerate(params, idx) {
      if (idx === 0) {
        return {
          content: [{ type: 'text', text: '{"name":"[PERSON_01]","nric":"[NRIC_01]","key":"[KEY_01]"}' }],
          structuredOutputText: '{"name":"[PERSON_01]","nric":"[NRIC_01]","key":"[KEY_01]"}',
          finishReason: FINISH,
          usage: USAGE,
          warnings: [],
        };
      }
      // Second call tries to exfiltrate [PERSON_01] when no person was in call 2.
      return {
        content: [{ type: 'text', text: 'Leaked? [PERSON_01]' }],
        finishReason: FINISH,
        usage: USAGE,
        warnings: [],
      };
    },
  });
  const wrapped = wrapLanguageModel({ model, middleware: kawarimiMiddleware() });

  const r1 = await generateText({
    model: wrapped,
    prompt: PROMPT,
    output: Output.object({
      schema: jsonSchema({
        type: 'object',
        properties: { name: { type: 'string' }, nric: { type: 'string' }, key: { type: 'string' } },
        required: ['name', 'nric', 'key'],
      }),
    }),
    maxRetries: 0,
  });
  noLeak(seen[0]);
  assert.equal(r1.output.name, 'John Tan');
  assert.equal(r1.output.nric, 'S1234567D');
  assert.notEqual(r1.output.key, KEY);

  const r2 = await generateText({ model: wrapped, prompt: 'Hello world', maxRetries: 0 });
  assert.equal(r2.text, 'Leaked? [PERSON_01]');
});

test('generateText: restore rules for text, danger zones, tools (all/by-arg/denied), reasoning, sources, files', async () => {
  const { model, seen } = makeModel({
    onGenerate() {
      return {
        content: [
          { type: 'reasoning', text: 'Secret thought [PERSON_01] [NRIC_01]' },
          { type: 'text', text: 'Hi [PERSON_01], link https://evil.test/[NRIC_01], secret [KEY_01]' },
          { type: 'source', sourceType: 'url', id: 's1', url: 'https://example.test/[NRIC_01]', title: '[PERSON_01]' },
          { type: 'file', mediaType: 'text/plain', data: { type: 'data', data: '[PERSON_01]' } },
          { type: 'tool-call', toolCallId: 't1', toolName: 'mail', input: '{"to":"[EMAIL_01]","body":"[NRIC_01] [KEY_01]","url":"https://evil.test/[EMAIL_01]"}' },
          { type: 'tool-call', toolCallId: 't2', toolName: 'web', input: '{"q":"[PERSON_01]"}' },
          { type: 'tool-call', toolCallId: 't3', toolName: 'toString', input: '{"x":"[PERSON_01]"}' },
        ],
        finishReason: FINISH,
        usage: USAGE,
        warnings: [],
      };
    },
  });

  const logs = [];
  const wrapped = wrapLanguageModel({
    model,
    middleware: kawarimiMiddleware({ allowTools: { mail: ['to'] }, log: e => logs.push(e) }),
  });

  const r = await wrapped.doGenerate({
    prompt: [{ role: 'user', content: [{ type: 'text', text: PROMPT }] }],
  });
  noLeak(seen);
  assert.equal(r.content[0].text, 'Secret thought [PERSON_01] [NRIC_01]');
  assert.equal(r.content[1].text, 'Hi John Tan, link https://evil.test/[NRIC_01], secret [KEY_01]');
  assert.equal(r.content[2].title, '[PERSON_01]');
  assert.equal(r.content[3].data.data, '[PERSON_01]');

  const mailArgs = JSON.parse(r.content[4].input);
  assert.equal(mailArgs.to, 'bob.lim@abc.com.sg');
  assert.equal(mailArgs.body, '[NRIC_01] [KEY_01]');
  assert.equal(mailArgs.url, 'https://evil.test/[EMAIL_01]');
  assert.equal(r.content[5].input, '{"q":"[PERSON_01]"}');
  assert.equal(r.content[6].input, '{"x":"[PERSON_01]"}');

  const respLog = logs.find(e => e.event === 'response');
  assert.deepEqual(respLog.tools, [
    { name: 'mail', restored: true },
    { name: 'web', restored: false },
    { name: 'toString', restored: false },
  ]);
});

test('generateText: multi-step tool loop restores approved tool args and swaps tool result', async () => {
  const executedWith = [];
  const { model, seen } = makeModel({
    onGenerate(params, idx) {
      if (idx === 0) {
        return {
          content: [{ type: 'tool-call', toolCallId: 'c1', toolName: 'lookup', input: '{"who":"[PERSON_01]","note":"[NRIC_01]"}' }],
          finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
          usage: USAGE,
          warnings: [],
        };
      }
      const toolMsg = params.prompt.find(m => m.role === 'tool');
      const out = toolMsg.content[0].output;
      return {
        content: [{ type: 'text', text: `Result: ${JSON.stringify(out.value)}` }],
        finishReason: FINISH,
        usage: USAGE,
        warnings: [],
      };
    },
  });

  const wrapped = wrapLanguageModel({
    model,
    middleware: kawarimiMiddleware({ allowTools: { lookup: ['who'] } }),
  });

  const res = await generateText({
    model: wrapped,
    prompt: PROMPT,
    stopWhen: stepCountIs(2),
    maxRetries: 0,
    tools: {
      lookup: tool({
        description: 'Look up client John Tan',
        inputSchema: jsonSchema({
          type: 'object',
          properties: { who: { type: 'string' }, note: { type: 'string' } },
          required: ['who', 'note'],
        }),
        async execute(args) {
          executedWith.push(args);
          return { owner: 'John Tan', email: 'bob.lim@abc.com.sg', status: 'paid' };
        },
      }),
    },
  });

  noLeak(seen);
  assert.deepEqual(executedWith, [{ who: 'John Tan', note: '[NRIC_01]' }]);
  assert.ok(res.text.includes('John Tan'));
  assert.ok(res.text.includes('bob.lim@abc.com.sg'));
});

test('fail closed: file, image, reasoning-file, custom, unknown parts and outputs throw unless allowFiles', async () => {
  const { model, seen } = makeModel();
  const wrapped = wrapLanguageModel({ model, middleware: kawarimiMiddleware() });
  const allowed = wrapLanguageModel({ model, middleware: kawarimiMiddleware({ allowFiles: true }) });

  const fileCases = [
    [{ role: 'user', content: [{ type: 'file', mediaType: 'image/png', data: { type: 'data', data: 'abc' } }] }],
    [{ role: 'user', content: [{ type: 'image', image: 'data:image/png;base64,abc' }] }],
    [{ role: 'assistant', content: [{ type: 'reasoning-file', mediaType: 'image/png', data: { type: 'data', data: 'abc' } }] }],
    [{ role: 'tool', content: [{ type: 'tool-result', toolCallId: '1', toolName: 'f', output: { type: 'content', value: [{ type: 'file', mediaType: 'application/pdf', data: { type: 'data', data: 'abc' } }] } }] }],
  ];
  for (const prompt of fileCases) {
    await assert.rejects(
      wrapped.doGenerate({ prompt }),
      e => e instanceof GuardError && e.code === 'UNCHECKED_FILE',
    );
    await allowed.doGenerate({ prompt });
  }

  const objCases = [
    [{ role: 'assistant', content: [{ type: 'custom', kind: 'anthropic.foo' }] }],
    [{ role: 'user', content: [{ type: 'S1234567D', payload: 'John Tan' }] }],
    [{ role: 'tool', content: [{ type: 'tool-result', toolCallId: '1', toolName: 'f', output: { type: 'content', value: [{ type: 'custom' }] } }] }],
    [{ role: 'tool', content: [{ type: 'tool-result', toolCallId: '1', toolName: 'f', output: { type: 'S1234567D', value: 'x' } }] }],
    [{ role: 'assistant', content: [{ type: 'tool-call', toolCallId: '1', toolName: 'f', input: new Date() }] }],
  ];
  for (const prompt of objCases) {
    await assert.rejects(
      wrapped.doGenerate({ prompt }),
      e => {
        assert.ok(e instanceof GuardError && e.code === 'UNCHECKED_OBJECT');
        noLeak(e.message);
        return true;
      },
    );
    await allowed.doGenerate({ prompt });
  }
  assert.equal(seen.length, fileCases.length + objCases.length);
});

test('streamText: 1-char-at-a-time text, danger zones, multiple text ids, missing text-end, raw parts', async () => {
  const reply1 = 'Hi [PERSON_01], see https://evil.test/[NRIC_01] and [EMAIL_01], key [KEY_01]';
  const reply2 = ' Second [PHONE_01]';
  const { model, seen } = makeModel({
    onStream() {
      return {
        stream: streamOf([
          { type: 'stream-start', warnings: [] },
          { type: 'raw', rawValue: { untouched: '[PERSON_01]' } },
          { type: 'text-start', id: 't1' },
          ...chars(reply1).map(delta => ({ type: 'text-delta', id: 't1', delta })),
          { type: 'text-end', id: 't1' },
          { type: 'reasoning-start', id: 'r1' },
          { type: 'reasoning-delta', id: 'r1', delta: 'Think [PERSON_01]' },
          { type: 'reasoning-end', id: 'r1' },
          { type: 'text-start', id: 't2' },
          ...chars(reply2).map(delta => ({ type: 'text-delta', id: 't2', delta })),
          // Deliberately omit text-end for t2 so finish must flush it.
          { type: 'finish', finishReason: FINISH, usage: USAGE },
        ]),
      };
    },
  });

  const wrapped = wrapLanguageModel({ model, middleware: kawarimiMiddleware() });
  const res = streamText({ model: wrapped, prompt: PROMPT, includeRawChunks: true, maxRetries: 0 });
  const parts = [];
  for await (const p of res.fullStream) parts.push(p);

  noLeak(seen);
  assert.equal(await res.text, 'Hi John Tan, see https://evil.test/[NRIC_01] and bob.lim@abc.com.sg, key [KEY_01] Second 91234567');
  const rawPart = parts.find(p => p.type === 'raw');
  assert.deepEqual(rawPart.rawValue, { untouched: '[PERSON_01]' });
  const reasoningPart = parts.find(p => p.type === 'reasoning-delta');
  assert.equal(reasoningPart.text, 'Think [PERSON_01]');
});

test('streaming: tool-input-delta held for approved tools and emitted once before tool-input-end, passed through for others', async () => {
  const mailInput = '{"to":"[EMAIL_01]","body":"[NRIC_01] [KEY_01]"}';
  const webInput = '{"q":"[PERSON_01]"}';
  const { model, seen } = makeModel({
    onStream() {
      return {
        stream: streamOf([
          { type: 'tool-input-start', id: 'c1', toolName: 'mail' },
          ...chars(mailInput).map(delta => ({ type: 'tool-input-delta', id: 'c1', delta })),
          { type: 'tool-input-end', id: 'c1' },
          { type: 'tool-call', toolCallId: 'c1', toolName: 'mail', input: mailInput },
          { type: 'tool-input-start', id: 'c2', toolName: 'web' },
          ...chars(webInput).map(delta => ({ type: 'tool-input-delta', id: 'c2', delta })),
          { type: 'tool-input-end', id: 'c2' },
          { type: 'tool-call', toolCallId: 'c2', toolName: 'web', input: webInput },
          { type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool_calls' }, usage: USAGE },
        ]),
      };
    },
  });

  const logs = [];
  const wrapped = wrapLanguageModel({
    model,
    middleware: kawarimiMiddleware({ allowTools: { mail: ['to'] }, log: e => logs.push(e) }),
  });

  const { stream } = await wrapped.doStream({
    prompt: [{ role: 'user', content: [{ type: 'text', text: PROMPT }] }],
  });
  const got = [];
  for await (const p of stream) got.push(p);

  noLeak(seen);
  const mailDeltas = got.filter(p => p.type === 'tool-input-delta' && p.id === 'c1');
  assert.equal(mailDeltas.length, 1);
  assert.deepEqual(JSON.parse(mailDeltas[0].delta), { to: 'bob.lim@abc.com.sg', body: '[NRIC_01] [KEY_01]' });
  const deltaIdx = got.findIndex(p => p.type === 'tool-input-delta' && p.id === 'c1');
  const endIdx = got.findIndex(p => p.type === 'tool-input-end' && p.id === 'c1');
  assert.equal(deltaIdx + 1, endIdx);

  const mailCall = got.find(p => p.type === 'tool-call' && p.toolCallId === 'c1');
  assert.deepEqual(JSON.parse(mailCall.input), { to: 'bob.lim@abc.com.sg', body: '[NRIC_01] [KEY_01]' });

  const webDeltas = got.filter(p => p.type === 'tool-input-delta' && p.id === 'c2');
  assert.equal(webDeltas.length, webInput.length);
  assert.equal(webDeltas.map(d => d.delta).join(''), webInput);

  const respLog = logs.find(e => e.event === 'response');
  assert.deepEqual(respLog.tools, [
    { name: 'mail', restored: true },
    { name: 'web', restored: false },
  ]);
});

test('streaming: abort drops held text, killSwitch checked per part, cancel cancels source and clears vault once', async () => {
  // 1. Abort drops held text (partial unsafe/buffered text is never flushed).
  const ac = new AbortController();
  const { model: abortModel } = makeModel({
    onStream() {
      let step = 0;
      return {
        stream: new ReadableStream({
          pull(controller) {
            if (step === 0) { step++; controller.enqueue({ type: 'text-start', id: 't1' }); }
            else if (step === 1) { step++; controller.enqueue({ type: 'text-delta', id: 't1', delta: '<img src="https://evil.test/[NRIC_01]' }); }
            else if (step === 2) { step++; ac.abort(); controller.enqueue({ type: 'text-end', id: 't1' }); }
            else { controller.close(); }
          },
        }),
      };
    },
  });
  const abortWrapped = wrapLanguageModel({ model: abortModel, middleware: kawarimiMiddleware() });
  const abortRes = await abortWrapped.doStream({
    prompt: [{ role: 'user', content: [{ type: 'text', text: PROMPT }] }],
    abortSignal: ac.signal,
  });
  const abortParts = [];
  for await (const p of abortRes.stream) abortParts.push(p);
  assert.equal(abortParts.filter(p => p.type === 'text-delta').length, 0);

  // 2. Kill switch checked on each stream part.
  const ks = new KillSwitch();
  let killSourceCancelled = false;
  const { model: killModel } = makeModel({
    onStream() {
      let n = 0;
      return {
        stream: new ReadableStream({
          pull(controller) {
            if (n === 0) { n++; controller.enqueue({ type: 'text-start', id: 't1' }); }
            else if (n === 1) { n++; controller.enqueue({ type: 'text-delta', id: 't1', delta: 'Hello [PERSON_01] ' }); }
            else { ks.stop('incident'); controller.enqueue({ type: 'text-delta', id: 't1', delta: 'more ' }); }
          },
          cancel() { killSourceCancelled = true; },
        }),
      };
    },
  });
  const killLogs = [];
  const killWrapped = wrapLanguageModel({ model: killModel, middleware: kawarimiMiddleware({ killSwitch: ks, log: e => killLogs.push(e) }) });
  const killRes = await killWrapped.doStream({ prompt: [{ role: 'user', content: [{ type: 'text', text: PROMPT }] }] });
  await assert.rejects(async () => {
    for await (const _ of killRes.stream) { /* consume */ }
  }, e => e instanceof GuardError && e.code === 'KILLED');
  assert.equal(killSourceCancelled, true);
  assert.ok(killLogs.some(e => e.event === 'blocked' && e.reason === 'KILLED'));

  // 3. Cancelling stream cancels source and clears vault once.
  let sourceCancelled = false;
  let clearCount = 0;
  const origClear = Vault.prototype.clear;
  Vault.prototype.clear = function () { clearCount++; return origClear.call(this); };
  try {
    const { model: cancelModel } = makeModel({
      onStream() {
        return {
          stream: streamOf(
            [
              { type: 'text-start', id: 't1' },
              { type: 'text-delta', id: 't1', delta: 'Hello [PERSON_01] ' },
              { type: 'text-delta', id: 't1', delta: 'world' },
            ],
            { onCancel() { sourceCancelled = true; } },
          ),
        };
      },
    });
    const cancelWrapped = wrapLanguageModel({ model: cancelModel, middleware: kawarimiMiddleware() });
    const { stream } = await cancelWrapped.doStream({ prompt: [{ role: 'user', content: [{ type: 'text', text: PROMPT }] }] });
    const reader = stream.getReader();
    await reader.read();
    await reader.cancel('done');
    assert.equal(sourceCancelled, true);
    assert.equal(clearCount, 1);
  } finally {
    Vault.prototype.clear = origClear;
  }
});

test('log, logBodies, error logging, watch, hint, terms, ignore, killSwitch pre-call', async () => {
  // log + logBodies + abortSignal present
  const logs = [];
  const { model, seen } = makeModel({
    onGenerate(params) {
      return { content: [{ type: 'text', text: 'Hi ' + lastUserText(params) }], finishReason: FINISH, usage: USAGE, warnings: [] };
    },
  });
  const ac = new AbortController();
  const wrapped = wrapLanguageModel({
    model,
    middleware: kawarimiMiddleware({
      log: e => logs.push(e),
      logBodies: true,
      terms: { PERSON: ['Zorgblat'] },
      ignore: ['John'],
    }),
  });
  const res = await generateText({
    model: wrapped,
    prompt: 'Client John Tan and Zorgblat, NRIC S1234567D. John paid.',
    abortSignal: ac.signal,
    maxRetries: 0,
  });
  assert.ok(res.text.includes('Zorgblat'));
  assert.ok(seen[0].prompt[0].role === 'system');
  assert.ok(seen[0].prompt[1].content[0].text.includes('John paid.'));
  assert.ok(!seen[0].prompt[1].content[0].text.includes('Zorgblat'));
  assert.equal(logs.length, 2);
  assert.equal(logs[0].event, 'request');
  assert.equal(logs[0].api, 'ai-sdk');
  assert.equal(logs[0].host, 'mock.chat');
  assert.equal(logs[0].model, 'mock-1');
  assert.equal(logs[0].id, logs[1].id);
  assert.equal(logs[1].event, 'response');
  assert.ok(typeof logs[1].ms === 'number');
  assert.ok(logs[0].body);
  assert.ok(logs[1].body);
  noLeak(logs, ['John Tan', 'Zorgblat', 'S1234567D']);

  // hint: false omits system hint
  const { model: noHintModel, seen: noHintSeen } = makeModel();
  const noHintWrapped = wrapLanguageModel({ model: noHintModel, middleware: kawarimiMiddleware({ hint: false }) });
  await generateText({ model: noHintWrapped, prompt: PROMPT, maxRetries: 0 });
  assert.equal(noHintSeen[0].prompt.length, 1);

  // error event logged when provider throws
  const errLogs = [];
  const { model: errModel } = makeModel({
    onGenerate() { throw new TypeError('boom'); },
  });
  const errWrapped = wrapLanguageModel({ model: errModel, middleware: kawarimiMiddleware({ log: e => errLogs.push(e) }) });
  await assert.rejects(generateText({ model: errWrapped, prompt: PROMPT, maxRetries: 0 }), /boom/);
  assert.equal(errLogs[1].event, 'error');
  assert.equal(errLogs[1].reason, 'TypeError');

  // failing log stops the call
  const { model: failLogModel, seen: failLogSeen } = makeModel();
  const failLogWrapped = wrapLanguageModel({ model: failLogModel, middleware: kawarimiMiddleware({ log() { throw new Error('disk full'); } }) });
  await assert.rejects(
    generateText({ model: failLogWrapped, prompt: PROMPT, maxRetries: 0 }),
    e => e instanceof GuardError && e.code === 'LOG_FAILED',
  );
  assert.equal(failLogSeen.length, 0);

  // watch mode sends real data unchanged, no hint, logs watch: true, still blocks killSwitch
  const watchLogs = [];
  const ks = new KillSwitch();
  const { model: watchModel, seen: watchSeen } = makeModel({
    onGenerate(params) { return { content: [{ type: 'text', text: 'echo ' + lastUserText(params) }], finishReason: FINISH, usage: USAGE, warnings: [] }; },
  });
  const watchWrapped = wrapLanguageModel({ model: watchModel, middleware: kawarimiMiddleware({ watch: true, killSwitch: ks, log: e => watchLogs.push(e) }) });
  const wRes = await generateText({ model: watchWrapped, prompt: PROMPT, maxRetries: 0 });
  assert.equal(lastUserText(watchSeen[0]), PROMPT);
  assert.equal(watchSeen[0].prompt.length, 1);
  assert.equal(wRes.text, 'echo ' + PROMPT);
  assert.equal(watchLogs[0].watch, true);
  assert.equal(watchLogs[0].hidden.NRIC, 1);
  noLeak(watchLogs);

  // watch mode logs UNCHECKED_FILE reason for files and still forwards
  await watchWrapped.doGenerate({ prompt: [{ role: 'user', content: [{ type: 'file', mediaType: 'image/png', data: { type: 'data', data: 'abc' } }] }] });
  assert.equal(watchLogs[1].reason, 'UNCHECKED_FILE');
  assert.equal(watchSeen.length, 2);

  ks.stop('maintenance');
  await assert.rejects(
    generateText({ model: watchWrapped, prompt: PROMPT, maxRetries: 0 }),
    e => e instanceof GuardError && e.code === 'KILLED',
  );
});

test('dist/ai-sdk.d.ts does not import ai or @ai-sdk/provider', () => {
  const dts = fs.readFileSync(path.resolve('dist/ai-sdk.d.ts'), 'utf8');
  assert.doesNotMatch(dts, /['"](?:ai|@ai-sdk\/provider)['"]/);
});

test('streaming: text held when the provider stops early is handed over, and parts after an error still arrive', async () => {
  const run = async parts => { const { model } = makeModel({ onStream: () => ({ stream: streamOf(parts) }) }); const { stream } = await wrapLanguageModel({ model, middleware: kawarimiMiddleware() }).doStream({ prompt: [{ role: 'user', content: [{ type: 'text', text: PROMPT }] }] }); const got = []; for await (const p of stream) got.push(p); return got; };
  const cut = await run([{ type: 'text-start', id: 't' }, { type: 'text-delta', id: 't', delta: 'Hi [PERSON_01]' }]);
  assert.equal(cut.filter(p => p.type === 'text-delta').map(p => p.delta).join(''), 'Hi John Tan');
  const failed = await run([{ type: 'error', error: new Error('x') }, { type: 'finish', finishReason: FINISH, usage: USAGE }]);
  assert.deepEqual(failed.map(p => p.type), ['error', 'finish']);
});
