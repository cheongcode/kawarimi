import { encoded } from './encoded.js';
import { informalNames, phrasesIn } from './informal.js';
import { each, normalise } from './match.js';
import { isOrdinary } from './ordinary.js';
import { strangers } from './strangers.js';
import { worldwide } from './world.js';

/** Finds sensitive text. Pure functions, no I/O, no dependencies. */
export type Kind =
  | 'KEY' | 'SECRET' | 'CARD' | 'NRIC' | 'UEN' | 'EMAIL' | 'PHONE' | 'ACCOUNT'
  | 'REF' | 'ADDRESS' | 'COMPANY' | 'PERSON' | 'ENCODED' | 'VALUE' | 'LITERAL';
/** `why` names the rule that matched, in plain words. */
export interface Span { start: number; end: number; kind: Kind; why: string }

/** Never put back into anything the AI wrote. The app already has them. */
export const NEVER_RESTORE: ReadonlySet<Kind> = new Set<Kind>(['KEY', 'SECRET', 'CARD']);

export const PRIORITY: Record<Kind, number> = {
  LITERAL: 0, KEY: 1, SECRET: 2, CARD: 3, NRIC: 4, UEN: 5, EMAIL: 6, ACCOUNT: 7,
  PHONE: 8, REF: 9, ADDRESS: 10, COMPANY: 11, PERSON: 12, ENCODED: 13, VALUE: 14,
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
const NUMBER_CUE = /\b(?:((?:home|office|work|mobile)[_ ]?(?:tel|phone|no|number)|call(?:ed|ing)?|phones?|tel|telephone|mobile|hp|handphone|whats?app|wa|sms|text(?:ed)?|contacts?|ring|reach|dial)|((?:bank )?transfer(?:red)? to|accounts?|accnts?|acct?|a\/c|accs?|dbs|posb|ocbc|uob|maybank|citibank|hsbc|paynow|giro|iban|savings|cpf)|quotes?|quotation|invoices?|inv|orders?|order ?(?:no|number|id)|cartons?|(?:pick|packing) list|stock|items?|parts?|max[ _]?(?:rows?|count|size|length|items?)|count|qty|quantity|const|po|tickets?|tracking|shipment|jobs?|build|version|model|errors?|took|sku|serial|batch|commit|row|total|amount|sgd|usd|page|case|receipt|port|pid|timestamp|ref|reference)\b/gi;
type Cue = 'phone' | 'account' | 'other' | null;
function cueBefore(t: string, at: number): Cue {
  const s = t.slice(Math.max(0, at - 40), at).replace(/_/g, ' ');
  let cue: Cue = null;
  NUMBER_CUE.lastIndex = 0;
  for (let m; (m = NUMBER_CUE.exec(s)); ) cue = m[1] ? 'phone' : m[2] ? 'account' : 'other';
  return cue;
}
const PHONE_AFTER = /^[^\w\n]{0,3}(?:\w+[ \u00a0\u202f]){0,2}(?:whats?app|sms|hp|mobile|call|text)\b/i;
const UNIT_AFTER = /^\s?(?:points?|pts|views?|likes?|steps|coins|calories|people|units?|pcs|items?|followers|ms|us|ns|kb|mb|gb|bytes?|rows?|users?|records?|times|%|dollars?|cents?|complete|sgd)\b/i;

// ---------- patterns ----------
const KEY = /\b(?:https:\/\/hooks\.slack\.com\/services\/[\w\/]{20,}|whsec_\w{10,}|\d{8,10}:(?=[\w-]*[A-Za-z])[\w-]{30,}|sk-[\w-]{20,}|[sr]k_(?:live|test)_\w{16,}|gh[pousr]_\w{30,}|github_pat_\w{30,}|glpat-[\w-]{20,}|(?:AKIA|ASIA)[0-9A-Z]{16}|AIza[\w-]{35}|xox[abeprs]-[\w-]{10,}|npm_\w{36}|eyJ[\w-]{8,}\.eyJ[\w-]{8,}\.[\w-]*)/g;
const PEM = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g;
const ASSIGN = /(?:password|passwd|pwd|passphrase|secret|api[-_]?key|access[-_]?key|access[-_]?token|auth[-_]?token|client[-_]?secret|session[-_]?id|token)["']?\s{0,3}(?:[:=]|\bis\b)\s{0,3}(?:"([^"\n]{6,200})"|'([^'\n]{6,200})'|([^\s"'<>,;]{6,200}))/gi;
const CODE_EXPR = /^(?:(?:process|env|os|config|this|self)\.|[a-zA-Z_$][\w$]*(?:\.[a-zA-Z_$][\w$]*)*(?:\([\w$.]*\)?|\[[\w$.]*\]?)(?:\.[a-zA-Z_$][\w$]*(?:\(\))?)?$|\$?\{[\w$.]*\}?$|\[[\w$.]*\]?$)/;
const URL_CRED = /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:@\/]{0,100}:(?!\d{1,5}[?#])([^\s\/]{1,200})@/gi;
const NRIC = /\b[STFGM][ \u00a0\u202f-]?\d{4}[ \u00a0\u202f-]?\d{3}[ \u00a0\u202f-]?[A-Z]\b/gi;
/** Right shape, wrong check letter: more likely a typing mistake than something else. */
const NRIC_LIKE = /(?<![\w-])[STFGM](?:[ .-]?\d){7}[ .-]?[A-Z](?![\w-])/gi;
const PASSPORT = /\bpassport(?:\s(?:no|num|number))?[\s.:#]{1,3}(?:is\s)?([A-Z]{1,2}\d{6,8}[A-Z]?)\b/gi;
/** An IC with some of its digits already covered, as in S92****8D. */
const MASKED = /(?<![\w*•])[STFGM](?=[\d*•xX]{7}[A-Z](?![\w*]))(?=\S{0,7}[*•xX]{3})[\d*•xX]{7}[A-Z]/g;
const LAST_FEW = /\blast (?:few|four|4|3|three)(?: (?:chars?|characters?|digits?|letters?))?\b[^\n\d]{0,12}(\d{3}[A-Z])\b/gi;
const UEN_LABEL = /\buen\b[^\n\d]{0,12}?\b([TSR]?\d{2}[A-Z]{2}\d{4}[A-Z]|\d{8,9}[A-Z])\b/gi;
const BRACKET_PHONE = /\(\+?65\)[ -]?\d{4}[ -]?\d{4}(?!\d)/g;
const LAST_FOUR_ANY = /(?<![\w-])\d{3}[A-Z](?![\w-])/gi;
const LAST_FOUR = /(?<![\w-])(\d{3}[A-Z]|[STFGM]\d{7})\b(?=[^.\n]{0,24}\b(?:nric|ic|fin)\b)/gi;
const NRIC_LABEL = /\b(?:nric|fin|ic|i\/c)\b(?:\s?(?:no|num|number|ends?|ending|last\s?4))*[\s.:#=-]{0,3}(?:(?:is|was|in|with)\s)?([stfgm]?[ -]?\d{4}[ -]?\d{3}(?:[ -]?[a-z]\b)?|[stfgm]?x{4,5}\d{3}[a-z]|\d{3}[a-z])\b/gi;
const UEN = /\b(?:\d{8,9}[A-Z]|[RST]\d{2}[A-Z]{2}\d{4}[A-Z])\b/gi;
const DOMAIN = /@[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63}){1,4}/iy;
const DIGITS = /(?:\+\d{1,3}[ \u00a0\u202f-]?)?(?<![\w.])\d(?:[ \u00a0\u202f-]?\d){6,18}(?![\w]|\.\d)/g;
const REF = /\b(?:loan|policy|cif|customer|client|member|facility|claim)[ \u00a0\u202f_]?(?:no|num|number|id|ref|account|acct)?\.?["']?\s{0,2}[:#]?\s{0,2}["']?((?=[A-Z0-9-]*\d{3})[A-Z]{1,5}-?\d[A-Z0-9-]{3,18}|\d{5,14})\b/gi;
/** DBS, POSB, OCBC and UOB accounts as printed on statements. */
const ACCOUNT_SHAPE = /(?<![\w-])(?:\d{3}-\d{5,6}-\d{1,3}|\d{2}-\d{7}-\d)(?![\w-])/g;
const ACCOUNT_END = /\b(?:account|acct?|card)\b[^.\n]{0,24}\bend(?:s|ing)?\s(?:in\s|with\s)?(\d{4})\b/gi;
const DOTTED_PHONE = /(?<![\w.])[3689]\d{3}\.\d{4}(?![\w.])/g;
const BLOCK_UNIT = /\b(?:blk|block)\s\d{1,4}[a-z]?\s[^\n]{3,40}?\s(\d{2}-\d{2,5})\b/gi;
/** Something that looks like a password, close after a word about logging in. */
const LOGIN_WORD = /\b(?:pass(?:word|code|phrase)?|pwd?|pw|unlocks?|log ?in|sign in|credentials?|wifi|creds?)\b/i;
const MIXED = /(?<![\w#@/.])(?=[^\s]{0,40}[a-z])(?=[^\s]{0,40}\d)(?=[^\s]{0,40}[#!$%^&*_@~+?]|\w{1,20}-\w{1,20}-\w)[\w#!$%^&*@~+?.-]{6,40}/gi;
const BEARER = /\bbearer\s+((?=[\w.~+/-]{0,80}\d|[\w-]+\.[\w-]+\.)[\w.~+/-]{12,}=*)/gi;
const BACKUP_CODE = /\b(?:backup|recovery|security|one.time)\scodes?\b[^\d\n]{0,8}?\b(\d{3,5}[ -]?\d{3,5}(?:(?:,|\sand|\sor)?\s\d{3,5}[ -]?\d{3,5})*|(?=[a-z-]*\d)[a-z0-9]{3,6}(?:-[a-z0-9]{3,6}){1,5}|(?=[a-z]{0,12}\d)[a-z0-9]{6,16}\b)/gi;
const KEY_TOKEN = /\b(?:key|token|secret)\s(?:is\s)?((?=[\w-]{0,40}\d)(?=[\w-]{0,40}[A-Z_])(?=[\w-]{0,40}[a-z]|[A-Z]+-)[\w-]{16,})/g;
const CODE_LABEL = /\b(?:(?:unlock|access|door|gate|alarm|verification|auth|login) code|(?:locker|lock|safe) combination|one.time (?:password|pin|code)|otp|pin|passcode|pw|pass ?code|security code|cvv)\b(?:\s(?:no|number|code))?[\s:=]{1,3}(?:(?:is|to|as)\s)?((?=\S{0,40}\d)[^\s,;"']{3,40})/gi;
const LOOSE_STREET = /\b(?:(?:blk|block|apt)\s)?\d{1,4}[a-z]?\s(?:[a-z']+\s){1,3}?(?:road|rd|avenue|ave|street|st|drive|crescent|cres|heights|terrace|field|grove|lane|loop)\b(?:\s\d{1,3}\b(?!-))?(?:,?\s#?\d{2}-\d{2,5}\b)?/gi;
/** Anything between a house number and a unit number. */
const BEFORE_UNIT = /(?<![\w-])\d{1,4}[a-z]?\s(?:[a-z']+\s){1,4}(?:\d{1,3}\s)?(?=#\d{1,2}-\d)/gi;
const MALAY_STREET = /\b\d{1,4}[a-z]?\s(?:jalan|jln|lorong|lor|upper|telok|tanjong|bukit|sungei)\s[a-z0-9]+(?:\s(?!(?:and|or|next|then|got|is|at|to|can|for|by|on|in)\b)[a-z]+){0,2}/gi;
const UNIT_LABEL = /\bunit\s(?:no\.?\s)?(\d{1,2}-\d{2,5}[a-z]?)\b/gi;
const POSTAL_AFTER = /(?:#\d{1,2}-\d{2,5}[a-z]?|\bs'?pore|\bspore|\b(?:postal|post ?code|zip)(?:\scode)?)[\s,:]{1,3}(?:[a-z ]{0,16}\b(?:is|to)\s)?(\d{6})\b/gi;
const UNIT = /(?<!\b(?:case|test|issue|ticket|bug|build|pr|level|item)\s)#\s?(?:B\d|\d{1,2})-\d{1,5}[A-Z]?\b(?:,?\s(?:[a-z']+\s){1,2}(?:residences?|palms|court|ville|regency|haus|point|edge|vista|view|gardens|lodge|condo(?:minium)?|towers?|suites|mansions?|apartments?|villas?|lofts?)\b)?/gi;
const POSTAL = /\b(?:singapore\s?\(?|S\s?\(|S)(\d{6})\b\)?/gi;
const STREET = 'st|street|ave|avenue|rd|road|dr|drive|cres|crescent|lane|ln|close|cl|walk|link|way|place|pl|terrace|ter|central|ring|loop|view|rise|hill|green|grove|court|ct|park|gardens?|north|south|east|west|boulevard|blvd|field';
const BLOCK = new RegExp(`\\b(?:apt[ \\u00a0\\u202f])?(?:blk|block)\\s?\\d{1,4}[a-z]?(?:,?\\s(?:[a-z']+\\s){1,4}?(?:${STREET})\\b\\.?(?:\\s\\d{1,3}\\b)?)`, 'gi');
const BLK = /\bblk\s?\d{1,4}[a-z]?\b(?:,?\s(?:[a-z']+\s){1,3}?(?:lor|lorong|jalan|jln)\s\d{1,3}\b)?/gi;
const HOUSE = new RegExp(`\\b\\d{1,4}[A-Z]?\\s(?:[A-Z][a-z']+\\s){1,4}(?:${STREET.split('|').map(w => w.includes('?') ? 'Gardens?' : w[0].toUpperCase() + w.slice(1)).join('|')})\\b\\.?(?:\\s\\d{1,3}\\b)?`, 'g');
const LORONG = /\b(?:\d{1,4}[A-Z]?\s)(?:Jalan|Jln|Lorong|Lor|Bukit|Kampong)\s[A-Z][a-z]+(?:\s[A-Z][a-z]+)?(?:\s\d{1,3})?\b/g;
const LITERAL = /\[[A-Z]+_\d+(?:_[A-Z]+)?\]/g;
const LABELLED_NAME = /\b(?:customer|client|full|first|last|contact|payee|beneficiary|account|borrower|patient|employee|given|family|user|sender|recipient)[_ \u00a0\u202f-]?name["']?\s{0,2}(?:[:=]\s{0,2}|is[ \t\u00a0\u202f]{1,2})|["'](?:given|family|surname|forename|vorname|nachname|prénom|prenom|nom|nombre|apellidos?|cognome|sobrenome)["']\s{0,2}:\s{0,2}(?=["'])/giu;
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
const ZH_NAME = new RegExp(`(?:客户|客戶|先生|小姐|女士|姓名|借款人|担保人|联系人|叫)[:： \\u00a0\\u202f]?([${ZH_SUR}](?:(?!(?:先生|小姐|女士))[\\u4e00-\\u9fff]){1,2}?)(?=先生|小姐|女士|刚|剛|还|還|没|沒|的|在|说|說|要|是|有|已|今|昨|来|來|也|和|[^\\u4e00-\\u9fff]|$)`, 'g');
const ZH_NAME_AFTER = new RegExp(`([${ZH_SUR}](?:(?![的了着过在是有把被让请找问说位个些们很太都也就还没不这那某该此])[\\u4e00-\\u9fff]|[在过太都很](?![${ZH_SUR}])(?=[\\u4e00-\\u9fff](?:先生|小姐|女士))){0,2}?)(?=[ \\u00a0\\u202f]?(?:先生|小姐|女士))`, 'g');
/** A surname and one or two more characters, starting a clause or after a word such as 找 or 给. */
const ZH_LOOSE = new RegExp(`(?<![\\u4e00-\\u9fff])(?:请?(?:我是|我叫|这是|叫|问|找|给|跟|和|帮|约|替|联系|通知|告诉|提醒)|请)?([${ZH_SUR}](?:(?!先生|小姐|女士)[\\u4e00-\\u9fff]){1,2}?)(?=先生|小姐|女士|还|還|没|沒|的|在|说|說|要|是|有|已|今|昨|[刚剛](?=[刚剛才转轉到])|明天|来|來|也|和|跟|会|會|不|欠|付|借|打|住|请|請|会计|[^\\u4e00-\\u9fff]|$)`, 'g');
/** Inside a sentence, only directly after a word that takes a person. */
const ZH_INSIDE = new RegExp(`(?:同事|朋友|老板|客户|同学|邻居|跟|找|给|是|叫|问|通知|告诉|提醒|联系|认识|和|到|把|帮|由|让|与)([${ZH_SUR}](?:(?!先生|小姐|女士)[\\u4e00-\\u9fff]){2})(?=说|讲|介绍|刚|还|要|的|请|约|借|拿|来|去|吃|值|和|与|分|订|签|写|填|查|准备|发|翻|负责|安排|[^\\u4e00-\\u9fff]|$)`, 'g');
const ZH_NICKNAME = /(?<![\u4e00-\u9fff]|[^帮找叫问给跟和回约请我][\u4e00-\u9fff])[帮找叫问给跟和回约请]?((?:小|阿|老)(?![心时孩贩姐学说区费组看气吃偷便费板师是])[\u4e00-\u9fff][姐哥叔伯姨]?)(?=叫|说|说|问|没|已|要|还|给|来|不|的|订)/g;
const ZH_WORDS = set('高大 高矮 安静 严厉 方正 温柔 温暖 平静 平常 金色 白净 万能 程控 高兴 高级 高度 高达 高速 高温 高中 马上 马路 马来 马币 方便 方法 方式 方面 方案 方向 安全 黄色 黄金 黄瓜 白色 金融 金额 金钱 金属 钱包 钱币 万一 严重 严格 严肃 周末 周一 周二 周三 周四 周五 周六 周日 周围 周年 周期 张开 任何 任务 任意 程序 程度 田地 石头 石油 江山 顾客 顾问 平安 余额 余下 余款 向前 向来 向上 何时 何必 何况 何处 许多 许可 温度 武器 龙虾 史上 夏天 秋天 毛病 毛巾 雷雨 汤面 汤圆 谢谢 宋体 唐人 唐人街 林立 陆续 陆路 范围 贺卡 贺年 万元 万分 段落 戴上 孔子 章节 沈重 古代 付款 付钱 付清 付费 金沙 黄昏 石龙岗 马里 马桶 江边 唐装 高峰 高手 方块 白天 白米 白饭 谢绝 谢意 任职 曾经 曾说 梁柱 熊猫 童年 郝然 安排 关于 王子 王国 王牌 李子 杨桃 叶子 杜绝 苏打 程式 何不 许愿 韩国 邓小');
const LINKS = set('s/o d/o a/l a/p bin binte bte bt binti');
const PARTICLES = set('de da di du del la le van von der den ter al el');
const HARD_STOP = set('and or but who whom whose which that this these those is was are were been being has have had would could should shall must not never also still just only already here there now then today yesterday tomorrow because since until unless before after from with without about regarding into over under via called call emailed email texted spoke talked said told asked wrote sent paid owes owed wants needs requested submitted lives works please pls verify check confirm update contact remind note see nric fin uen id dob hp tel phone mobile address account acct ref reference loan policy invoice order claim card bank branch amount balance status date sgd usd customer client borrower patient employee company name first last full middle surname none nil null undefined unknown tbd missing blank empty required optional provided available pending active yes ok okay the');
const LOWER_STOP = set('he she they we you it him her them us his their our your its my for nor yet will can did does do if when while where to at in on by of as a no so be am per');
const ORDINARY_LABEL = set('report summary overview draft default template example sample document file folder project product service system table sheet page section item task event plan form field value total details description title notes general settings options config admin other misc monthly weekly daily annual quarterly final backup copy test demo version release approved rejected completed');
const NOT_NAME = set('clients customers borrowers guarantors directors applicants patients patient employee employees staff members member tenant tenants agent agents manager mister names name madam miss prof encik cik puan tuan uncle auntie aunty sort list draft write summarise summarize compare rank put add help make show give find update create generate explain translate reply schedule arrange transfer approve reject verify get let did does do who what where why how which spoke talk talked saw say said see note subject attn urgent fwd fw cc yes no ok okay today tomorrow yesterday all both only just because since after before until each every some any no not never always sent the a an and or my our your his her their this that client customer please pls ask tell told call email send dear hi hello hey from to for with regarding re about is was are will can has have had if when while monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december singapore invoice order loan account bank branch note thanks thank regards borrower director guarantor applicant also but then so may dbs uob ocbc posb sgd nric fin uen hp check pay payment meet met remind contact contacted payee mr mrs ms mdm dr new old good morning afternoon evening');
const MONTHISH = set('may june april will');
const PLACE_AFTER = new RegExp(`^\\s(?:${STREET}|hospital|school|college|university|mrt|station|square|mall|plaza|centre|center|building|tower|airport|temple|mosque|church|museum|market|river|island|bank|card|cards|risk|season|limited|ltd|pte)\\b`, 'i');
const PLACE_NAMES = 'Ang Mo Kio|Sim Lim|Toa Payoh|Choa Chu Kang|Lim Chu Kang|Tan Tock Seng|Khoo Teck Puat|Ng Teng Fong|Lee Kuan Yew|Lee Kong Chian|Yio Chu Kang|Hong Kong|Hong Leong|Ho Chi Minh|Boon Lay|Boon Keng|Tanjong Pagar|Lau Pa Sat|Chinatown|Tiong Bahru';
const PLACES = new RegExp(`\\b(?:${PLACE_NAMES.replace(/ /g, '[ \\u00a0\\u202f]')})\\b`, 'gi');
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

interface Tok { l: string; a: number; b: number }
function people(t: string, out: Span[]): void {
  const ascii = !/[^\x00-\x7f]/.test(t);
  PLACES.lastIndex = 0;
  let place = PLACES.exec(t);
  const inPlace = (a: number) => {
    while (place && PLACES.lastIndex <= a) place = PLACES.exec(t);
    return place && place.index <= a;
  };
  const add = (a: number, b: number, why: string) => {
    while (b > a && /[.'’-]/.test(t[b - 1])) b--;
    if (b > a) out.push({ start: a, end: b, kind: 'PERSON', why });
  };
  const named = /name/i.test(t);
  if (named || /["'](?:given|family|nom|prenom|prénom|apellido|cognome)/i.test(t)) {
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
    for (const [re, why] of [[ZH_NAME, 'Chinese name after a title'], [ZH_NAME_AFTER, 'Chinese name before a title'], [ZH_LOOSE, 'Chinese surname and name'], [ZH_INSIDE, 'Chinese surname and name'], [ZH_NICKNAME, 'Chinese nickname']] as const) {
      re.lastIndex = 0;
      for (let m; (m = re.exec(t)); ) { const e = m.index + m[0].length; if (!ZH_WORDS.has(m[1])) add(e - m[1].length, e - (m[1].length - m[1].trimEnd().length), why); }
    }
  }
  // The last letter of an ID is not the first initial of the name after it.
  const ids = out.filter(s => s.kind === 'NRIC' || s.kind === 'UEN').sort((x, y) => x.start - y.start);
  let id = 0;
  let run: Tok[] = [];
  const flush = () => {
    // Shifting a long sequence of discarded words takes quadratic time.
    let first = 0;
    while (first < run.length) {
      const l = run[first].l, next = run[first + 1];
      if (!NOT_NAME.has(l) && !(next && /^\w{3,}ing$/.test(l) && !SURNAMES.has(l))) break;
      if (MONTHISH.has(l) && next && SURNAMES.has(next.l) && !WORDY_SURNAMES.has(next.l)) break;
      first++;
    }
    while (run.length > first && (NOT_NAME.has(run[run.length - 1].l) || LINKS.has(run[run.length - 1].l))) run.pop();
    if (run.length === first || run.length - first > 7) { run.length = 0; return; }
    const r = first ? run.slice(first) : run;
    run = [];
    const a = r[0].a, b = r[r.length - 1].b;
    if (r.length >= 3 && r.some(x => LINKS.has(x.l))) return add(a, b, 'family link such as s/o or bin');
    if (r.some(x => inPlace(x.a)) || PLACE_AFTER.test(t.slice(b, b + 14))) return;
    if (r.length <= 4 && TITLE_BEFORE.test(t.slice(Math.max(0, a - 9), a))) return add(a, b, 'title such as Mr or Mdm');
    if (r.length > 5) return;
    if (r.some(x => STRONG_NAMES.has(x.l))) return add(a, b, 'known name');
    if (MONTHISH.has(r[0].l) && r.length >= 2 && SURNAMES.has(r[1].l)) return add(a, b, 'surname');
    if (r[0].l === 'ah' && r.length === 2) return add(a, b, 'Ah name');
    if (r.some(x => GIVEN_NAMES.has(x.l))) return add(a, b, 'known name');
    if (r.length >= 2 && r.length <= 3 && r.every(x => PINYIN.test(x.l) && x.l.length > 1 && !PINYIN_WORDS.has(x.l))) return add(a, b, 'pinyin name');
    if (r.length < 2) return;
    const si = r.findIndex(x => SURNAMES.has(x.l));
    if (si < 0) return;
    if (!WORDY_SURNAMES.has(r[si].l) || r.length >= 3) add(a, b, 'surname');
  };
  const token = ascii ? /[a-zA-Z][a-zA-Z'.-]*(?:\/[oOlLpP]\b)?/g : TOKEN;
  token.lastIndex = 0;
  for (let m; (m = token.exec(t)); ) {
    const s = m[0], a = m.index, b = a + s.length, c = s.charCodeAt(0);
    if (run.length && (run[run.length - 1].b !== a - 1 || !isSp(t[a - 1]))) flush();
    const cap = c < 128 ? c <= 90 : c > 0x2e80 || s[0] !== s[0].toLowerCase();
    if (!cap && !run.length && s.length <= 3 && s[1] !== '/') continue;
    const dot = t.charCodeAt(b - 1) === 46;
    const l = (dot ? s.slice(0, -1) : s).toLowerCase();
    const strongLower = !cap && s.length > 3 && STRONG_NAMES.has(l) && l !== 'nair';
    if (!cap && !run.length && !strongLower && s[1] !== '/') continue;
    const candidate = (cap && c < 0x2e80 && (!run.length || !NOT_NAME.has(l))) ||
      (LINKS.has(l) && (run.length || l.includes('/'))) || strongLower ||
      (run.length && LINKS.has(run[run.length - 1].l) && !NOT_NAME.has(l));
    if (!candidate) {
      if (run.length) flush();
      continue;
    }
    // One or two letters touching a digit belong to an ID such as S1234567D, not to the name beside it.
    const adj = (s.length <= 2 || (s.length === 3 && s[2] === '-')) && !dot && !SURNAMES.has(l) &&
      /\d/.test((t[a - 1] ?? '') + (t[b] ?? ''));
    while (id < ids.length && ids[id].end <= a) id++;
    if (adj || (id < ids.length && ids[id].start <= a)) { if (run.length) flush(); continue; }
    run.push({ l, a, b });
    if (dot && s.length > 3) flush();
  }
  flush();
}

// ---------- companies ----------
const CO = /\b(?:(pte\.?\s?ltd|private[ \u00a0\u202f]limited|sdn\.?[ \u00a0\u202f]bhd|llp|gmbh|pty\.?[ \u00a0\u202f]ltd|s\.r\.l|b\.v)|(limited|ltd|holdings|inc|llc|corporation|corp|technologies))\b\.?/gi;
/** "Bright Kelpie Systems": two or more capitalised words and a business word. */
const CO_NAME = /\b(?:[A-Z][\w&'-]{1,30}\s){2,4}(?:Fixtures|Repairs?|Grooming|Packing|Kitchen|Cafe|Bistro|Tailoring|Labs|Capital|Systems|Media|Technologies|Solutions|Consulting|Trading|Logistics|Ventures|Partners|Studios?|Enterprises?|Industries|Engineering|Group|Construction|Services|Foods|Marine|Shipping|Motors|Design|Designs|Robotics|Insurance|Brokers|Packaging|Interiors|Electronics|Manufacturing|Properties|Realty|Travel|Catering|Security|Printing|Renovation|Aquatics|Learning|Education|Academy|Clinic|Dental|Pharmacy|Optics|Textiles|Furniture|Bakery|Brewery|Analytics|Software|Cloud|Networks|Energy|Farms|Supplies|Supply|Works|Associates|Agency|Advisory|Investments|Finance|Fitness|Florist|Cleaning)\b/g;
/** "anitha d/o murugan", in any letter case. */
const FAMILY_LINK = /(?<![\p{L}\d@/])\p{L}{2,}(?: \p{L}{2,})? (?:[sd]\/o|a\/[lp]|binte|binti|bte) \p{L}{2,}/giu;
/** Lower-case company names have no shape of their own, so a word that takes a company must come first. */
const CO_CUE = /\b(?:client|vendor|supplier|contractor|employer|customer|addressed to|invoice to|change vendor to|(?:i|dad|mum|mom|wife|husband|sis|sister|bro|brother|uncle|aunty|friend|he|she|we|they) (?:run|runs|own|owns)|my biz|chase|(?:about us|review|slogan|logo|poster|flyer|website|caption|quote|quotation|bill|payment) (?:for|from|to)|interview with|acquired|joined|joining|bought|(?:resign(?:ed)?|offer|quote|invoice|letter|email) fr(?:o)?m|works? (?:at|for|in)|business name|company(?: name)?(?: is)?|meeting with|nda (?:with|between))\s((?:[a-z]+\s){1,3}(?:labs|capital|systems|media|solutions|consulting|trading|logistics|ventures|partners|studios?|enterprises?|industries|engineering|group|construction|services|foods|marine|design|works|tailoring|tours|repairs?|catering|printing|packing|grooming|tuition cent(?:re|er)|aircon services|packaging co|hardware|bakery|cafe|clinic|motors|interiors|digital|security|cleaning))\b/gi;
const BUSINESS = /aircon|hardware|trading|catering|printing|renovation|tuition|bicycle|logistics|tours|packaging|interiors/;
/** The same kind of name, followed by something a company does. */
const CO_DOES = /(?<![\w'])((?:[a-z]+\s){1,3}(?:aircon (?:services|engineering)|hardware trading|trading|catering|printing|renovation|tuition cent(?:re|er)|bicycle repairs?|logistics|tours|packaging|interiors))\s(?:says?|said|quoted|charged|charges|billed|sent|hiring|promised|emailed|called|replied|wants?)\b/g;
const CO_STOP = set('what does do did how why who which where copy copied cc bcc forward notify inform invite meet visit contact remind bill charge refund join the a an and or my our your his her their this that client customer please pls ask tell told call email send dear hi hello from to for with regarding about is was are will can has have had if when borrower loan guarantor by of at in on under invoice pay paid owes check company firm supplier vendor lend lent approve approved bank account not no unlimited');
/** Letters, digits and _ & ' ( ) . - */
const companyChar = (c: number) => (c > 96 && c < 123) || (c > 64 && c < 91) || (c > 47 && c < 58) || c === 95 || c === 0x2019 || (c > 37 && c < 47 && c !== 42 && c !== 43 && c !== 44);
function companies(t: string, out: Span[]): void {
  CO.lastIndex = 0;
  for (let m; (m = CO.exec(t)); ) {
    const strong = !!m[1];
    let a = m.index, n = 0;
    while (n < 6 && a > 0 && isSp(t[a - 1])) {
      let w = a - 1; while (w > 0 && a - w < 40 && companyChar(t.charCodeAt(w - 1))) w--;
      const s = t.slice(w, a - 1);
      if (!s || (s.endsWith('.') && s.length > 3)) break;
      const joins = s === 'and' && n > 0 && /[A-Z][\w']*[ \u00a0\u202f]$/.test(t.slice(Math.max(0, w - 30), w));
      if (CO_STOP.has(s.toLowerCase()) && !joins) break;
      if (!strong && !joins && !/^[A-Z&(]/.test(s) && (n > 1 || !/^(?:holdings|technologies)$/.test(m[0]) || s.length < 4)) break;
      a = w; n++;
    }
    if (n) out.push({ start: a, end: m.index + m[0].length, kind: 'COMPANY', why: 'company ending such as Pte Ltd' });
  }
}

const local = (c: number) => (c > 96 && c < 123) || (c > 64 && c < 91) || (c > 47 && c < 58) || c === 46 || c === 95 || c === 37 || c === 43 || c === 45;

/** Find every sensitive span in one string. Result is sorted and never overlaps. */
export const detect = (t: string): Span[] => detectWith(t, null);
/** The same, plus values the caller already knows. */
export function detectWith(t: string, known: ((t: string) => Span[]) | null): Span[] {
  return scan(t, known, 3);
}
/** Only what must never be restored: keys, passwords and cards. For text that is hidden whole, so nothing else in it matters. */
export const detectSecrets = (t: string): Span[] => scan(t, null, 3, true).filter(s => NEVER_RESTORE.has(s.kind));

function scan(t: string, known: ((t: string) => Span[]) | null, depth: number, secretsOnly = false): Span[] {
  const out: Span[] = [];
  if (depth) encoded(t, out, text => {
    let kind: Kind | undefined;
    for (const hit of scan(normalise(text), known, depth - 1)) {
      if (hit.kind === 'LITERAL') continue;
      if (!kind) kind = 'ENCODED';
      if (NEVER_RESTORE.has(hit.kind) && PRIORITY[hit.kind] < PRIORITY[kind]) kind = hit.kind;
    }
    return kind;
  });
  const push = (start: number, len: number, kind: Kind, why: string) => out.push({ start, end: start + len, kind, why });
  const hasDigit = /\d/.test(t);
  if (t.includes('[')) each(LITERAL, t, m => push(m.index, m[0].length, 'LITERAL', 'looks like a tag'));
  if (t.includes('_') || /\d:/.test(t) || t.includes('sk-') || t.includes('glpat-') || t.includes('xox') ||
      t.includes('hooks.') || t.includes('AKIA') || t.includes('ASIA') || t.includes('AIza') || t.includes('eyJ')) {
    each(KEY, t, m => push(m.index, m[0].length, 'KEY', 'API key format'));
  }
  if (t.includes('-----BEGIN')) each(PEM, t, m => push(m.index, m[0].length, 'KEY', 'private key block'));
  if (/pass|pwd|secret|token|key|session/i.test(t)) each(ASSIGN, t, m => {
    const v = m[1] ?? m[2] ?? m[3];
    const quoted = m[3] === undefined;
    const looksSecret = /^[A-Z2-7]{12,}\.?$/.test(v) || /\d/.test(v) && /[a-z]/i.test(v) || /[^\w\s.()[\]{}:]/.test(v);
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
    // "node@20.11.16" is a version.
    if (m && /[a-z][^.]*$/i.test(m[0])) push(a, i - a + m[0].length, 'EMAIL', 'email format');
  }
  if (hasDigit) {
    each(NRIC, t, m => { if (isNric(m[0].length === 9 ? m[0] : m[0].replace(/[ \u00a0\u202f-]/g, ''))) push(m.index, m[0].length, 'NRIC', 'valid NRIC or FIN'); });
    each(NRIC_LIKE, t, m => { if (cueBefore(t, m.index) !== 'other') push(m.index, m[0].length, 'NRIC', 'NRIC or FIN format'); });
    each(NRIC_LABEL, t, m => { const v = m[1]; push(m.index + m[0].length - v.length, v.length, 'NRIC', 'number after an IC label'); });
    each(UEN, t, m => { if (isUen(m[0])) push(m.index, m[0].length, 'UEN', 'valid UEN'); });
    let trimmed: string | undefined;
    each(DIGITS, t, m => {
      const raw = m[0], d = raw.replace(/\D/g, ''), at = m.index, after = t.slice(at + raw.length, at + raw.length + 30);
      if (raw[0] === '+') { if (d.length >= 8 && d.length <= 15) push(at, raw.length, 'PHONE', 'country code'); return; }
      if (d.length >= 13 && /^[3-6]/.test(d) && isLuhn(d)) return void push(at, raw.length, 'CARD', 'valid card number');
      const cue = cueBefore(t, at);
      if (cue === 'account' && d.length >= 7 && d.length <= 14) return void push(at, raw.length, 'ACCOUNT', 'number after a bank or account word');
      if (/^(?:65)?[3689]\d{7}$/.test(d)) {
        const grouped = /^(?:65[ \u00a0\u202f-]?)?\d{4}[ \u00a0\u202f-]\d{4}$/.test(raw);
        if (cue === 'phone' || (cue !== 'other' && !UNIT_AFTER.test(after) && (grouped || /^(?:65)?[89]/.test(d) || (trimmed ??= t.trim()) === raw)) || PHONE_AFTER.test(after)) push(at, raw.length, 'PHONE', 'Singapore phone format');
      }
    });
    each(MASKED, t, m => push(m.index, m[0].length, 'NRIC', 'NRIC or FIN format'));
    each(UEN_LABEL, t, m => push(m.index + m[0].length - m[1].length, m[1].length, 'UEN', 'number after a UEN label'));
    each(BRACKET_PHONE, t, m => push(m.index, m[0].length, 'PHONE', 'Singapore phone format'));
    for (const re of [PASSPORT, LAST_FOUR, LAST_FEW]) each(re, t, m => push(m.index + m[0].lastIndexOf(m[1]), m[1].length, 'NRIC', 'ID number beside its label'));
    each(ACCOUNT_END, t, m => push(m.index + m[0].length - 4, 4, 'ACCOUNT', 'last digits of an account'));
    each(LAST_FOUR_ANY, t, m => { if (/\b(?:nric|ic|fin)s?\b/i.test(t.slice(Math.max(0, m.index - 45), m.index))) push(m.index, 4, 'NRIC', 'ID number beside its label'); });
    each(DOTTED_PHONE, t, m => { if (cueBefore(t, m.index) === 'phone') push(m.index, m[0].length, 'PHONE', 'Singapore phone format'); });
    each(BLOCK_UNIT, t, m => push(m.index + m[0].length - m[1].length, m[1].length, 'ADDRESS', 'unit number or postal code'));
    each(ACCOUNT_SHAPE, t, m => cueBefore(t, m.index) === 'other' || push(m.index, m[0].length, 'ACCOUNT', 'bank account format'));
    each(CODE_LABEL, t, m => { const v = m[1]; push(m.index + m[0].length - v.length, v.length, 'SECRET', 'follows a PIN, OTP or password label'); });
    if (/bearer/i.test(t)) each(BEARER, t, m => push(m.index + m[0].length - m[1].length, m[1].length, 'SECRET', 'login token'));
    each(KEY_TOKEN, t, m => push(m.index + m[0].length - m[1].length, m[1].length, 'SECRET', 'follows a password or token label'));
    each(BACKUP_CODE, t, m => push(m.index + m[0].length - m[1].length, m[1].length, 'SECRET', 'backup code'));
    if (LOGIN_WORD.test(t)) each(MIXED, t, m => { if (LOGIN_WORD.test(t.slice(Math.max(0, m.index - 36), m.index)) || /[#!$%^&*]/.test(m[0]) && LOGIN_WORD.test(t.slice(m.index + m[0].length, m.index + m[0].length + 20))) push(m.index, m[0].length, 'SECRET', 'looks like a password, beside a word about logging in'); });
    each(REF, t, m => { const v = m[1]; push(m.index + m[0].length - v.length, v.length, 'REF', 'loan, policy or customer number'); });
    if (t.includes('#')) {
      each(UNIT, t, m => push(m.index, m[0].length, 'ADDRESS', 'unit number'));
      each(BEFORE_UNIT, t, m => push(m.index, m[0].trimEnd().length, 'ADDRESS', 'street address'));
    }
    for (const re of [UNIT_LABEL, POSTAL_AFTER]) each(re, t, m => push(m.index + m[0].length - m[1].length, m[1].length, 'ADDRESS', 'unit number or postal code'));
    for (const re of [LOOSE_STREET, MALAY_STREET]) each(re, t, m => push(m.index, m[0].length, 'ADDRESS', 'street address'));
    each(POSTAL, t, m => push(m.index, m[0].length, 'ADDRESS', 'postal code'));
    const street = (m: RegExpExecArray) => /^block[^A-Z]*$/.test(m[0]) || push(m.index, m[0].trimEnd().length, 'ADDRESS', 'street address');
    if (/bl[ko]/i.test(t)) { each(BLOCK, t, street); each(BLK, t, street); }
    if (/\d[A-Z]?\s[A-Z]/.test(t)) {
      each(HOUSE, t, street);
      if (/J[al]|Lor|Buk|Kam/.test(t)) each(LORONG, t, street);
    }
  }
  if (secretsOnly) return resolve(out);
  companies(t, out);
  each(CO_NAME, t, m => m[0].endsWith('Visual Studio') || push(m.index, m[0].length, 'COMPANY', 'company ending such as Trading'));
  each(CO_CUE, t, m => push(m.index + m[0].length - m[1].length, m[1].length, 'COMPANY', 'follows a word such as client or vendor'));
  if (BUSINESS.test(t)) each(CO_DOES, t, m => { const words = m[1].split(' '); let skip = 0; while (words.length > 2 && CO_STOP.has(words[0])) skip += words.shift()!.length + 1; push(m.index + skip, m[1].length - skip, 'COMPANY', 'business name that did something'); });
  if (/\/[olp]|bint[ei]|bte/i.test(t)) each(FAMILY_LINK, t, m => { const words = m[0].split(' '); push(m.index + (words.length > 3 && isOrdinary(words[0]) ? words[0].length + 1 : 0), m[0].length - (words.length > 3 && isOrdinary(words[0]) ? words[0].length + 1 : 0), 'PERSON', 'family link such as s/o or bin'); });
  people(t, out);
  const places = phrasesIn(t);
  informalNames(t, out, places);
  worldwide(t, out);
  strangers(t, out, places);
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
