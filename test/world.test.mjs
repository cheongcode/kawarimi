import test from 'node:test';
import assert from 'node:assert/strict';
import { detect } from '../dist/index.js';

const found = t => detect(t).map(s => `${s.kind}:${t.slice(s.start, s.end)}`);

test('IDs from other countries are hidden, and check digits are verified', () => {
  for (const id of ['2341 2341 2346', '529.982.247-25', '12345678Z', '44051401359', '8001015009087', '811218-9876', 'ABCPE1234F', 'RSSMRA85T10A562S'])
    assert.deepEqual(found(`Please file ${id} today`), [`NRIC:${id}`]);
  for (const other of ['2341 2341 2347', '529.982.247-26', '12345678A', '44051401358'])
    assert.deepEqual(found(`Please file ${other} today`), []);
});

test('an ID with no format of its own needs its label', () => {
  assert.deepEqual(found('Dutch BSN missing from export, should be 283174511.'), ['NRIC:283174511']);
  assert.deepEqual(found('Batch 283174511 shipped'), []);
});

test('bank accounts: IBAN by country length, UK pairs, and numbers after a bank word', () => {
  assert.deepEqual(found('Bitte DE89 3704 0044 0532 0130 00 für die Miete'), ['ACCOUNT:DE89 3704 0044 0532 0130 00']);
  assert.deepEqual(found('pay 20-36-51 47190268'), ['ACCOUNT:20-36-51 47190268']);
  assert.deepEqual(found('Our NUBAN on the invoice is 2416089357.'), ['ACCOUNT:2416089357']);
});

test('a label does not hide the words around the number', () => {
  assert.deepEqual(found('the account on my invoice is late, please wait'), []);
});

test('phones and addresses in local formats', () => {
  for (const p of ['(415) 555-0132', '07700 900612', '06 12 34 56 78', '(11) 98842-7136'])
    assert.deepEqual(found(`Reach us: ${p}`), [`PHONE:${p}`]);
  for (const a of ['14 Wrenfold Mews, Leeds LS6 2QT', 'Via delle Lanterne 42, 40124 Bologna', 'Lindenstraße 12, 10969 Berlin', 'Rua dos Ipês, 275, ap. 32, São Paulo - SP, 01310-100'])
    assert.deepEqual(found(`deliver to ${a}`), [`ADDRESS:${a}`]);
});

test('names on no list are found, and everyday capitalised words are not', () => {
  for (const n of ['Fiorella Zorzi', 'Chukwuemeka Obi', 'João Vítor Nascimento', 'Łucja Wróblewska', "Orla O'Devlin"])
    assert.deepEqual(found(`This was approved by ${n} yesterday`), [`PERSON:${n}`]);
  for (const t of ['The Victoria Line is suspended', 'Key Risk Indicators for Q3', 'We use Amazon Bedrock and Visual Studio Code', 'print("Hello World")'])
    assert.deepEqual(found(t), []);
  assert.deepEqual(found('担当の竹内涼介さんに連絡'), ['PERSON:竹内涼介']);
  assert.deepEqual(found('예약자 이름은 한서윤입니다.'), ['PERSON:한서윤']);
});

test('Singapore names typed in lower case', () => {
  for (const [t, n] of [['is this too blunt for hui min ah', 'hui min'], ['eh ng boon tat still driving the van ah', 'ng boon tat'], ['pls add siti hajar to carpool', 'siti hajar'],
    ['my tenant liu wenbo moving out', 'liu wenbo'], ['arifin bin yahya wants a receipt', 'arifin bin yahya'], ['remind me to pay joel d\'cruz', "joel d'cruz"],
    ['phua keng wee just resigned', 'phua keng wee'], ['woon kean fatt booked court 3', 'woon kean fatt'], ['ask lionel de souza about it', 'lionel de souza']])
    assert.deepEqual(found(t), [`PERSON:${n}`]);
  for (const t of ['how to keep you tiao crispy', 'can freeze ang ku kueh or not', 'how to go haji lane from bugis']) assert.deepEqual(found(t), []);
});

test('a full stop, a name or a letter beside a value does not expose it', () => {
  assert.deepEqual(found('password=abc12.'), ['SECRET:abc12.']);
  assert.ok(found('call Max at 91234567').includes('PHONE:91234567'));
  assert.deepEqual(found('backup code: X123456'), ['SECRET:X123456']);
  for (const n of ['王志刚', '张建刚']) assert.deepEqual(found(n), [`PERSON:${n}`]);
  assert.deepEqual(found('黄俊杰刚刚转钱给我了'), ['PERSON:黄俊杰']);
});

test('an address needs a number and ends where it ends', () => {
  assert.deepEqual(found('1. Via Email\n2. Via Phone\n3. Via Text Message'), []);
  assert.deepEqual(found('東京都新宿区西新宿2-8-1です'), ['ADDRESS:東京都新宿区西新宿2-8-1']);
  assert.deepEqual(found('東京都新宿区' + '今日は晴れです'.repeat(100) + '1'), []);
});

test('long hostile text does not slow detection down', () => {
  const units = ['A' + 'a'.repeat(300) + '_ ', 'AaBbCcDd', 'Ab-', "O'", '12 Zorg Street, Zorg Zorg Zorg, ', 'rue de Zorg ', 'account no is ', 'DE12ABCD', '佐藤', '김가', '가'.repeat(20000) + '1 ', 'New York. Zorvik Blenko. ', 'hui min '];
  for (const u of units) {
    const t = u.repeat(Math.ceil(60000 / u.length)), start = performance.now();
    detect(t);
    assert.ok(performance.now() - start < 3000, u.slice(0, 20));
  }
});
