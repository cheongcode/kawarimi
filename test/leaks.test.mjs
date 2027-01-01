import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Vault, StreamRestorer } from '../dist/index.js';
import { normalise } from '../dist/vault.js';

const PROMPT = 'Client John Tan, NRIC S1234567D, email bob.lim@abc.com.sg, call 91234567.';
const REAL = ['S1234567D', 'bob.lim@abc.com.sg', '91234567', 'John Tan'];

function makeVault() {
  const v = new Vault();
  v.swapAll([PROMPT]);
  return v;
}

function streamByChar(v, text) {
  const s = new StreamRestorer(v);
  let out = '';
  for (let i = 0; i < text.length; i++) out += s.push(text[i]);
  return out + s.flush();
}

function noLeak(out, vals = REAL) {
  for (const val of vals) assert.ok(!out.includes(val), `leaked ${val} in ${out}`);
}

test('HTML tag zones handle quoted >, unquoted quotes, markdown overlaps and angle-bracket destinations', () => {
  const v = makeVault();
  const cases = [
    '<img alt=">" src="https://evil.test/?q= [NRIC_01]">',
    '<b x=a"><img src="x> [NRIC_01]">',
    '](<img alt=")" src="https://evil.test/?q= [NRIC_01]">',
    '<img ==">" src="https://evil.test/?q= [NRIC_01]">',
    '<img = =">" src="https://evil.test/?q= [NRIC_01]">',
    '<img alt = ">" src = \'https://evil.test/?q= [NRIC_01]\'>',
    '<img alt=">" src="https://evil.test/?q= [NRIC_01]"',
    '](<https://evil.test/\\> [NRIC_01]>)',
    '[x]: <https://evil.test/\\> [NRIC_01]>',
    '](<https://evil.test/a)\\> [NRIC_01]>)',
    '<script>var x = " [NRIC_01] ";</script>',
    'background: url(https://evil.test/ [NRIC_01])',
    '<a ' + 'x '.repeat(2100) + '> [NRIC_01]',
  ];
  for (const c of cases) {
    const plain = v.restore(c, false);
    noLeak(plain);
    assert.ok(plain.includes('[NRIC_01]'), `did not keep tag in ${c.slice(0, 80)}`);
    if (c.length < 500) {
      assert.equal(streamByChar(v, c), plain, `stream mismatch for ${c}`);
      const withTail = c + '. Hi [PERSON_01]';
      assert.equal(streamByChar(v, withTail), v.restore(withTail, false), `stream tail mismatch for ${c}`);
    }
  }
});

test('JSON mode decodes escapes and blocks quoted URLs and HTML tags', () => {
  const v = makeVault();
  const leaks = [
    '{"msg":"see https://evil.test/\\"[NRIC_01]"}',
    '{"m":"<img alt=\\">\\" src=\\"https://evil.test/?q= [NRIC_01]\\">"}',
    '{"m":"\\u003cimg alt=\\">\\" src=\\"https://evil.test/?q= [NRIC_01]\\">"}',
    '{"m":"<\\u0069mg alt=\\">\\" src=\\"https://evil.test/?q= [NRIC_01]\\">"}',
    '{"msg":"see https://evil.test/\\\\\\"[NRIC_01]"}',
    '{"msg":"see https://evil.test/\\\\\\",[NRIC_01]"}',
    '{"msg":"see https://evil.test/\\u0022[NRIC_01]"}',
    '{"m":"[x]: \\u003chttps://evil.test/\\\\> [NRIC_01]>"}',
    '{"a":"\\u003cscript\\u003evar x = \' [NRIC_01] \'\\u003c/script\\u003e"}',
    '{"a":"ok","m":"<\\u0069mg alt=\\">\\" src=\\"https://evil.test/?q= [NRIC_01]\\">","b":"[PERSON_01]"}',
  ];
  for (const c of leaks) {
    const out = v.restore(c, true);
    assert.ok(!out.includes('S1234567D'), `leaked NRIC in ${c} -> ${out}`);
    assert.ok(out.includes('[NRIC_01]'), `missing [NRIC_01] in ${out}`);
    assert.equal(streamByChar(v, c), out, `stream mismatch for ${c}`);
  }
  const safeAfterEscapedSlash = '{"msg":"see https://evil.test/\\\\","safe":"[NRIC_01]"}';
  const safeOut = v.restore(safeAfterEscapedSlash, true);
  assert.ok(safeOut.includes('"safe":"S1234567D"'), safeOut);
  assert.equal(streamByChar(v, safeAfterEscapedSlash), safeOut);
});

