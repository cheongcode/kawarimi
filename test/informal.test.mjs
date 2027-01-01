import { test } from 'node:test'; import assert from 'node:assert/strict'; import { Vault, detect } from '../dist/index.js';
const swap = t => new Vault().swapAll([t])[0];

test('names typed in lower case are hidden', () => {
  for (const [t, want] of [
    ['hui min is late again today can you upload her ic s9989352 into the drive now', '[PERSON_01] is late again today can you upload her ic [NRIC_01] into the drive now'],
    ['ng jia hao is not coming today', '[PERSON_01] is not coming today'], ['ask siew ling and xiu ling to come', 'ask [PERSON_01] and [PERSON_02] to come'],
    ['mr tan say can', 'mr [PERSON_01] say can'], ['aunty rosie call already', 'aunty [PERSON_01] call already'], ['tan mei ling paid', '[PERSON_01] paid'], ['grace lim never reply', '[PERSON_01] never reply'],
  ]) assert.equal(swap(t), want);
});
test('everyday words, food and places stay', () => {
  for (const t of ['can you sing a long song', 'i will tan at the beach', 'go ang mo kio eat bak kut teh', 'may i know the price', 'the man can run', 'hang on la', 'grace period ends in may', 'mark the date', 'const alice_id = 3;', 'see /home/daniel/app', '我很高兴', '马上付款']) assert.deepEqual(detect(t), [], t);
});
test('Chinese names are found without a title', () => {
  for (const [t, want] of [['陈伟明 is late', '[PERSON_01] is late'], ['陈伟明还没付款', '[PERSON_01]还没付款'], ['请找李小红', '请找[PERSON_01]'], ['王芳，林志强。', '[PERSON_02]，[PERSON_01]。']]) assert.equal(swap(t), want);
});
test('an IC with a missing or wrong last letter is hidden', () => {
  for (const t of ['ic s9989352 pls', 'NRIC: 9989352D', 'my ic ends 567D', 'S1234567A']) assert.ok(/\[NRIC_01\]/.test(swap(t)), t);
  for (const t of ['build 9989352 failed', 'music 1234567', 'topic 123a']) assert.deepEqual(detect(t), [], t);
});
test('long text stays fast', () => { for (const s of ['siew ling ', 'tan ', 'mr ', '陈伟', 'ic ']) { const a = performance.now(); detect(s.repeat(3e4)); assert.ok(performance.now() - a < 1500, s); } });
