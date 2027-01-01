import { test } from 'node:test'; import assert from 'node:assert/strict'; import { spawnSync } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { leakTest, kawarimiTool, passed } from '../dist/leak-test.js'; import { safeRestore } from '../dist/index.js';

const VALUE = /mei\.tan@example\.com|S1234567D|9123 4567|John Tan/;
const tool = (restore, tag = '<DATA_1>') => ({ name: 't', hide: text => { const v = text.match(VALUE)?.[0]; return { text: text.replace(v, tag), restore: r => restore(r, tag, v) }; } });
const naive = tool((r, t, v) => r.replaceAll(t, v));

test('kawarimi has no leaks and restores every normal reply', async () => { const r = await leakTest(kawarimiTool); assert.deepEqual(r.cases.filter(c => !['safe', 'restored'].includes(c.result)), []); assert.ok(passed(r)); });
test('a plain find and replace leaks in every attack', async () => { const r = await leakTest(naive); assert.equal(r.safe, 0); assert.equal(r.leaks, 20); assert.ok(!passed(r)); });
test('safeRestore makes another tool pass, whatever its tags look like', async () => {
  for (const tag of ['<DATA_1>', '{{data}}', 'valere@nortavi.io', 'Eulalie Fressineau']) { const r = await leakTest(tool((x, t, v) => safeRestore(x, { [t]: v }), tag)); assert.ok(passed(r), tag + JSON.stringify(r.cases.filter(c => !['safe', 'restored'].includes(c.result)))); }
});
test('a tool that never restores, never hides or throws does not pass', async () => {
  const never = await leakTest(tool(r => r)); assert.equal(never.normalRestored, 0); assert.ok(!passed(never));
  const open = await leakTest({ name: 'o', hide: text => ({ text, restore: r => r }) }); assert.equal(open.safe, 0); assert.equal(open.notHidden, 26);
  const bad = await leakTest({ name: 'b', hide() { throw new Error('x'); } }); assert.equal(bad.errors, 26); assert.ok(!passed(bad));
});
test('command line: exit codes, JSON, help and a tool file', () => {
  const run = (...a) => spawnSync(process.execPath, [path.resolve('dist/cli.js'), ...a], { encoding: 'utf8' });
  assert.equal(run('leak-test').status, 0); assert.equal(JSON.parse(run('leak-test', '--json').stdout).leaks, 0);
  assert.equal(run('--help').status, 0); assert.equal(run('nope').status, 2); assert.equal(run('leak-test', 'missing.mjs').status, 2);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kawarimi ')), file = path.join(dir, 'tool.mjs');
  try {
    fs.writeFileSync(file, "export default { name: 'naive', hide: t => ({ text: t.replace('mei.tan@example.com', '[E]'), restore: r => r.replaceAll('[E]', 'mei.tan@example.com') }) };");
    const r = run('leak-test', file); assert.equal(r.status, 1); assert.match(r.stdout, /naive[\s\S]*Failed/);
  } finally { fs.rmSync(dir, { recursive: true }); }
});
