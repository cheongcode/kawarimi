/** Finds sensitive text. Pure functions, no I/O, no dependencies. */
export type Kind =
  | 'KEY' | 'SECRET' | 'CARD' | 'NRIC' | 'UEN' | 'EMAIL' | 'PHONE' | 'ACCOUNT'
  | 'REF' | 'ADDRESS' | 'COMPANY' | 'PERSON' | 'VALUE' | 'LITERAL';
/** `why` names the rule that matched, in plain words. */
export interface Span { start: number; end: number; kind: Kind; why: string }

/** Never put back into anything the AI wrote. The app already has them. */
export const NEVER_RESTORE: ReadonlySet<Kind> = new Set<Kind>(['KEY', 'SECRET', 'CARD']);

export const PRIORITY: Record<Kind, number> = {
  LITERAL: 0, KEY: 1, SECRET: 2, CARD: 3, NRIC: 4, UEN: 5, EMAIL: 6, ACCOUNT: 7,
  PHONE: 8, REF: 9, ADDRESS: 10, COMPANY: 11, PERSON: 12, VALUE: 13,
};

// ---------- checksums ----------
export function isNric(s: string): boolean {
  const b = s.toUpperCase();
  if (!/^[STFGM]\d{7}[A-Z]$/.test(b)) return false;
  const w = [2, 7, 6, 5, 4, 3, 2];
  let sum = b[0] === 'T' || b[0] === 'G' ? 4 : b[0] === 'M' ? 3 : 0;
  for (let i = 0; i < 7; i++) sum += (b.charCodeAt(i + 1) - 48) * w[i];
  const t = 'ST'.includes(b[0]) ? 'JZIHGFEDCBA' : b[0] === 'M' ? 'XWUTRQPNJLK' : 'XWUTRQPNMLK';
  return t[sum % 11] === b[8];
}
const weigh = (s: string, w: number[]) => w.reduce((a, x, i) => a + x * (s.charCodeAt(i) - 48), 0);
export function isUen(s: string): boolean {
  const b = s.toUpperCase();
  if (/^\d{8}[A-Z]$/.test(b)) return 'XMKECAWLJDB'[weigh(b, [10, 4, 9, 3, 8, 2, 7, 1]) % 11] === b[8];
  if (/^(?:18|19|20)\d{7}[A-Z]$/.test(b)) return 'ZKCMDNERGWH'[weigh(b, [10, 8, 6, 4, 9, 7, 5, 3, 1]) % 11] === b[9];
  return /^[RST]\d{2}[A-Z]{2}\d{4}[A-Z]$/.test(b);
}
export function isLuhn(s: string): boolean {
  let sum = 0, dbl = false;
  for (let i = s.length - 1; i >= 0; i--) {
    let n = s.charCodeAt(i) - 48;
    if (n < 0 || n > 9) continue;
    if (dbl && (n *= 2) > 9) n -= 9;
    sum += n; dbl = !dbl;
  }
  return sum % 10 === 0;
}

// ---------- context: what does the text just before a number say it is? ----------
const PHONE_CUE = /\b(?:call(?:ed|ing)?|phones?|tel|telephone|mobile|hp|handphone|whats?app|wa|sms|text(?:ed)?|contacts?|ring|reach|dial)\b/gi;
const ACCT_CUE = /\b(?:accounts?|acct?|a\/c|accs?|dbs|posb|ocbc|uob|maybank|citibank|hsbc|paynow|giro|iban|savings|cpf)\b/gi;
const OTHER_CUE = /\b(?:invoices?|inv|orders?|po|tickets?|tracking|shipment|jobs?|build|version|errors?|took|sku|serial|batch|commit|row|line|total|amount|sgd|usd|page|case|receipt|port|pid|timestamp|ref|reference)\b/gi;
type Cue = 'phone' | 'account' | 'other' | null;
function cueBefore(t: string, at: number): Cue {
  const s = t.slice(Math.max(0, at - 40), at).replace(/_/g, ' ');
  let best = -1; let cue: Cue = null;
  for (const [re, name] of [[PHONE_CUE, 'phone'], [ACCT_CUE, 'account'], [OTHER_CUE, 'other']] as const) {
    re.lastIndex = 0;
    for (let m; (m = re.exec(s)); ) if (m.index > best) { best = m.index; cue = name; }
  }
  return cue;
}
const PHONE_AFTER = /^[^\w\n]{0,3}(?:\w+[ \u00a0\u202f]){0,2}(?:whats?app|sms|hp|mobile|call|text)\b/i;
const UNIT_AFTER = /^\s?(?:ms|us|ns|kb|mb|gb|bytes?|rows?|users?|records?|times|%|dollars?|sgd)\b/i;

