import test from 'node:test';
import assert from 'node:assert/strict';
import { detect, Vault } from '../dist/index.js';

const email = 'alice@example.org';
const b64 = s => Buffer.from(s).toString('base64');
const hex = s => Buffer.from(s).toString('hex');
const percent = s => hex(s).replace(/../g, '%$&');

function check(token, format, kind = 'ENCODED', prefix = '', suffix = '') {
  const text = prefix + token + suffix;
  assert.deepEqual(detect(text), [{ start: prefix.length, end: prefix.length + token.length, kind, why: format + ' that hides personal data' }]);
  const vault = new Vault();
  const [hidden] = vault.swapAll([text]);
  assert.equal(hidden, prefix + '[' + kind + '_01]' + suffix);
  if (kind !== 'ENCODED') assert.equal(vault.restore(hidden), hidden);
  else if (!prefix) assert.equal(vault.restore(hidden), text);
}

test('encoded data swaps and restores as a whole', () => {
  check(b64(email), 'base64');
  check(b64(email).replace(/=+$/, ''), 'base64');
  check(b64('a@domain.org'), 'base64');
  check(hex('a@domain.org'), 'hex');
  check(percent(email), 'link encoding', 'ENCODED', 'https://example.org/', '/help#faq');
  check(Buffer.from('\u{1f600}>' + email).toString('base64url'), 'base64');
  check('0x' + hex(email), 'hex');
  check(hex(email).toUpperCase(), 'hex');
  check(percent(email), 'link encoding');
  check('prefix/' + percent(email) + '/tail', 'link encoding');
  check('a%6Cice%40example%2Eorg', 'link encoding', 'ENCODED', 'https://example.org/path?q=', '&lang=en');
  check(b64('hello '.repeat(20) + email).match(/.{1,64}/g).join('\r\n'), 'base64');
  check(b64(hex(percent(email))), 'base64');
  assert.deepEqual(detect(b64(b64(hex(percent(email))))), []);
});

test('encoded secrets stay hidden', () => {
  check(b64('a:b'), 'base64', 'SECRET', 'authorization: basic ');
  check(b64('alice:password'), 'base64', 'SECRET', 'Authorization: Basic ');
  check(percent('password=abc123456'), 'link encoding', 'SECRET');
  check(hex('4111111111111111'), 'hex', 'CARD');
  check(b64(hex('sk-' + 'z'.repeat(30))), 'base64', 'KEY');
});

test('ordinary tokens and binary stay visible', () => {
  for (const text of ['df43a8ef88de928accccfd12873ba20942abc782', '550e8400-e29b-41d4-a716-446655440000',
    'af'.repeat(32), 'internationalization', '/usr/local/lib/node_modules/typescript/index.js',
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB', b64('\0'.repeat(80) + email),
    Buffer.from([255, ...Buffer.from(email)]).toString('base64'), b64('ordinary harmless words'),
    'function f(a){return a.map(e=>e.toLowerCase()).join("")}', 'sha256-' + b64('ordinary integrity hash'),
    hex(email) + 'a', b64('a@b.co'), hex('a@b.co'), percent('harmless text'),
]) assert.deepEqual(detect(text), [], text);
});

test('hostile runs are bounded', { timeout: 10000 }, () => {
  const start = performance.now();
  for (const s of [b64(' '.repeat(800000) + email), '%41'.repeat(360000) + percent(email),
    'Testing '.repeat(100000), '20'.repeat(550000) + hex(email), 'a%xx'.repeat(100000), ('A'.repeat(64) + '\n').repeat(17000)]) {
    assert.deepEqual(detect(s), []);
  }
  assert.ok(performance.now() - start < 9000);
});

test('encoded custom terms follow the vault policy', () => {
  const vault = new Vault({ terms: { SECRET: ['orchard violet'] } });
  const [hidden] = vault.swapAll([b64('orchard violet')]);
  assert.equal(hidden, '[SECRET_01]');
  assert.equal(vault.restore(hidden), hidden);
});

test('encodings are caught when short, wrapped, in an address path, or holding odd characters', () => {
  const swap = t => new Vault().swapAll([t])[0], b64 = s => Buffer.from(s).toString('base64'), url = s => Buffer.from(s).toString('base64url');
  const long = b64('password=Kopi-O-88! and a longer line of text here');
  for (const [text, gone] of [
    [`id ${b64('S1234567D')}`, b64('S1234567D')], [`id ${Buffer.from('S1234567D').toString('hex')}`, Buffer.from('S1234567D').toString('hex')],
    ['to alice%40example.org now', 'example.org'], ['x=password%3Dabc123456', 'abc123456'],
    [`${long}\nordinarytextfollows here`, long], [`https://x.test/u/${url('John Tan S1234567D')}/view`, url('John Tan S1234567D')],
    [b64('pass\u200bword=abc123456'), b64('pass\u200bword=abc123456')],
  ]) assert.ok(!swap(text).includes(gone), text);
  for (const pair of ['admin:', ':secret', 'admin:p\u00e9']) { const token = Buffer.from(pair, 'latin1').toString('base64'); const v = new Vault(), [s] = v.swapAll([`Authorization: Basic ${token}`]); assert.match(s, /Basic \[SECRET_01\]$/); assert.ok(!v.restore(s).includes(token)); }
});
