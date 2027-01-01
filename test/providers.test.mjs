import test from 'node:test';
import assert from 'node:assert/strict';
import OpenAI from 'openai';
import { guard } from '../dist/index.js';

const reply = body => { const tag = JSON.parse(body).messages.at(-1).content.match(/\[PERSON_\d+\]/)[0]; return new Response(JSON.stringify({ choices: [{ index: 0, message: { role: 'assistant', content: `Hi ${tag}` } }] }), { headers: { 'content-type': 'application/json' } }); };

test('providers that accept the OpenAI format are protected the same way', async () => {
  for (const [baseURL, host] of [['https://generativelanguage.googleapis.com/v1beta/openai/', 'generativelanguage.googleapis.com'], ['https://api.mistral.ai/v1', 'api.mistral.ai'], ['https://api.deepseek.com', 'api.deepseek.com'],
    ['https://api.groq.com/openai/v1', 'api.groq.com'], ['https://openrouter.ai/api/v1', 'openrouter.ai'], ['http://localhost:11434/v1', 'localhost:11434']]) {
    let sent = '';
    const client = new OpenAI({ apiKey: 'test', baseURL, fetch: async (_, init) => { sent = init.body; return reply(sent); } });
    const ask = allowHosts => guard(client, { allowHosts }).chat.completions.create({ model: 'any', messages: [{ role: 'user', content: 'Write to Tan Mei Ling, S1234567D' }] });
    assert.equal((await ask([host])).choices[0].message.content, 'Hi Tan Mei Ling', host);
    assert.doesNotMatch(sent, /Mei Ling|S1234567D/);
    await assert.rejects(ask(['api.openai.com']), { code: 'HOST_NOT_ALLOWED' });
  }
});
