/** IDs, bank accounts, phones and addresses from outside Singapore. Check digits are verified wherever the format has them. */
import type { Kind, Span } from './detect.js';

const digits = (s: string) => s.replace(/\D/g, '');
const same = (d: string) => /^(\d)\1+$/.test(d);
function luhn(d: string): boolean {
  let sum = 0;
  for (let i = 0; i < d.length; i++) { let n = +d[d.length - 1 - i]; if (i % 2) n = n > 4 ? n * 2 - 9 : n * 2; sum += n; }
  return sum % 10 === 0;
}
/** Remainder of a long number, letters counting as 10 to 35. */
const mod = (s: string, m: number) => { let r = 0; for (const c of s) { const n = parseInt(c, 36); r = (n > 9 ? r * 100 + n : r * 10 + n) % m; } return r; };
/** Lengths by country, so an account with a typing mistake is still recognised. */
const IBAN_LENGTH: Record<string, number> = { AT: 20, BE: 16, BR: 29, CH: 21, CZ: 24, DE: 22, DK: 18, ES: 24, FI: 18, FR: 27, GB: 22, GR: 27, HU: 28, IE: 22, IT: 27, LU: 20, NL: 18, NO: 15, PL: 28, PT: 25, RO: 24, SE: 24 };
/** An IBAN starting at `at`: its length in the text, or 0. */
function ibanAt(t: string, at: number): number {
  let code = '', i = at, gap = 0;
  const want = IBAN_LENGTH[t.slice(at, at + 2).toUpperCase()];
  for (; i < t.length && code.length < (want ?? 34); i++) {
    if (/[a-z\d]/i.test(t[i])) { code += t[i].toUpperCase(); gap = 0; } else if (!/[ \u00a0-]/.test(t[i]) || gap++) break;
  }
  const length = i - gap - at;
  if (want ? code.length !== want || /[\p{L}\d]/u.test(t[i] ?? '') : code.length < 15 || mod(code.slice(4) + code.slice(0, 4), 97) !== 1) return 0;
  return length;
}
const MULT = ['0123456789', '1234067895', '2340178956', '3401289567', '4012395678', '5987604321', '6598710432', '7659821043', '8765932104', '9876543210'];
const PERM = ['0123456789', '1576283094', '5803796142', '8916043527', '9453126870', '4286573901', '2793806415', '7046913258'];
/** Polish national ID: a date, a serial number and a check digit. */
const pesel = (d: string) => (10 - [1, 3, 7, 9, 1, 3, 7, 9, 1, 3].reduce((a, x, i) => a + x * +d[i], 0) % 10) % 10 === +d[10];
const aadhaar = (d: string) => { let c = 0; [...d].reverse().forEach((n, i) => { c = +MULT[c][+PERM[i % 8][+n]]; }); return c === 0; };
const cpf = (d: string) => { const check = (n: number) => { let s = 0; for (let i = 0; i < n; i++) s += +d[i] * (n + 1 - i); return s * 10 % 11 % 10; }; return !same(d) && check(9) === +d[9] && check(10) === +d[10]; };
const dni = (s: string) => { const c = s.replace(/[\s.-]/g, '').toUpperCase(), n = c.replace(/^[XYZ]/, x => String('XYZ'.indexOf(x))); return 'TRWAGMYFPDXBNJZSQVHLCKE'[parseInt(n, 10) % 23] === c[c.length - 1]; };
const nir = (d: string) => 97 - Number(BigInt(d.slice(0, 13)) % 97n) === +d.slice(13);