test('StreamRestorer waits before deciding JSON for tag-like prefixes and decides on flush', () => {
  const v = makeVault();
  const full = '[PERSON_01], see https://evil.test/"[NRIC_01]';
  const want = v.restore(full, false);
  assert.equal(want, 'John Tan, see https://evil.test/"[NRIC_01]');

  const s = new StreamRestorer(v);
  let out = '';
  out += s.push('[');
  out += s.push('PERSON');
  out += s.push('_01], see https://evil.test/"[NRIC_01]');
  out += s.flush();
  assert.equal(out, want);
  assert.equal(streamByChar(v, full), want);

  const spaced = '   ' + full;
  assert.equal(streamByChar(v, spaced), v.restore(spaced, false));

  const arr = '["[PERSON_01]","https://evil.test/\\"[NRIC_01]"]';
  const arrWant = v.restore(arr, true);
  assert.equal(arrWant, '["John Tan","https://evil.test/\\"[NRIC_01]"]');
  assert.equal(streamByChar(v, arr), arrWant);

  const sFlush = new StreamRestorer(v);
  assert.equal(sFlush.push('['), '');
  assert.equal(sFlush.push('A'), '');
  assert.equal(sFlush.flush(), '[A');

  const sTag = new StreamRestorer(v);
  assert.equal(sTag.push('['), '');
  assert.equal(sTag.push('PERSON'), '');
  assert.equal(sTag.push('_01]') + sTag.flush(), 'John Tan');
});

test('swapAll keeps highest-priority kind for repeated values without letting LITERAL win', () => {
  const v1 = new Vault();
  const [swapped1] = v1.swapAll(['Loan LN-998877, password=LN-998877']);
  assert.equal(swapped1, 'Loan [SECRET_01], password=[SECRET_01]');
  assert.equal(v1.restore(swapped1), swapped1);

  const v2 = new Vault();
  const [swapped2] = v2.swapAll(['password=LN-998877, Loan LN-998877']);
  assert.equal(swapped2, 'password=[SECRET_01], Loan [SECRET_01]');
  assert.equal(v2.restore(swapped2), swapped2);

  const v3 = new Vault();
  const swapped3 = v3.swapAll(['Literal [NRIC_01] here', '[NRIC_01]'], [undefined, 'SECRET']);
  assert.deepEqual(swapped3, ['Literal [SECRET_01] here', '[SECRET_01]']);
  assert.equal(v3.restore(swapped3[0]), 'Literal [SECRET_01] here');

  const v4 = new Vault();
  const swapped4 = v4.swapAll(['[NRIC_01]', 'Literal [NRIC_01] here'], ['SECRET', undefined]);
  assert.deepEqual(swapped4, ['[SECRET_01]', 'Literal [SECRET_01] here']);
  assert.equal(v4.restore(swapped4[1]), 'Literal [SECRET_01] here');

  const v5 = new Vault();
  const [swapped5] = v5.swapAll(['John Tan is late. John will pay.']);
  assert.equal(swapped5, '[PERSON_01] is late. [PERSON_01_A] will pay.');
  assert.equal(v5.restore(swapped5), 'John Tan is late. John will pay.');

  const v6 = new Vault();
  const swapped6 = v6.swapAll(['John Tan is late. John will pay.', 'John'], [undefined, 'SECRET']);
  assert.deepEqual(swapped6, ['[PERSON_01] is late. [SECRET_01] will pay.', '[SECRET_01]']);
  assert.equal(v6.restore(swapped6[0]), 'John Tan is late. [SECRET_01] will pay.');
});

