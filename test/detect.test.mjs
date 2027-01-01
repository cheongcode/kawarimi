import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Vault, detect, explain } from '../dist/index.js';
import { swapRequest } from '../dist/guard.js';

const swap = s => new Vault().swapAll([s])[0];

test('LABELLED_NAME stops at prose, sentence ends, line ends and IDs, while keeping quotes, lowercase, links and initials', () => {
  assert.equal(swap('Customer name is John Tan and he called yesterday.'), 'Customer name is [PERSON_01] and he called yesterday.');
  assert.equal(swap('Customer name: John Tan. Please verify NRIC S1234567D.'), 'Customer name: [PERSON_01]. Please verify NRIC [NRIC_01].');
  assert.equal(swap('Payee name is Priya Nair who submitted the form on Tuesday.'), 'Payee name is [PERSON_01] who submitted the form on Tuesday.');
  assert.equal(swap('Borrower name: Lim Wei Ming. Loan ref LN-88412 is overdue.'), 'Borrower name: [PERSON_01]. Loan ref [REF_01] is overdue.');
  assert.equal(swap('Client name: Kenneth Ong\nNRIC: T1234567J'), 'Client name: [PERSON_01]\nNRIC: [NRIC_01]');
  assert.equal(swap('Patient name: Rachel Goh S1234567D'), 'Patient name: [PERSON_01] [NRIC_01]');
  assert.equal(swap('{"customer_name": "Evelyn Chua-Tan", "tier": "gold"}'), '{"customer_name": "[PERSON_01]", "tier": "gold"}');
  assert.equal(swap('{"beneficiary_name": "Dr. A. K. Pillai Jr."}'), '{"beneficiary_name": "[PERSON_01]"}');
  assert.equal(swap("client_name='siti nur binte hassan'"), "client_name='[PERSON_01]'");
  assert.equal(swap('customer name: john tan'), 'customer name: [PERSON_01]');
  assert.equal(swap('contact name: wei ming tan and she prefers email.'), 'contact name: [PERSON_01] and she prefers email.');
  assert.equal(swap('account name: rachel goh. please check balance.'), 'account name: [PERSON_01]. please check balance.');
  assert.equal(swap('Customer name: Muthu s/o Raman called about billing.'), 'Customer name: [PERSON_01] called about billing.');
  assert.equal(swap('Borrower name: Ahmad bin Ismail submitted documents.'), 'Borrower name: [PERSON_01] submitted documents.');
  assert.equal(swap('customer name: siti binte yusof'), 'customer name: [PERSON_01]');
  assert.equal(swap('Customer name: J. K. Tan requested a callback.'), 'Customer name: [PERSON_01] requested a callback.');
  assert.equal(swap('Contact name: A.B. Lim. Verify NRIC S1234567D.'), 'Contact name: [PERSON_01]. Verify NRIC [NRIC_01].');
  assert.equal(swap('Customer name: Tan K. S. Please verify NRIC S1234567D.'), 'Customer name: [PERSON_01]. Please verify NRIC [NRIC_01].');
  assert.equal(swap('customer name: k. s. lim'), 'customer name: [PERSON_01]');

  for (const harmless of [
    'Customer name is required before submission.',
    'Employee name: N/A',
    'Client name: unknown',
    'Account name is missing from the CSV.',
  ]) assert.equal(swap(harmless), harmless);
});

test('URL_CRED hides passwords with empty or non-empty usernames and ignores normal URLs', () => {
  assert.equal(swap('redis://:s3cr3tPass1@cache:6379'), 'redis://:[SECRET_01]@cache:6379');
  assert.equal(swap('Connect to rediss://:Tr0ub4dor&3@10.0.0.5:6380/0 for sessions.'), 'Connect to rediss://:[SECRET_01]@10.0.0.5:6380/0 for sessions.');
  assert.equal(swap('Queue uses amqp://worker:P4ssw0rd99!@broker:5672/vhost'), 'Queue uses amqp://worker:[SECRET_01]@broker:5672/vhost');

  for (const harmless of [
    'Health check at https://status.example.org:8443/ping',
    'Docs live at http://localhost:3000/guide',
    'Empty auth redis://:@cache:6379 fails',
  ]) assert.equal(swap(harmless), harmless);
});