const ID_SHAPE = /\d{6}|\d{2,4}[-. ]\d{2,4}[-. ]\d|[A-Z]{2} ?\d\d ?\d/i, LETTER_ID_SHAPE = /[A-ZÑ&]{4}\d{2}/i, IBAN_START = /\b[A-Z]{2}\d\d(?=[ -]?[A-Z0-9]{4}[ -]?[A-Z0-9]{2})/gi, PHONE_SHAPE = /\+\d|\d{5} \d{6}|\d[)-.  ]{1,2}\d{2,5}[-. ]\d{2}|\b0\d{1,3}[-\/]\d{6}/;
/** What comes before a number that is not personal. */
const OTHER_NUMBER = /(?:#|\b(?:part|order|ticket|sku|bin|serial|invoice|version|item|batch|build|tracking|lot)(?: (?:no|number|id))?\.?[ :=#"]{1,3})$/i;
type Rule = [RegExp, Kind, string, ((s: string) => boolean)?];
/** Formats distinctive enough to stand alone. One quick look at the shape decides if a group is tried at all. */
const ALONE: [RegExp, Rule[]][] = [
  [ID_SHAPE, [
    [/(?<![\d.-])\d{2}[02468][1-9](?:0[1-9]|[12]\d|3[01])\d{5}(?![\d-])|(?<![\d.-])\d{2}[13579][0-2](?:0[1-9]|[12]\d|3[01])\d{5}(?![\d-])/g, 'NRIC', 'valid Polish ID', pesel],
    [/(?<![\d-])784-?(?:19|20)\d{2}-?\d{7}-?\d(?![\d-])/g, 'NRIC', 'Emirates ID format'],
    [/(?<![\w-])(?!000|666|9)\d{3}-(?!00)\d{2}-(?!0000)\d{4}(?![\w-])/g, 'NRIC', 'US Social Security number format'],
    [/\b(?!BG|GB|KN|NK|NT|TN|ZZ)[A-CEGHJ-PR-TW-Z][A-CEGHJ-NPR-TW-Z] ?\d{2} ?\d{2} ?\d{2} ?[A-D]\b/gi, 'NRIC', 'UK National Insurance number format'],
    [/(?<![\w-])(?:\d{8}|\d{2}\.\d{3}\.\d{3}|[XYZ]-?\d{7})-?[A-Z](?![\w-])/gi, 'NRIC', 'valid Spanish ID', dni],
    [/(?<![\d-])\d{4}[ -]\d{4}[ -]\d{4}(?![\d-]| \d)/g, 'NRIC', 'valid Indian Aadhaar', s => aadhaar(digits(s))],
    [/(?<![\d.])\d{3}\.\d{3}\.\d{3}-\d{2}(?!\d)/g, 'NRIC', 'valid Brazilian CPF', s => cpf(digits(s))],
    [/(?<!\d)[12] ?\d{2} ?(?:0[1-9]|1[0-2]|[2-9]\d) ?\d{2} ?\d{3} ?\d{3} ?\d{2}(?!\d)/g, 'NRIC', 'valid French social security number', s => nir(digits(s))],
    [/(?<![\d-])\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])-[1-8]\d{6}(?![\d-])/g, 'NRIC', 'Korean resident number format'],
    [/(?<![\d-])(?:19|20)?\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])[-+]\d{4}(?![\d-])/g, 'NRIC', 'valid Swedish personal number', s => luhn(digits(s).slice(-10))],
    [/(?<!\d)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{4}[01]\d{2}(?!\d)/g, 'NRIC', 'valid South African ID', luhn],
  ]],
  [LETTER_ID_SHAPE, [
    [/\b[A-Z]{3}[ABCFGHLJPT][A-Z]\d{4}[A-Z]\b/g, 'NRIC', 'Indian PAN format'],
    [/\b[A-Z]{6}\d{2}[A-EHLMPRST]\d{2}[A-Z]\d{3}[A-Z]\b/gi, 'NRIC', 'Italian tax code format'],
    [/\b[A-Z][AEIOUX][A-Z]{2}\d{6}[HMX][A-Z]{5}[A-Z0-9]\d\b/g, 'NRIC', 'Mexican CURP format'],
    [/\b[A-ZÑ&]{4}\d{6}[A-Z0-9]{3}\b/g, 'NRIC', 'Mexican RFC format'],
  ]],
  [PHONE_SHAPE, [
    [/(?<![\w+(-])(?:\(\d{3}\) ?|\d{3}[-. ])[2-9]\d{2}[-. ]\d{4}(?![\w-])/g, 'PHONE', 'North American phone format'],
    [/(?<![\w-])\(?0\d{1,4}\)?[ -]\d{2,5}[ -]\d{3,4}(?:[ -]\d{2,4})?(?![\w-])/g, 'PHONE', 'phone format'],
    [/(?<![\d-])0\d{4} \d{6}(?![\d-])/g, 'PHONE', 'UK phone format'],
    [/(?<![\w-])0[1-9]\d{0,2}[-\/]\d{6,8}(?![\w-])/g, 'PHONE', 'phone format'],
    [/\(\d{2}\) ?9?\d{4}-\d{4}(?!\d)/g, 'PHONE', 'Brazilian phone format'],
    [/(?<!\d)0\d(?:[ .]\d{2}){4}(?!\d)/g, 'PHONE', 'French phone format'],
    [/\+\d{1,3}[ .-]?\(?\d{1,4}\)?(?:[ .\/-]?\d{2,4}){2,4}(?!\d)/g, 'PHONE', 'country code'],
  ]],
];
/** These need a word nearby that says what the number is. */
const LABELLED: [RegExp, RegExp, Kind, string][] = [
  [/\b(?:ssn|social security|sin|tfn|tax (?:id|file|number)|medicare|nino|national insurance|nhs|ppsn?|aadhaa?r|pan|cpf|cnpj|dni|nie|nif|pesel|nip|regon|ird|kimlik\S*|emirates id|kra pin|steuer\S*|personalausweis\S*|bsn|burgerservicenummer|personnummer|my ?number|individual number|citizen service number|partita iva|vat(?: (?:no|number|registration))?|ein|id fiscal|national id number|identity card|nin|bvn|curp|rfc|codice fiscale|numéro de sécurité sociale|national id|id (?:no|number|card)|identity (?:no|number)|driver'?s? licen[cs]e|licen[cs]e (?:no|number)|passport|passeport|pasaporte|reisepass\S*|paszport\S*|passaporto)\b|マイナンバー|個人番号|주민등록번호|パスポート|आधार(?: संख्या)?|आधार/iu, /[A-Z]{0,3}\d(?:[A-Z0-9]|[ .\/-](?=[A-Z]?\d|[A-Z]\b)[A-Z0-9]){4,17}\b/iu, 'NRIC', 'ID number beside its label'],
  [/\b(?:account(?:_?(?:no|number))?|acct?|a\/c|nuban|konto\S*|compte|cuenta|conto|rekening\S*|conta|routing|aba|sort ?code|bsb|ifsc|iban|clabe|swift|bic|branch code|transit|checking|savings|payroll details|bank details|payment details|sepa)\b|口座番号|계좌/iu, /(?:[A-Z]{1,4}[ -]?)?\d(?:[A-Z0-9]|[ -]\d){4,21}\b/iu, 'ACCOUNT', 'number after a bank word'],
  [/\b(?:call|phone|tel|telefon\S*|telefono|teléfono|téléphone|telefone|celular|llámame|llamar|ligue|appelez|anrufen|mobile|cell|móvil|handy|whatsapp|sms|text|fax|dzwoń|ring)\b|電話|전화/iu, /\(?\+?\d(?:[ ().\/-]{0,2}\d){7,13}(?!\d)/u, 'PHONE', 'number after a phone word'],
];
/** Compiled once: building a pattern costs far more than running it. */
const FILLER = '^[\\s:#=.,"\'()\\[\\]-]{0,6}(?:(?:no|nr|num|number|nummer|numéro|número|numero|n[ºo°]|is|was|ist|est|es|jest|on|to|at|me|us|código|code|ending|für|for|of|é|al|au|belongs|は|是)\\.?[\\s:#="\']{0,3}){0,3}';
const FAR = /^[^\d\n]{0,40}?\b([A-Z]{0,2}\d(?:[ .\/-]?\d){6,13}[A-Z]?)\b/;
const LABELS = LABELLED.map(([label, value, kind, why]) => ({ all: new RegExp(label.source, 'gi'), near: new RegExp(FILLER + '(' + value.source + ')', 'i'), kind, why }));
const UK_PAIR = /(?<![\d-])\d{2}[ -]\d{2}[ -]\d{2}[\s,/|]{1,4}(?:a\/c |acc(?:oun)?t )?\d{8}(?!\d)/gi;
const SORT_CODE = /(?<![\d-])\d{2}-\d{2}-\d{2}(?![\d-])/g;

const NAME = "[\\p{Lu}][\\p{L}'’.-]{0,30}";
const WESTERN = 'Street|St|Avenue|Ave|Road|Rd|Lane|Ln|Drive|Dr|Boulevard|Blvd|Court|Ct|Way|Place|Pl|Square|Sq|Terrace|Crescent|Close|Parkway|Pkwy|Highway|Hwy|Circle|Row|Mews|Gardens|Grove|Hill|Quay|Parade|Esplanade|Nagar|Marg|Colony|Estate|Crest|Walk|Green|Trail|Rise|View|Heights|Loop|Bend|Alley|Wharf|Park|Arch|Bow|Mount|Ridge|Plaza|Path|Chase|Vale|Dale|Mead|Reach|Landing';
/** What may follow the street: a flat, a postcode, a town or a state, up to five of them. */
const CODE = '(?:[A-Z]{2,3} )?(?:\\d{2}-\\d{3}|\\d{3} \\d{2}|\\d{4,6}(?:-\\d{3,4})?|[A-Z]{1,2}\\d[A-Z\\d]? ?\\d[A-Z]{2}|[A-Z]\\d[A-Z] ?\\d[A-Z]\\d|[A-Z]\\d[\\dW] ?[A-Z\\d]{4})(?![\\p{L}\\d])';
const TOWN = NAME + '(?![\\p{L}\\p{N}])';
const TAIL = `(?:,? (?:${CODE}(?: [A-Z]{2}(?![\\p{L}]))?(?: ${NAME}){0,2}|(?:[Aa]pt?|[Ff]lat|[Uu]nit|[Ss]uite|[Pp]iso|[Cc]ol|#)\\.? ?[\\p{L}\\d-]{1,8}|\\d{1,2}[º°ª] ?[A-Z]?)| - [A-Z]{2}(?![\\p{L}])|, (?:${TOWN}(?: ${TOWN}){0,2}(?: ${CODE}| \\d{1,2}(?!\\d))?)){0,5}`;
const ADDRESS: RegExp[] = [
  // 14 Elm Street, Flat 2, Leeds LS1 4AB   and   500 Oak Ave, Austin, TX 78701
  new RegExp(`(?<![\\p{L}\\p{N}])(?:(?:Flat|Apt|Apartment|Unit|Suite|No\\.?) ?[\\w-]{1,5},? )?(?:(?:House|Villa|Plot) \\d{1,5}[A-Za-z]?,|(?:\\d{1,4}\\/)?\\d{1,5}[A-Za-z]?(?:-\\d{1,4})?) (?:${NAME} ){1,4}(?:${WESTERN})\\b\\.?${TAIL}`, 'gu'),
  // 12 rue des Lilas, 75011 Paris   Calle Mayor 5, 28013 Madrid   ul. Długa 7/3, 00-238 Warszawa
  new RegExp(`(?<![\\p{L}\\p{N}])(?:\\d{1,4}(?: ?(?:bis|ter))?,? )?(?:[Rr]ue|[Aa]venue|[Bb]oulevard|[Cc]hemin|[Pp]lace|[Aa]llée|[Cc]alle|C\\/|[Aa]venida|Av\\.|[Pp]laza|[Pp]aseo|[Cc]arrera|[Vv]ia|[Vv]iale|[Pp]iazza|[Cc]orso|[Rr]ua|[Tt]ravessa|ul\\.|al\\.|os\\.|[Ss]track[a-z]*) (?:(?:de la|de los|de las|del|dello|della|delle|dei|degli|des|de|du|di|da|dos|das|do|la|le|los|las) )?${NAME}(?: (?:(?:de|del|di|da|do|la|e|y) )?${NAME}){0,3}(?:,? (?:n[ºo°]\\.? ?)?\\d{1,4}[A-Za-z]?(?:\\/\\d{1,4})?(?![\\d-]))?${TAIL}`, 'gu'),
  // Lindenstraße 12, 10969 Berlin   Keizersgracht 84, 1015 CT Amsterdam   Storgatan 5
  new RegExp(`(?<![\\p{L}])[\\p{Lu}][\\p{L}-]{0,30}(?:straße|strasse|str\\.|weg|platz|allee|gasse|ufer|damm|bogen|stieg|straat|gracht|laan|plein|kade|gatan|vägen|gata|väg) \\d{1,4}[A-Za-z]?${TAIL}`, 'gu'),
  // 〒150-0002 東京都渋谷区渋谷2-21-1   서울특별시 강남구 테헤란로 152
  /〒?\d{3}-\d{4}[ 　]?[\u3040-\u30ff\u4e00-\u9fff]{3,20}(?:[\d０-９][\d０-９ー−\-丁目番地号]{0,16})?/gu,
  /[\u4e00-\u9fff]{2,3}[都道府県][\u3040-\u30ff\u4e00-\u9fff]{1,6}[市区町村][\u3040-\u30ff\u4e00-\u9fff]{0,12}[\d０-９][\d０-９ー−\-丁目番地号]{0,16}/gu,
  /(?<![가-힣])[가-힣]{1,10}(?:특별시|광역시|시|도) [가-힣]+(?:구|군|시) [가-힣\d]+(?:로|길|동)(?: ?\d+(?:-\d+)?)?(?:, ?\d+(?:동|호|층))*/gu,
];
const HAS_STREET = new RegExp(`\\b(?:${WESTERN})\\b|[Rr]ue |[Vv]i[aA]|[Aa]v|[Bb]oul|[Cc]hemin|[Pp]la|[Aa]llée|[Cc]alle|C\\/|[Pp]aseo|[Cc]arr|[Pp]iaz|[Cc]orso|[Rr]ua|[Tt]rav|[ulaos]{2}\\.|stra|str\\.|weg|platz|allee|gasse|ufer|damm|bogen|stieg|gracht|laan|plein|kade|gat|väg`);

/** Common Japanese surnames, then a given name, in text that also has kana. */
const JA_NAME = /(?<![\u4e00-\u9fff])(?:[\u3040-\u309f]{0,8})((?:佐藤|鈴木|高橋|田中|伊藤|渡辺|渡邊|山本|中村|小林|加藤|吉田|山田|佐々木|山口|松本|井上|木村|清水|斎藤|斉藤|山崎|中島|阿部|池田|橋本|石川|山下|小川|石井|長谷川|後藤|岡田|近藤|前田|藤田|遠藤|青木|坂本|村上|太田|金子|藤井|福田|西村|三浦|竹内|中川|岡本|松田|原田|中野|小野|田村|藤原|中山|石田|小島|和田|森田|内田|柴田|酒井|原口|横山|宮崎|宮本|高木|安藤|谷口|大野|丸山|今井|河野|藤本|村田|武田|上野|杉山|増田|平野|大塚|千葉|久保|松井|小山|野口|桜井|菊地|菊池|松岡|松尾|野村|渡部|新井|市川|水野|吉川|北村|黒田|永井|川口|川崎|上田|森本|浅野|大西|本田|黒木|関口)[ 　]?[\u4e00-\u9fff]{1,2}[\u3040-\u309f]?)(?=さん|様|さま|氏|くん|君|ちゃん|先生|と|を|が|は|の|に|へ|で|も|から|です|宛|、|。|[^\u3040-\u30ff\u4e00-\u9fff]|$)/gu;
const KO_NAME = /(?<![가-힣])((?:김|이|박|최|정|강|조|윤|장|임|한|오|서|신|권|황|안|송|홍|유|전|고|문|양|손|배|백|허|남|심|노|하)[가-힣]{2})(?= ?(?:씨|님|입니다|이에요|에게|께서|께|과장|대리|팀장|부장|고객|선생))/gu;
const KO_WORDS = new Set('서비스 이메일 전화번 고객센 정보를 안내문 이용자 신청서 전문가 배송지 주소지 이벤트 문의처 사용자 조회수 한국인 외국인 정답은 이것은 하나씩 고객님 이용객'.split(' '));

/** Adds what it finds to `out`. */
export function worldwide(t: string, out: Span[]): void {
  const push = (start: number, len: number, kind: Kind, why: string) => out.push({ start, end: start + len, kind, why });
  if (/[\u3040-\u30ff]/.test(t)) for (const m of t.matchAll(JA_NAME)) push(m.index + m[0].length - m[1].length, m[1].length, 'PERSON', 'Japanese surname and name');
  if (/[가-힣]/.test(t)) for (const m of t.matchAll(KO_NAME)) if (!KO_WORDS.has(m[1])) push(m.index, 3, 'PERSON', 'Korean surname and name');
  if (!/\d/.test(t)) return;
  for (const [shape, rules] of ALONE) if (shape.test(t)) for (const [re, kind, why, valid] of rules) for (const m of t.matchAll(re)) if ((!valid || valid(m[0])) && !OTHER_NUMBER.test(t.slice(Math.max(0, m.index - 20), m.index))) push(m.index, m[0].length, kind, why);
  for (const m of t.matchAll(IBAN_START)) { const n = ibanAt(t, m.index); if (n) push(m.index, n, 'ACCOUNT', 'IBAN'); }
  for (const { all, near, kind, why } of LABELS) {
    all.lastIndex = 0;
    for (let m; (m = all.exec(t)); ) {
      const end = m.index + m[0].length, rest = t.slice(end, end + 90), clear = kind !== 'PHONE' && (/^[A-Z]{3,}$/.test(m[0]) || /\s/.test(m[0]) || kind === 'NRIC' && m[0].length > 5);
      const v = near.exec(rest) ?? (clear ? FAR.exec(rest) : null);
      if (v) push(end + v[0].length - v[1].length, v[1].trimEnd().length, kind, why);
    }
  }
  for (const m of t.matchAll(UK_PAIR)) push(m.index, m[0].length, 'ACCOUNT', 'UK sort code and account');
  if (/sort|bank|account/i.test(t)) for (const m of t.matchAll(SORT_CODE)) push(m.index, 8, 'ACCOUNT', 'UK sort code');
  if (HAS_STREET.test(t)) for (const re of ADDRESS.slice(0, 3)) for (const m of t.matchAll(re)) if (/\d/.test(m[0])) push(m.index, m[0].trimEnd().length, 'ADDRESS', 'street address');
  if (/[\u3040-\u9fff가-힣]/.test(t)) for (const re of ADDRESS.slice(3)) for (const m of t.matchAll(re)) push(m.index, m[0].trimEnd().length, 'ADDRESS', 'street address');
}