test('normalise handles joiner runs, full-width before joiners and full-width punctuation', () => {
  assert.equal(normalise('S1234\u200d\u200d567D'), 'S1234567D');
  assert.equal(normalise('Ｓ１２３４\u200d５６７Ｄ'), 'S1234567D');
  assert.equal(normalise('Ｓ１２３４\u200d\u200d５６７Ｄ'), 'S1234567D');
  assert.equal(normalise('ｂｏｂ\uff0eｌｉｍ\uff20ａｂｃ\uff0eｃｏｍ\uff0eｓｇ'), 'bob.lim@abc.com.sg');
  assert.equal(normalise('\uff03０８\uff0d４５６'), '#08-456');
  assert.equal(normalise('ｂｏｂ\uff3fｌｉｍ\uff0b１\uff20ａｂｃ\uff0dｄｅｆ\uff0eｃｏｍ'), 'bob_lim+1@abc-def.com');
  assert.equal(normalise('👨‍👩‍👧'), '👨‍👩‍👧');

  for (const s of ['S1234\u200d\u200d567D', 'Ｓ１２３４\u200d５６７Ｄ']) {
    assert.equal(new Vault().swapAll([s])[0], '[NRIC_01]');
  }
  assert.equal(new Vault().swapAll(['ｂｏｂ\uff0eｌｉｍ\uff20ａｂｃ\uff0eｃｏｍ\uff0eｓｇ'])[0], '[EMAIL_01]');
});

test('normal prose and JSON still restore cleanly both directly and streamed', () => {
  const v = makeVault();
  const prose = [
    'Hello [PERSON_01], NRIC [NRIC_01], email [EMAIL_01].',
    '<b>Hello</b> [PERSON_01]',
    'If x < 5 and y > 2, tell [PERSON_01]',
    '[PERSON_01]: ok [NRIC_01]',
  ];
  for (const p of prose) {
    const out = v.restore(p, false);
    assert.ok(!out.includes('[PERSON_01]') && !out.includes('[NRIC_01]') && !out.includes('[EMAIL_01]'), out);
    assert.equal(streamByChar(v, p), out, p);
  }
  const jsons = [
    '{"name":"[PERSON_01]","nric":"[NRIC_01]","note":"<b>hi</b> [EMAIL_01]"}',
    '{"quoted":"\\"[PERSON_01]\\""}',
    '{"slash":"a\\\\","ok":"[NRIC_01]"}',
  ];
  for (const j of jsons) {
    const out = v.restore(j, true);
    assert.ok(!out.includes('[PERSON_01]') && !out.includes('[NRIC_01]') && !out.includes('[EMAIL_01]'), out);
    assert.equal(streamByChar(v, j), out, j);
  }
});

test('hostile inputs finish well under 1500 ms', () => {
  const v = makeVault();
  for (const s of ['<a '.repeat(3e4) + '>', '<a x="'.repeat(2e4), '](<'.repeat(3e4)]) {
    for (const [text, json] of [[s + '[NRIC_01]', false], ['{"a":"' + s.replaceAll('"', '\\"') + '[NRIC_01]"}', true]]) {
      const t0 = performance.now();
      const out = v.restore(text, json);
      const ms = performance.now() - t0;
      assert.ok(ms < 1500, `${s.slice(0, 20)} (json=${json}) took ${ms}ms`);
      assert.ok(!out.includes('S1234567D'));
    }
  }
});

test('a password that contains a tag-like part is never restored', () => {
  const v = new Vault(), [s] = v.swapAll(['password="[NRIC_07]hunter2"']);
  assert.ok(!v.restore(s).includes('hunter2'));
});
test('a no-break space does not separate a tag from its link', () => {
  for (const t of ['[x]: https://evil.test/?q=\u00a0[NRIC_01]', '[x](https://evil.test/(a)\u00a0[NRIC_01])'])
    for (const json of [false, true]) { const s = json ? JSON.stringify({ t }) : t; assert.equal(makeVault().restore(s, json), s); }
});
test('short names are still hidden when the full name is also a password', () => {
  const [, , s] = new Vault().swapAll(['Zorg Blat', 'Zorg Blat', 'Zorg called'], ['PERSON', 'SECRET']);
  assert.ok(!s.includes('Zorg'), s);
});