test('ASSIGN catches hyphenated keys, prefixed names and bracketed passwords, but skips code expressions', () => {
  assert.equal(swap('x-api-key: a1b2c3d4e5f6'), 'x-api-key: [SECRET_01]');
  assert.equal(swap('dbPassword=MyPass123!'), 'dbPassword=[SECRET_01]');
  assert.equal(swap('password=P@ss(word)123'), 'password=[SECRET_01]');
  assert.equal(swap('Send header x-auth-token: tok987654xyz in staging.'), 'Send header x-auth-token: [SECRET_01] in staging.');
  assert.equal(swap('Export smtpPassword=Mail[Key]99! before starting.'), 'Export smtpPassword=[SECRET_01] before starting.');
  assert.equal(swap('Set webhookSecret = "Wh_S3cr3t!42" in vault.'), 'Set webhookSecret = "[SECRET_01]" in vault.');

  for (const code of [
    'password = getPassword(user1)',
    'token: config.token1',
    'apiKey = process.env.KEY1',
    'const dbPassword = vault.readSecret(ctx.id1);',
    'auth_token = os.environ[key1]',
    'clientSecret = ${CLIENT_SECRET_1}',
  ]) assert.equal(swap(code), code);
});

test('NAME_IS handles capitalised openings and skips ordinary labels', () => {
  assert.equal(swap('My name is Zorg'), 'My name is [PERSON_01]');
  assert.equal(swap('Name: Zorg'), 'Name: [PERSON_01]');
  assert.equal(swap('Attn: Zorg'), 'Attn: [PERSON_01]');
  assert.equal(swap('My name is Zorg and I need help with billing.'), 'My name is [PERSON_01] and I need help with billing.');
  assert.equal(swap('ATTN: Kaelen Vance. Please forward the parcel.'), 'ATTN: [PERSON_01]. Please forward the parcel.');
  assert.equal(swap('Ask for Xander at the front desk.'), 'Ask for [PERSON_01] at the front desk.');
  assert.equal(swap('I am called Zephyr from operations.'), 'I am called [PERSON_01] from operations.');
  assert.equal(swap('Attention: Orin Solis'), 'Attention: [PERSON_01]');

  for (const harmless of [
    'File Name: Report',
    'Project Name: Apollo',
    'Table Name: Invoices',
    'Name: Report',
    'Name: Quarterly Summary',
    'Name: Default',
  ]) assert.equal(swap(harmless), harmless);
});

test('ZH_NAME hides Chinese names before or after titles without hiding the title', () => {
  assert.equal(swap('张小明先生'), '[PERSON_01]先生');
  assert.equal(swap('李女士'), '[PERSON_01]女士');
  assert.equal(swap('请联系张小明先生确认收货地址。'), '请联系[PERSON_01]先生确认收货地址。');
  assert.equal(swap('王大明先生已经付款。'), '[PERSON_01]先生已经付款。');
  assert.equal(swap('客户李女士已确认。'), '客户[PERSON_01]女士已确认。');
  assert.equal(swap('客户张小明先生来电。'), '客户[PERSON_01]先生来电。');
  assert.equal(swap('張小明先生与陳女士'), '[PERSON_01]先生与[PERSON_02]女士');
  assert.equal(swap('张小明\u00a0先生'), '[PERSON_01]\u00a0先生');
  assert.equal(swap('先生张小明已到'), '先生[PERSON_01]已到');
  assert.deepEqual(
    explain('昨天李女士和陈小姐来过办公室。').map(f => [f.value, f.kind]),
    [['李', 'PERSON'], ['陈', 'PERSON']],
  );

  for (const harmless of [
    '各位先生女士晚上好。',
    '这位女士正在等待回复。',
    '那位老先生在公园散步。',
    '高大的先生走进大厅。',
  ]) assert.equal(swap(harmless), harmless);
});

test('non-breaking spaces work like spaces for NRIC, digit groups and names', () => {
  assert.equal(swap('NRIC S1234\u00a0567D'), 'NRIC [NRIC_01]');
  assert.equal(swap('ID S\u202f1234\u202f567\u202fD'), 'ID [NRIC_01]');
  assert.equal(swap('Call 9123\u00a04567 today'), 'Call [PHONE_01] today');
  assert.equal(swap('Reach +65\u202f8123\u202f4567'), 'Reach [PHONE_01]');
  assert.equal(swap('Card 4111\u00a01111\u00a01111\u00a01111'), 'Card [CARD_01]');
  assert.equal(swap('DBS account 123\u202f45678\u202f9'), 'DBS account [ACCOUNT_01]');
  assert.equal(swap('Tan\u00a0Mei\u00a0Ling called'), '[PERSON_01] called');
  assert.equal(swap('Tan\u202fMei\u202fLing replied'), '[PERSON_01] replied');
  assert.equal(swap('Customer\u00a0name:\u00a0John\u00a0Tan and he waited.'), 'Customer\u00a0name:\u00a0[PERSON_01] and he waited.');
  assert.equal(swap('Name:\u202fZorg'), 'Name:\u202f[PERSON_01]');

  for (const harmless of [
    'Meeting at Ang\u00a0Mo\u00a0Kio hub at 10\u00a0am.',
    'Order 1234\u00a05678 shipped.',
  ]) assert.equal(swap(harmless), harmless);
});