// ---------- patterns ----------
const KEY = /\b(?:sk-[\w-]{20,}|[sr]k_(?:live|test)_\w{16,}|gh[pousr]_\w{30,}|github_pat_\w{30,}|glpat-[\w-]{20,}|(?:AKIA|ASIA)[0-9A-Z]{16}|AIza[\w-]{35}|xox[abeprs]-[\w-]{10,}|npm_\w{36}|eyJ[\w-]{8,}\.eyJ[\w-]{8,}\.[\w-]*)/g;
const PEM = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g;
const ASSIGN = /(?:password|passwd|pwd|passphrase|secret|api[-_]?key|access[-_]?key|access[-_]?token|auth[-_]?token|client[-_]?secret|token)["']?\s{0,3}(?:[:=]|\bis\b)\s{0,3}(?:"([^"\n]{6,200})"|'([^'\n]{6,200})'|([^\s"'<>,;]{6,200}))/gi;
const CODE_EXPR = /^(?:(?:process|env|os|config|this|self)\.|[a-zA-Z_$][\w$]*(?:\.[a-zA-Z_$][\w$]*)*(?:\([\w$.]*\)?|\[[\w$.]*\]?)(?:\.[a-zA-Z_$][\w$]*(?:\(\))?)?$|\$?\{[\w$.]*\}?$|\[[\w$.]*\]?$)/;
const URL_CRED = /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:@\/]{0,100}:(?!\d{1,5}[?#])([^\s@\/]{1,200})@/gi;
const NRIC = /\b[STFGM]\d{7}[A-Z]\b/gi;
const NRIC_SPACED = /\b[STFGM][ \u00a0\u202f-]?\d{4}[ \u00a0\u202f-]?\d{3}[ \u00a0\u202f-]?[A-Z]\b/gi;
const UEN = /\b(?:\d{8,9}[A-Z]|[RST]\d{2}[A-Z]{2}\d{4}[A-Z])\b/gi;
const DOMAIN = /@[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63}){1,4}/iy;
const DIGITS = /(?:\+\d{1,3}[ \u00a0\u202f-]?)?(?<![\w.])\d(?:[ \u00a0\u202f-]?\d){6,18}(?![\w]|\.\d)/g;
const REF = /\b(?:loan|policy|cif|customer|client|member|facility|claim)[ \u00a0\u202f_]?(?:no|num|number|id|ref|account|acct)?\.?["']?\s{0,2}[:#]?\s{0,2}["']?((?=[A-Z0-9-]*\d{3})[A-Z]{1,5}-?\d[A-Z0-9-]{3,18}|\d{5,14})\b/gi;
const UNIT = /#\s?(?:B\d|\d{1,2})-\d{1,5}[A-Z]?\b/gi;
const POSTAL = /\b(?:singapore\s?\(?|S\s?\(|S)(\d{6})\b\)?/gi;
const STREET = 'st|street|ave|avenue|rd|road|dr|drive|cres|crescent|lane|ln|close|cl|walk|link|way|place|pl|terrace|ter|central|ring|loop|view|rise|hill|green|grove|court|ct|park|gardens?|north|south|east|west|boulevard|blvd';
const BLOCK = new RegExp(`\\b(?:apt[ \\u00a0\\u202f])?(?:blk|block)\\s?\\d{1,4}[a-z]?(?:,?\\s(?:[a-z']+\\s){1,4}?(?:${STREET})\\b\\.?(?:\\s\\d{1,3}\\b)?)`, 'gi');
const BLK = /\bblk\s?\d{1,4}[a-z]?\b(?:,?\s(?:[a-z']+\s){1,3}?(?:lor|lorong|jalan|jln)\s\d{1,3}\b)?/gi;
const HOUSE = new RegExp(`\\b\\d{1,4}[A-Z]?\\s(?:[A-Z][a-z']+\\s){1,4}(?:${STREET.split('|').map(w => w.includes('?') ? 'Gardens?' : w[0].toUpperCase() + w.slice(1)).join('|')})\\b\\.?(?:\\s\\d{1,3}\\b)?`, 'g');
const LORONG = /\b(?:\d{1,4}[A-Z]?\s)(?:Jalan|Jln|Lorong|Lor|Bukit|Kampong)\s[A-Z][a-z]+(?:\s[A-Z][a-z]+)?(?:\s\d{1,3})?\b/g;
const LITERAL = /\[[A-Z]+_\d+(?:_[A-Z]+)?\]/g;
const LABELLED_NAME = /\b(?:customer|client|full|first|last|contact|payee|beneficiary|account|borrower|patient|employee)[_ \u00a0\u202f-]name["']?\s{0,2}(?:[:=]\s{0,2}|is[ \t\u00a0\u202f]{1,2})/giu;
const NAME_IS = /\b(?:(?:my[ \u00a0\u202f]name[ \u00a0\u202f]is|i[ \u00a0\u202f]am[ \u00a0\u202f]called|ask[ \u00a0\u202f]for)[ \t\u00a0\u202f]{1,2}|(?:attn\.?|attention)(?::[ \t\u00a0\u202f]{0,2}|[ \t\u00a0\u202f]{1,2})|(name)[ \t\u00a0\u202f]?:[ \t\u00a0\u202f]{0,2})/giu;
const LABEL_TOK = /(?:[sdSD]\/[oO]|[aA]\/[lLpP])(?![\p{L}\p{N}])|(?:[\p{L}]\.){1,3}|[\p{L}]+(?:['’-][\p{L}]+)*\.?/uy;
const LEAD_TITLE = /^(?:mr|mrs|ms|mdm|madam|miss|dr|prof|encik|cik|puan|tuan)\.?(?:[ \t\u00a0\u202f]+)/i;

// ---------- people ----------
const set = (s: string) => new Set(s.split(/\s+/));
const SURNAMES = set('tan lim lee ng ong wong goh chua chan koh teo ang yeo tay ho low toh sim chong chia seah chew chen lin wang liu zhang huang lau leong loh foo fong kwek quek kwok heng phua poh pang peh png soh soon seet tham thng wee woo yap yeoh yong yuen zhou wu xu zhao cheong cheng cheung choo chin chng gan gwee han hoe hong kang kee khoo kho kong lai lam leow liew lum mok neo neoh ngiam oh ooi siow siew sng tang tong tok tng aw au boey boon yeap quah quek ooi');
const WORDY_SURNAMES = set('low sim ho han long oh kong hong gan au aw tang tong tok soon boon lam lai pang wee chin');
const STRONG_NAMES = set('muthu raman rajan kumar suresh ramesh ganesh lakshmi priya deepa anand arjun krishnan subramaniam murugan selvam vijay sanjay rahul anita kavitha nair pillai menon siti nur nurul aisyah muhammad mohamed mohammad mohd ahmad ahmed hassan hussein ismail ibrahim abdul abdullah rahman rahim faizal farhan hafiz haziq iskandar khairul zainal zulkifli aminah fatimah halimah noraini rosnah syafiq amirul izzat ridzuan farid danish nurhaliza osman azman singh kaur nguyen tran pham rajendran gopal harpreet gurpreet nadia zainab salleh yusof');
const GIVEN_NAMES = set('ravi maria dominic john james michael david daniel andrew peter paul kevin jason brandon benjamin samuel joshua ryan nicholas jonathan matthew alex alexander adam aaron eric henry george thomas robert richard william steven stephen simon marcus vincent raymond kenneth desmond terence jeremy joel ethan lucas nathan mary jane sarah rachel rebecca michelle jessica jennifer nicole amanda vanessa cheryl karen susan linda alice emily emma chloe sophie charlotte olivia amelia natalie samantha stephanie valerie vivian yvonne jasmine janice jacqueline allie charlie bob');
const TITLE_BEFORE = /\b(?:mr|mrs|ms|mdm|madam|miss|dr|prof|encik|cik|puan|tuan|uncle|auntie|aunty)\.?\s$/i;
const PINYIN = /^(?:[zcs]h|[bpmfdtnlgkhjqxrzcsyw])?(?:iang|uang|iong|[aeio]ng|ian|iao|uan|uai|[ae]i|ao|ou|[aeiu]n|i[aeu]|u[aioe]|[aeiou])$/;
const PINYIN_WORDS = set('he she we me so to do go no be hi can man men fan pan ban ran tan van ten pen den hen sun fun run gun long song king ring sing wing ping bang sue due die tie pie lie may say day pay way ha la ma pa sing hang gang china lou you mei-day cue rue tea sea a an in on un hit wan-tan tie wine tai chi yin yang feng shui wa bo');
const ZH_SUR = '王李张刘陈杨黄赵吴周徐孙马朱胡郭何高林罗郑梁谢宋唐许韩冯邓曹彭曾肖田董潘袁蔡蒋余叶杜苏魏程吕丁沈任姚卢钟姜崔谭陆范汪廖石金贾夏付方邹熊白孟秦邱江尹薛阎段雷侯龙史陶黎贺顾毛郝龚邵万钱严赖覃武戴莫孔向汤張劉陳楊黃趙吳孫馬許鄭謝韓馮鄧蕭葉蘇呂盧鍾譚陸賈鄒龍賀顧龔萬錢嚴賴湯';
const ZH_NAME = new RegExp(`(?:客户|客戶|先生|小姐|女士|姓名|借款人|担保人|联系人|叫)[:： \\u00a0\\u202f]?([${ZH_SUR}](?:(?!(?:先生|小姐|女士))[\\u4e00-\\u9fff]){1,2}?)(?=先生|小姐|女士|还|還|没|沒|的|在|说|說|要|是|有|已|今|昨|来|來|也|和|[^\\u4e00-\\u9fff]|$)`, 'g');
const ZH_NAME_AFTER = new RegExp(`([${ZH_SUR}](?:(?![的了着过在是有把被让请找问说位个些们很太都也就还没不这那某该此])[\\u4e00-\\u9fff]|[在过太都很](?![${ZH_SUR}])(?=[\\u4e00-\\u9fff](?:先生|小姐|女士))){0,2}?)(?=[ \\u00a0\\u202f]?(?:先生|小姐|女士))`, 'g');
const LINKS = set('s/o d/o a/l a/p bin binte bte bt binti');
const PARTICLES = set('de da di du del la le van von der den ter al el');
const HARD_STOP = set('and or but who whom whose which that this these those is was are were been being has have had would could should shall must not never also still just only already here there now then today yesterday tomorrow because since until unless before after from with without about regarding into over under via called call emailed email texted spoke talked said told asked wrote sent paid owes owed wants needs requested submitted lives works please pls verify check confirm update contact remind note see nric fin uen id dob hp tel phone mobile address account acct ref reference loan policy invoice order claim card bank branch amount balance status date sgd usd customer client borrower patient employee company name first last full middle surname none nil null undefined unknown tbd missing blank empty required optional provided available pending active yes ok okay the');
const LOWER_STOP = set('he she they we you it him her them us his their our your its my for nor yet will can did does do if when while where to at in on by of as a no so be am per');
const ORDINARY_LABEL = set('report summary overview draft default template example sample document file folder project product service system table sheet page section item task event plan form field value total details description title notes general settings options config admin other misc monthly weekly daily annual quarterly final backup copy test demo version release approved rejected completed');
const NOT_NAME = set('clients customers borrowers guarantors directors applicants patients patient employee employees staff members member tenant tenants agent agents manager mister names name madam miss prof encik cik puan tuan uncle auntie aunty sort list draft write summarise summarize compare rank put add help make show give find update create generate explain translate reply schedule arrange transfer approve reject verify get let did does do who what where why how which spoke talk talked saw say said see note subject attn urgent fwd fw cc yes no ok okay today tomorrow yesterday all both only just because since after before until each every some any no not never always sent the a an and or my our your his her their this that client customer please pls ask tell told call email send dear hi hello hey from to for with regarding re about is was are will can has have had if when while monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december singapore invoice order loan account bank branch note thanks thank regards borrower director guarantor applicant also but then so may dbs uob ocbc posb sgd nric fin uen hp check pay payment meet met remind contact contacted payee mr mrs ms mdm dr new old good morning afternoon evening');
const MONTHISH = set('may june april will');
const PLACE_AFTER = new RegExp(`^\\s(?:${STREET}|hospital|school|college|university|mrt|station|square|mall|plaza|centre|center|building|tower|airport|temple|mosque|church|museum|market|river|island|bank|card|cards|risk|season|limited|ltd|pte)\\b`, 'i');
const PLACES = new RegExp(`\\b(?:${'Ang Mo Kio|Sim Lim|Toa Payoh|Choa Chu Kang|Lim Chu Kang|Tan Tock Seng|Khoo Teck Puat|Ng Teng Fong|Lee Kuan Yew|Lee Kong Chian|Yio Chu Kang|Hong Kong|Hong Leong|Ho Chi Minh|Boon Lay|Boon Keng|Tanjong Pagar|Lau Pa Sat|Chinatown|Tiong Bahru'.replace(/ /g, '[ \\u00a0\\u202f]')})\\b`, 'g');
const TOKEN = /[\p{L}][\p{L}'’.-]*(?:\/[oOlLpP]\b)?/gu;
const isSp = (s: string) => s === ' ' || s === '\u00a0' || s === '\u202f';

function scanLabelled(t: string, at: number, allowQuote: boolean, requireCap: boolean): [number, number, boolean] | null {
  if (allowQuote && (t[at] === '"' || t[at] === "'")) {
    const q = t[at], limit = Math.min(t.length, at + 101);
    for (let j = at + 1; j < limit; j++) {
      const c = t[j];
      if (c === '\n' || c === '\r') break;
      if (c === '\\') { j++; continue; }
      if (c === q && !(q === "'" && /^\p{L}'\p{L}/u.test(t.slice(j - 1, j + 2)))) {
        let s = at + 1, e = j;
        while (s < e && (isSp(t[s]) || t[s] === '\t')) s++;
        while (e > s && (isSp(t[e - 1]) || t[e - 1] === '\t')) e--;
        return e > s && /\p{L}/u.test(t.slice(s, e)) ? [s, e, true] : null;
      }
    }
    at++;
  }
  const title = LEAD_TITLE.exec(t.slice(at, at + 14));
  if (title) at += title[0].length;
  const toks: { a: number; b: number; l: string; link: boolean }[] = [];
  let p = at, startedCap = false, hasLink = false;
  while (toks.length < (hasLink ? 6 : 5)) {
    if (toks.length) {
      let sp = 0;
      while (sp < 2 && p + sp < t.length && (isSp(t[p + sp]) || t[p + sp] === '\t')) sp++;
      if (!sp || (p + sp < t.length && (isSp(t[p + sp]) || t[p + sp] === '\t'))) break;
      p += sp;
    }
    LABEL_TOK.lastIndex = p;
    const m = LABEL_TOK.exec(t);
    if (!m) break;
    const raw = m[0], end = p + raw.length;
    if (end < t.length && /[\d_@\/:=]/.test(t[end])) break;
    const isInit = /^(?:[\p{L}]\.){1,3}$/u.test(raw);
    const hasDot = raw.endsWith('.');
    const word = hasDot && !isInit ? raw.slice(0, -1) : raw;
    const l = word.toLowerCase();
    const link = LINKS.has(l);
    const c0 = word.charCodeAt(0);
    const cap = word[0] !== word[0].toLowerCase() || c0 > 0x2e80;
    const sentEnd = hasDot && !isInit && l !== 'jr' && l !== 'sr' && l !== 'st';
    if (!toks.length) {
      if ((requireCap && !cap) || link || HARD_STOP.has(l) || (l === 'a' && !isInit)) break;
      if (requireCap && ORDINARY_LABEL.has(l)) break;
      startedCap = cap;
    } else if (link) {
      hasLink = true;
    } else {
      if (HARD_STOP.has(l) || (requireCap && ORDINARY_LABEL.has(l))) break;
      const afterLink = toks[toks.length - 1].link;
      // "John tan" and "Zorg blat" are still names: an unknown second word is hidden rather than leaked.
      const maybeName = (toks.length === 1 && !LOWER_STOP.has(l)) || STRONG_NAMES.has(l) || GIVEN_NAMES.has(l) || (SURNAMES.has(l) && !WORDY_SURNAMES.has(l));
      if (startedCap && !cap && !afterLink && !PARTICLES.has(l) && !maybeName) break;
      if (!startedCap && LOWER_STOP.has(l)) break;
    }
    toks.push({ a: p, b: sentEnd ? p + word.length : end, l, link });
    p = end;
    if (sentEnd || c0 > 0x2e80) break;
  }
  while (toks.length && (toks[toks.length - 1].link || PARTICLES.has(toks[toks.length - 1].l))) toks.pop();
  if (!toks.length) return null;
  const a = toks[0].a, b = toks[toks.length - 1].b;
  if (toks.length === 1 && b - a < 2 && t.charCodeAt(a) < 0x2e80) return null;
  return [a, b, false];
}

interface Tok { s: string; l: string; a: number; b: number; cap: boolean }
function people(t: string, out: Span[]): void {
  const places: [number, number][] = [];
  PLACES.lastIndex = 0;
  for (let m; (m = PLACES.exec(t)); ) places.push([m.index, m.index + m[0].length]);
  const inPlace = (a: number) => places.some(([x, y]) => a >= x && a < y);
  const add = (a: number, b: number, why: string) => {
    while (b > a && /[.'’-]/.test(t[b - 1])) b--;
    if (b > a) out.push({ start: a, end: b, kind: 'PERSON', why });
  };
  const named = /name/i.test(t);
  if (named) {
    LABELLED_NAME.lastIndex = 0;
    for (let m; (m = LABELLED_NAME.exec(t)); ) {
      const hit = scanLabelled(t, m.index + m[0].length, true, false);
      if (hit) hit[2] ? out.push({ start: hit[0], end: hit[1], kind: 'PERSON', why: 'name label' }) : add(hit[0], hit[1], 'name label');
    }
  }
  if (named || /ask\s+for|called|attn|attention/i.test(t)) {
    NAME_IS.lastIndex = 0;
    for (let m; (m = NAME_IS.exec(t)); ) {
      if (m[1]) {
        const prev = /([\p{L}\p{N}_-]+)[ \t\u00a0\u202f]*$/u.exec(t.slice(Math.max(0, m.index - 24), m.index));
        if (prev && !/^(?:my|your|his|her|their)$/i.test(prev[1])) continue;
      }
      const hit = scanLabelled(t, m.index + m[0].length, false, true);
      if (hit) add(hit[0], hit[1], 'introduced by name');
    }
  }
  if (/[\u4e00-\u9fff]/.test(t)) {
    for (const [re, why] of [[ZH_NAME, 'Chinese name after a title'], [ZH_NAME_AFTER, 'Chinese name before a title']] as const) {
      re.lastIndex = 0;
      for (let m; (m = re.exec(t)); ) { const e = m.index + m[0].length; add(e - m[1].length, e - (m[1].length - m[1].trimEnd().length), why); }
    }
  }
  // The last letter of an ID is not the first initial of the name after it.
  const inId = new Set<number>();
  for (const s of out) if (s.kind === 'NRIC' || s.kind === 'UEN') for (let i = s.start; i < s.end; i++) inId.add(i);
  let run: Tok[] = [];
  const flush = () => {
    while (run.length && (NOT_NAME.has(run[0].l) || (run.length > 1 && /^\w{3,}ing$/.test(run[0].l) && !SURNAMES.has(run[0].l)))) {
      if (MONTHISH.has(run[0].l) && run[1] && SURNAMES.has(run[1].l) && !WORDY_SURNAMES.has(run[1].l)) break;
      run.shift();
    }
    while (run.length && (NOT_NAME.has(run[run.length - 1].l) || LINKS.has(run[run.length - 1].l))) run.pop();
    const r = run; run = [];
    if (!r.length || r.length > 7) return;
    const a = r[0].a, b = r[r.length - 1].b;
    if (r.some(x => LINKS.has(x.l)) && r.length >= 3) return add(a, b, 'family link such as s/o or bin');
    if (inPlace(a) || PLACE_AFTER.test(t.slice(b, b + 14))) return;
    if (r.length <= 4 && TITLE_BEFORE.test(t.slice(Math.max(0, a - 9), a))) return add(a, b, 'title such as Mr or Mdm');
    if (r.length > 5) return;
    if (r.some(x => STRONG_NAMES.has(x.l))) return add(a, b, 'known name');
    if (MONTHISH.has(r[0].l) && r.length >= 2 && SURNAMES.has(r[1].l)) return add(a, b, 'surname');
    if (r[0].l === 'ah' && r.length === 2) return add(a, b, 'Ah name');
    if (r.some(x => GIVEN_NAMES.has(x.l))) return add(a, b, 'known name');
    if (r.length >= 2 && r.length <= 3 && r.every(x => PINYIN.test(x.l) && x.l.length > 1 && !PINYIN_WORDS.has(x.l))) return add(a, b, 'pinyin name');
    const si = r.findIndex(x => SURNAMES.has(x.l));
    if (si < 0 || r.length < 2) return;
    if (!WORDY_SURNAMES.has(r[si].l) || r.length >= 3) add(a, b, 'surname');
  };
  TOKEN.lastIndex = 0;
  let prev = -1;
  for (let m; (m = TOKEN.exec(t)); ) {
    let s = m[0];
    const l = s.toLowerCase().replace(/\.$/, '');
    const c = s.charCodeAt(0);
    const cap = s[0] !== s[0].toLowerCase() || c > 0x2e80;
    const tok: Tok = { s, l, a: m.index, b: m.index + s.length, cap };
    const gap = prev >= 0 ? t.slice(prev, tok.a) : '';
    if (run.length && !isSp(gap)) flush();
    const link = LINKS.has(l);
    const strongLower = !cap && s.length > 3 && STRONG_NAMES.has(l) && l !== 'nair';
    // One or two letters touching a digit belong to an ID such as S1234567D, not to the name beside it.
    const adj = s.replace(/-$/, '').length <= 2 && !s.endsWith('.') && !SURNAMES.has(l) && (/\d/.test(t[tok.a - 1] ?? '') || /\d/.test(t[tok.b] ?? ''));
    if (adj || inId.has(tok.a)) { flush(); prev = tok.b; continue; }
    if (cap && c < 0x2e80 && !(NOT_NAME.has(l) && run.length)) run.push(tok);
    else if (link && (run.length || l.includes('/'))) run.push(tok);
    else if (strongLower || (run.length && LINKS.has(run[run.length - 1].l) && !NOT_NAME.has(l))) run.push(tok);
    else flush();
    if (s.endsWith('.') && s.length > 3) flush();
    prev = tok.b;
  }
  flush();
}

// ---------- companies ----------
const CO = /\b(?:(pte\.?\s?ltd|private[ \u00a0\u202f]limited|sdn\.?[ \u00a0\u202f]bhd|llp)|(limited|ltd|holdings|inc|llc|corporation|corp))\b\.?/gi;
const CO_STOP = set('the a an and or my our your his her their this that client customer please pls ask tell told call email send dear hi hello from to for with regarding about is was are will can has have had if when borrower loan guarantor by of at in on under invoice pay paid owes check company firm supplier vendor lend lent approve approved bank account not no unlimited');
function companies(t: string, out: Span[]): void {
  CO.lastIndex = 0;
  for (let m; (m = CO.exec(t)); ) {
    const strong = !!m[1];
    let a = m.index, n = 0;
    while (n < 6 && a > 0 && isSp(t[a - 1])) {
      let w = a - 1; while (w > 0 && a - w < 40 && /[\w&'’().-]/.test(t[w - 1])) w--;
      const s = t.slice(w, a - 1);
      if (!s || (s.endsWith('.') && s.length > 3)) break;
      const joins = s === 'and' && n > 0 && /[A-Z][\w']*[ \u00a0\u202f]$/.test(t.slice(Math.max(0, w - 30), w));
      if (CO_STOP.has(s.toLowerCase()) && !joins) break;
      if (!strong && !joins && !/^[A-Z&(]/.test(s)) break;
      a = w; n++;
    }
    if (n) out.push({ start: a, end: m.index + m[0].length, kind: 'COMPANY', why: 'company ending such as Pte Ltd' });
  }
}

const each = (re: RegExp, t: string, fn: (m: RegExpExecArray) => void) => { re.lastIndex = 0; for (let m; (m = re.exec(t)); ) { fn(m); if (!m[0]) re.lastIndex++; } };
const local = (c: number) => (c > 96 && c < 123) || (c > 64 && c < 91) || (c > 47 && c < 58) || c === 46 || c === 95 || c === 37 || c === 43 || c === 45;

/** Find every sensitive span in one string. Result is sorted and never overlaps. */
export const detect = (t: string): Span[] => detectWith(t, null);
/** The same, plus values the caller already knows. */
export function detectWith(t: string, known: ((t: string) => Span[]) | null): Span[] {
  const out: Span[] = [];
  const push = (start: number, len: number, kind: Kind, why: string) => out.push({ start, end: start + len, kind, why });
  const hasDigit = /\d/.test(t);
  if (t.includes('[')) each(LITERAL, t, m => push(m.index, m[0].length, 'LITERAL', 'looks like a tag'));
  each(KEY, t, m => push(m.index, m[0].length, 'KEY', 'API key format'));
  if (t.includes('-----BEGIN')) each(PEM, t, m => push(m.index, m[0].length, 'KEY', 'private key block'));
  if (/pass|pwd|secret|token|key/i.test(t)) each(ASSIGN, t, m => {
    const v = m[1] ?? m[2] ?? m[3];
    const quoted = m[3] === undefined;
    const looksSecret = /\d/.test(v) && /[a-z]/i.test(v) || /[^\w\s.()[\]{}:]/.test(v);
    // A digit before the bracket, as in P4ss(word), is more likely a password than a function call.
    const code = CODE_EXPR.test(v) && !/^\w*\d\w*[([]/.test(v);
    if (!quoted && (code || !looksSecret)) return;
    if (quoted && /\s/.test(v) && !looksSecret) return;
    push(m.index + m[0].length - v.length - (quoted ? 1 : 0), v.length, 'SECRET', 'follows a password or token label');
  });
  const credAt = new Set<number>();
  if (t.includes('://')) each(URL_CRED, t, m => {
    const at = m.index + m[0].length - 1;
    credAt.add(at);
    push(at - m[1].length, m[1].length, 'SECRET', 'password inside a link');
  });
  for (let i = t.indexOf('@'); i >= 0; i = t.indexOf('@', i + 1)) {
    if (credAt.has(i)) continue;
    let a = i; while (a > 0 && i - a < 64 && local(t.charCodeAt(a - 1))) a--;
    DOMAIN.lastIndex = i; const m = a < i ? DOMAIN.exec(t) : null;
    if (m) push(a, i - a + m[0].length, 'EMAIL', 'email format');
  }
  if (hasDigit) {
    each(NRIC, t, m => { if (isNric(m[0])) push(m.index, 9, 'NRIC', 'valid NRIC or FIN'); });
    each(NRIC_SPACED, t, m => { if (m[0].length > 9 && isNric(m[0].replace(/[ \u00a0\u202f-]/g, ''))) push(m.index, m[0].length, 'NRIC', 'valid NRIC or FIN'); });
    each(UEN, t, m => { if (isUen(m[0])) push(m.index, m[0].length, 'UEN', 'valid UEN'); });
    each(DIGITS, t, m => {
      const raw = m[0], d = raw.replace(/\D/g, ''), at = m.index, after = t.slice(at + raw.length, at + raw.length + 30);
      if (raw[0] === '+') { if (d.length >= 8 && d.length <= 15) push(at, raw.length, 'PHONE', 'country code'); return; }
      if (d.length >= 13 && /^[3-6]/.test(d) && isLuhn(d)) return void push(at, raw.length, 'CARD', 'valid card number');
      const cue = cueBefore(t, at);
      if (cue === 'account' && d.length >= 7 && d.length <= 14) return void push(at, raw.length, 'ACCOUNT', 'number after a bank or account word');
      if (/^(?:65)?[3689]\d{7}$/.test(d)) {
        const grouped = /^(?:65[ \u00a0\u202f-]?)?\d{4}[ \u00a0\u202f-]\d{4}$/.test(raw);
        if (cue === 'phone' || (cue !== 'other' && !UNIT_AFTER.test(after) && (grouped || t.trim() === raw)) || PHONE_AFTER.test(after)) push(at, raw.length, 'PHONE', 'Singapore phone format');
      }
    });
    each(REF, t, m => { const v = m[1]; push(m.index + m[0].length - v.length, v.length, 'REF', 'loan, policy or customer number'); });
    each(UNIT, t, m => push(m.index, m[0].length, 'ADDRESS', 'unit number'));
    each(POSTAL, t, m => push(m.index, m[0].length, 'ADDRESS', 'postal code'));
    for (const re of [BLOCK, BLK, HOUSE, LORONG]) each(re, t, m => /^block[^A-Z]*$/.test(m[0]) || push(m.index, m[0].trimEnd().length, 'ADDRESS', 'street address'));
  }
  companies(t, out);
  people(t, out);
  if (known) out.push(...known(t));
  return resolve(out);
}

/** Overlaps become one span covering both, so no fragment is left behind. */
export function resolve(s: Span[]): Span[] {
  if (s.length < 2) return s;
  s.sort((x, y) => x.start - y.start || PRIORITY[x.kind] - PRIORITY[y.kind]);
  const r: Span[] = [{ ...s[0] }];
  for (let i = 1; i < s.length; i++) {
    const p = r[r.length - 1], c = s[i];
    if (c.start < p.end) {
      p.end = Math.max(p.end, c.end);
      // A tag-like part must not make a secret restorable, so any real kind beats LITERAL.
      if (p.kind === 'LITERAL' || (c.kind !== 'LITERAL' && PRIORITY[c.kind] < PRIORITY[p.kind])) { p.kind = c.kind; p.why = c.why; }
    } else r.push({ ...c });
  }
  return r;
}
/** Words too ordinary to treat as a short form of a known name. */
export const usableAlias = (w: string) => /^[A-Z][\p{Ll}]{2,}$/u.test(w) && !NOT_NAME.has(w.toLowerCase()) && !WORDY_SURNAMES.has(w.toLowerCase()) && !LINKS.has(w.toLowerCase());