test('new detector paths stay linear on hostile input', () => {
  const inputs = [
    'Customer name: '.repeat(1e4),
    'Customer name: ' + 'a '.repeat(5e4),
    'Customer name: "' + 'a'.repeat(1e5),
    'redis://:' + 'a'.repeat(1e5),
    'x-api-key: ' + 'a'.repeat(1e5),
    'password=' + '('.repeat(5e4),
    'Name: ' + 'A '.repeat(5e4),
    '张'.repeat(5e4) + '先生',
    'Tan\u00a0'.repeat(3e4),
    '1\u00a0'.repeat(5e4),
    'http://:a@b.c '.repeat(5e3),
  ];
  for (const s of inputs) {
    const t0 = performance.now();
    detect(s);
    const ms = performance.now() - t0;
    assert.ok(ms < 1500, `${s.slice(0, 20)} took ${ms}`);
  }
});

test('labelled and attached names are hidden whole, in any letter case', () => {
  const names = ['John Tan', 'John tan', 'john tan', 'TAN MEI LING', 'Zorg Blat', 'zorg blat', 'Zorg blat', 'Muthu s/o Raman', 'Siti binte Osman'];
  const labelled = ['Customer name: N', 'customer_name=N', 'Full name is N.', 'Payee name: N, owes $5', 'Customer name\n: N', 'Customer name:\nN', 'Account name : N 500'];
  for (const c of labelled) for (const n of names) assert.equal(new Vault().swapAll([c.replace('N', n)])[0], c.replace('N', '[PERSON_01]'), `${c} ${n}`);
  for (const c of ['user_N paid', 'ref1N', 'N2 paid']) for (const n of ['John Tan', 'J. Tan', 'TAN MEI LING', 'Muthu s/o Raman', 'Siti binte Osman'])
    assert.equal(new Vault().swapAll([c.replace('N', n)])[0], c.replace('N', '[PERSON_01]'), `${c} ${n}`);
});

test('edge cases in passwords, quoted names, mixed case and Chinese names', () => {
  const swap = t => new Vault().swapAll([t])[0];
  for (const [text, want] of [
    ['password=P4ss(word)', 'password=[SECRET_01]'],
    ['password = getPassword(user1)', 'password = getPassword(user1)'],
    ["Customer name: 'Siobhan O'Brien', paid", "Customer name: '[PERSON_01]', paid"],
    ['"customer_name":"Zorg \\"Zed\\" Blat"', '"customer_name":"[PERSON_01]"'],
    ['Customer name: jean Dupont', 'Customer name: [PERSON_01]'],
    ['https://example.test:443?email=a@b.com', 'https://example.test:443?email=[EMAIL_01]'],
    ['https://u:pa#ss1@db.test', 'https://u:[SECRET_01]@db.test'],
    ['李在明先生', '[PERSON_01]先生'],
  ]) assert.equal(swap(text), want);
});
test('password labels in JSON fields match those in text', () => {
  for (const k of ['x-api-key', 'dbPassword', 'auth_token', 'access-key']) {
    const out = swapRequest({ model: 'm', messages: [{ role: 'user', content: JSON.stringify({ [k]: 'plainword' }) }] }, new Vault());
    assert.ok(!JSON.stringify(out).includes('plainword'), k);
  }
});

test('a name after an ID keeps its own tag', () => {
  for (const [t, want] of [['NRIC S1234567D. John paid', 'NRIC [NRIC_01]. [PERSON_01] paid'], ['S1234567D John Tan', '[NRIC_01] [PERSON_01]'], ['John Tan S1234567D', '[PERSON_01] [NRIC_01]']]) assert.equal(new Vault().swapAll([t])[0], want);
});

test('words before a company name stay readable, and lower-case names are still hidden whole', () => {
  const swap = t => new Vault().swapAll([t])[0];
  for (const [t, want] of [['and copy Kopi Brothers Trading Pte Ltd.', 'and copy [COMPANY_01]'], ['please visit sunrise Marine Pte Ltd', 'please visit [COMPANY_01]'], ['eBay Singapore Pte Ltd', '[COMPANY_01]'], ['facility for sunrise marine pte ltd', 'facility for [COMPANY_01]'], ['Rice and Spice Pte Ltd', '[COMPANY_01]']]) assert.equal(swap(t), want);
});
