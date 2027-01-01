import { finder, fold, normalise, type Hit } from './match.js';
export { normalise } from './match.js';
import { detectSecrets, detectWith, resolve, usableAlias, NEVER_RESTORE, PRIORITY, type Kind, type Span } from './detect.js';

export interface VaultOptions {
  /** Values you already know are sensitive, e.g. your customer list. */
  terms?: Partial<Record<Exclude<Kind, 'LITERAL'>, string[]>>;
  /** Values that must never be swapped. Matches the whole value, in any letter case. */
  ignore?: string[];
}
/** A value your own finder spotted, by its position in the text. */
export interface Found { start: number; end: number; kind?: string }
export type Finder = (text: string) => Found[] | Promise<Found[]>;

/** The parts of a match that lie outside the ranges to keep. */
function around(f: Found, kept: number[][]): Found[] {
  const out: Found[] = [];
  let start = f.start;
  for (const [a, b] of kept) if (b > start && a < f.end) { if (a > start) out.push({ ...f, start, end: a }); start = b; }
  if (start < f.end) out.push({ ...f, start });
  return out;
}

/** Run a finder over every text. Any failure stops the call, since the text would go out unchecked. */
export async function findAll(find: Finder, texts: string[], keep?: RegExp): Promise<Span[][]> {
  const failed = () => new GuardError('your find function failed, so the call was stopped', 'FIND_FAILED');
  return Promise.all(texts.map(async raw => {
    const t = normalise(raw);
    let found: Found[];
    // Copying fills any holes, so they fail the check below.
    try { const f = await find(t); found = Array.isArray(f) ? [...f] : f; } catch { throw failed(); }
    if (!Array.isArray(found) || !found.every(f => Number.isInteger(f?.start) && Number.isInteger(f.end) && f.start >= 0 && f.start < f.end && f.end <= t.length)) throw failed();
    const kept = keep ? [...t.matchAll(keep)].map(m => [m.index, m.index + m[0].length]) : [];
    return found.flatMap(f => around(f, kept)).map(f => ({ start: f.start, end: f.end, kind: f.kind && f.kind !== 'LITERAL' && Object.hasOwn(PRIORITY, f.kind) ? f.kind as Kind : 'VALUE', why: 'your find function' }));
  }));
}
export class GuardError extends Error {
  constructor(message: string, readonly code: string) { super(message); this.name = 'GuardError'; }
}

export interface Finding extends Span { value: string }
/** Show what would be swapped in a text, and which rule matched. */
export function explain(text: string, opts: VaultOptions = {}): Finding[] {
  const v = new Vault(opts); v.swapAll([text]); return v.findings();
}

const TAG = /\[[A-Z]+_\d+(?:_[A-Z]+)?\]/g;
const ownTags = (t: string): Hit[] => [...t.matchAll(TAG)].map(m => ({ at: m.index, text: m[0] }));

/** Number repeated keys, so swapping or restoring keys never drops an entry. */
export function uniqueKeys(keys: string[]): string[] {
  const taken = new Set(keys), used = new Set<string>(), next = new Map<string, number>();
  return keys.map(k => {
    let key = k;
    if (used.has(key)) {
      let n = next.get(k) ?? 2;
      while (used.has(`${k}_${n}`) || taken.has(`${k}_${n}`)) n++;
      next.set(k, n + 1);
      key = `${k}_${n}`;
    }
    used.add(key);
    return key;
  });
}

/** Holds the real values for one call. Lives in memory only. */
export class Vault {
  private back = new Map<string, { value: string; kind: Kind }>();
  private terms: ((t: string) => Span[]) | null = null;
  private skip: Set<string>;
  private texts: string[] = [];
  private spans: Span[][] = [];

  constructor(opts: VaultOptions = {}) {
    this.skip = new Set((opts.ignore ?? []).map(s => normalise(s).trim().toLowerCase()));
    const kinds = new Map<string, Kind>();
    for (const [k, list] of Object.entries(opts.terms ?? {})) for (const raw of list ?? []) {
      const v = normalise(raw).trim();
      if (v.length < 2) throw new GuardError('terms must be at least 2 characters long', 'BAD_TERM');
      kinds.set(fold(v), k as Kind);
    }
    if (kinds.size) {
      const find = finder(kinds.keys(), { ignoreCase: true, word: /[\p{L}\p{N}]/u });
      this.terms = t => find(t).map(h => ({ start: h.at, end: h.at + h.text.length, kind: kinds.get(fold(h.text)) ?? 'PERSON', why: 'your terms list' }));
    }
  }

  /** How many different values of each kind were hidden. Holds no real data. */
  counts(): Record<string, number> {
    const c: Record<string, number> = {};
    for (const { kind } of this.back.values()) if (kind !== 'LITERAL') c[kind] = (c[kind] ?? 0) + 1;
    return c;
  }
  /** Every hidden value with its kind, in the order found. Contains real values. */
  values(): { kind: Kind; value: string }[] { return [...this.back.values()].filter(x => x.kind !== 'LITERAL'); }
  get size() { return this.back.size; }
  clear() { this.back.clear(); this.texts = []; this.spans = []; }
  /** How often each rule matched. Holds no real data. */
  reasons(): Record<string, number> {
    const c: Record<string, number> = {};
    for (const list of this.spans) for (const { kind, why } of list) if (kind !== 'LITERAL') c[why] = (c[why] ?? 0) + 1;
    return c;
  }
  /** What was found and why. Contains real values, so keep it on your machine. */
  findings(): Finding[] {
    return this.spans.flatMap((list, i) => list.filter(s => s.kind !== 'LITERAL').map(s => ({ ...s, value: this.texts[i].slice(s.start, s.end) })));
  }

  /** Swap a group of strings together, so the same value gets the same tag everywhere. Call once per vault. */
  swapAll(input: string[], whole: (Kind | undefined)[] = [], extra: Span[][] = []): string[] {
    if (this.back.size) throw new GuardError('a vault can only be used once', 'VAULT_USED');
    const texts = input.map(normalise);
    // Anything once seen as a secret stays one, whatever field or wider match it also sits in.
    const secrets = new Map<string, Kind>();
    const spans: Span[][] = texts.map((t, i) => {
      if (whole[i] && t.trim() && !extra[i]?.length) {
        const kept = detectSecrets(t);
        for (const s of kept) secrets.set(t.slice(s.start, s.end), s.kind);
        return [{ start: 0, end: t.length, kind: kept[0]?.kind ?? whole[i]!, why: 'field name' }];
      }
      const own = detectWith(t, this.terms), all = extra[i]?.length ? [...own, ...extra[i]] : own, kept = all.filter(s => NEVER_RESTORE.has(s.kind));
      for (const s of kept) secrets.set(t.slice(s.start, s.end), s.kind);
      if (whole[i] && t.trim()) return [{ start: 0, end: t.length, kind: kept[0]?.kind ?? whole[i]!, why: 'field name' }];
      return all === own ? own : resolve(all);
    });
    const keep = (v: string) => !this.skip.has(v.toLowerCase());
    if (this.skip.size) spans.forEach((list, i) => { spans[i] = list.filter(s => s.kind === 'LITERAL' || keep(texts[i].slice(s.start, s.end))); });

    const found = new Map<string, Kind>();
    texts.forEach((t, i) => spans[i].forEach(s => {
      const v = t.slice(s.start, s.end), prev = found.get(v), kind = secrets.get(v) ?? s.kind;
      if (!prev || (kind !== 'LITERAL' && (prev === 'LITERAL' || PRIORITY[kind] < PRIORITY[prev]))) found.set(v, kind);
    }));

    // Short forms: after "John Tan", a lone "John" is the same person.
    const alias = new Map<string, string>();
    const people = new Set(texts.flatMap((t, i) => spans[i].filter(s => s.kind === 'PERSON').map(s => t.slice(s.start, s.end))));
    for (const p of people) {
      const parts = p.split(/\s+/);
      if (parts.length > 1) for (const w of parts) if (usableAlias(w) && keep(w) && !alias.has(w)) alias.set(w, p);
    }
    if (alias.size) {
      const find = finder(alias.keys(), { word: /[\p{L}\p{N}]/u });
      texts.forEach((t, i) => {
        if (whole[i]) return;
        let j = 0; const add: Span[] = [];
        for (const { at, text } of find(t)) {
          while (j < spans[i].length && spans[i][j].end <= at) j++;
          if (j < spans[i].length && spans[i][j].start < at + text.length) continue;
          add.push({ start: at, end: at + text.length, kind: 'PERSON', why: 'short form of a name in the same request' });
          if (!found.has(text)) found.set(text, 'PERSON');
        }
        if (add.length) spans[i] = [...spans[i], ...add].sort((a, b) => a.start - b.start);
      });
    }

    this.texts = texts; this.spans = spans;

    // People are numbered alphabetically, so the model can sort them without seeing them.
    const tag = new Map<string, string>();
    const pad = (n: number, total: number) => String(n).padStart(Math.max(2, String(total).length), '0');
    const byKind = new Map<Kind, string[]>();
    for (const [v, k] of found) { if (k === 'PERSON' && alias.has(v) && found.get(alias.get(v)!) === 'PERSON') continue; (byKind.get(k) ?? byKind.set(k, []).get(k)!).push(v); }
    for (const [k, vals] of byKind) {
      if (k === 'PERSON') vals.sort((a, b) => { const x = a.toLowerCase(), y = b.toLowerCase(); return x < y ? -1 : x > y ? 1 : a < b ? -1 : 1; });
      vals.forEach((v, i) => tag.set(v, `[${k}_${pad(i + 1, vals.length)}]`));
    }
    const nth = new Map<string, number>();
    for (const [v, k] of found) if (!tag.has(v)) {
      const base = tag.get(alias.get(v)!)!.slice(0, -1); const n = nth.get(base) ?? 0; nth.set(base, n + 1);
      let s = ''; for (let x = n; x >= 0; x = Math.floor(x / 26) - 1) s = String.fromCharCode(65 + (x % 26)) + s;
      tag.set(v, `${base}_${s}]`);
    }
    for (const [v, g] of tag) this.back.set(g, { value: v, kind: found.get(v)! });

    return texts.map((t, i) => {
      if (!spans[i].length) return t;
      let o = '', last = 0;
      for (const s of spans[i]) { o += t.slice(last, s.start) + tag.get(t.slice(s.start, s.end))!; last = s.end; }
      return o + t.slice(last);
    });
  }

  /**
   * Put real values back, except secrets and except anywhere a value could be sent off by a link,
   * image or HTML tag. Those keep their tag.
   */
  restore(text: string, json = false): string {
    if (!this.back.size) return text;
    return restoreSafely(text, ownTags, g => { const hit = this.back.get(g); return hit && !NEVER_RESTORE.has(hit.kind) ? hit.value : undefined; }, json);
  }

  /** Restore every string inside a parsed value, such as tool arguments. */
  restoreDeep<T>(v: T): T {
    if (typeof v === 'string') return this.restore(v) as T;
    if (Array.isArray(v)) return v.map(x => this.restoreDeep(x)) as T;
    if (v && typeof v === 'object') {
      const entries = Object.entries(v), keys = uniqueKeys(entries.map(([k]) => this.restore(k))), out = {};
      entries.forEach(([, x], i) => Object.defineProperty(out, keys[i], { value: this.restoreDeep(x), enumerable: true, writable: true, configurable: true }));
      return out as T;
    }
    return v;
  }
}

export const isJson = (s: string) => { if (!/^\s*[{[]/.test(s)) return false; try { JSON.parse(s); return true; } catch { return false; } };

/** Replace tags in one pass, leaving any tag that sits where its value could be sent off. */
function restoreSafely(text: string, find: (t: string) => Hit[], valueOf: (tag: string) => string | undefined, json: boolean, whole = false): string {
  const src = json ? decodeJson(text, whole) : { text, map: null };
  const hits = find(src.text).map(h => ({ at: h.at, tag: h.text, value: valueOf(h.text) }));
  if (!hits.some(h => h.value !== undefined)) return text;
  // A tag such as <EMAIL_1> is not HTML, so its own brackets must not open or close a danger zone.
  let plain = src.text;
  if (hits.some(h => /[<>]/.test(h.tag))) {
    let o = '', last = 0;
    for (const { at, tag } of hits) { o += plain.slice(last, at) + tag.replace(/[<>]/g, '_'); last = at + tag.length; }
    plain = o + plain.slice(last);
  }
  const danger = dangerZones(plain), raw = (i: number) => src.map ? src.map[i] : i;
  let out = '', last = 0;
  for (const { at, tag, value } of hits) {
    if (value === undefined || inZones(danger, at) || !tokenIsPlain(plain, at, tag.length)) continue;
    out += text.slice(last, raw(at)) + (json ? JSON.stringify(value).slice(1, -1) : value);
    last = raw(at + tag.length);
  }
  return out + text.slice(last);
}

/**
 * Put real values back in a reply made with any redaction tool. `values` maps each tag or stand-in to its real value.
 * Tags inside links, images, HTML and CSS stay as they are.
 */
export function safeRestore(reply: string, values: Record<string, string> | Map<string, string>, opts: { never?: string[] } = {}): string {
  const map = values instanceof Map ? values : new Map(Object.entries(values));
  for (const [tag, value] of map) if (typeof tag !== 'string' || !tag.trim() || typeof value !== 'string') throw new GuardError('every tag and value must be text, and a tag cannot be empty', 'BAD_TAG');
  if (!map.size) return reply;
  const never = new Set(opts.never);
  return restoreSafely(reply, finder(map.keys(), { word: /[\p{L}\p{N}_]/u }), t => never.has(t) ? undefined : map.get(t), isJson(reply), true);
}

const JSON_ESC: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
const HEX4 = /^[0-9a-fA-F]{4}$/;
// Unescaped structural quotes become newlines so link tokens cannot cross JSON string boundaries.
// With `whole`, the text is a complete document, so everything outside its strings is blanked too.
function decodeJson(raw: string, whole = false): { text: string; map: number[] } {
  let text = '';
  const map: number[] = [];
  let inside = !whole;
  for (let i = 0; i < raw.length; ) {
    const ch = raw[i];
    if (ch === '\\' && i + 1 < raw.length) {
      const nxt = raw[i + 1];
      if (Object.hasOwn(JSON_ESC, nxt)) { map.push(i); text += JSON_ESC[nxt]; i += 2; continue; }
      if (nxt === 'u' && i + 5 < raw.length && HEX4.test(raw.slice(i + 2, i + 6))) {
        map.push(i); text += String.fromCharCode(parseInt(raw.slice(i + 2, i + 6), 16)); i += 6; continue;
      }
    }
    map.push(i);
    text += ch === '"' || !inside ? '\n' : ch;
    if (whole && ch === '"') inside = !inside;
    i++;
  }
  map.push(raw.length);
  return { text, map };
}

const MAX_TAG = 4096;
function htmlTagEnd(t: string, start: number): number {
  const cap = Math.min(t.length, start + MAX_TAG);
  let state = 0, q = 0;
  for (let i = start + 2; i < cap; i++) {
    const c = t.charCodeAt(i);
    if (state === 6) { if (c === q) state = 1; continue; }
    if (c === 62) return i + 1;
    const ws = c === 32 || c === 9 || c === 10 || c === 12 || c === 13;
    if (state === 0) { if (ws || c === 47) state = 1; }
    else if (state === 1) { if (!ws && c !== 47) state = 2; }
    else if (state === 2) { if (c === 61) state = 4; else if (ws) state = 3; else if (c === 47) state = 1; }
    else if (state === 3) { if (c === 61) state = 4; else if (c === 47) state = 1; else if (!ws) state = 2; }
    else if (state === 4) { if (ws) continue; if (c === 34 || c === 39) { state = 6; q = c; } else state = 5; }
    else if (ws) state = 1;
  }
  return t.length;
}

/** Markdown link targets, HTML tags, script/style bodies and CSS url(). Unclosed ones run to the end. */
const ZONE_RES = [
  /\]\([^)]*(?:\)|$)/g,
  /(?:\]\(|\]:)\s*(?:<(?:\\[\s\S]|[^\\>])*(?:>|\\?$)|$)/g,
  /<(script|style|iframe|svg|object)\b[\s\S]*?(?:<\/\1\s*>|$)/gi,
  /url\([^)]*(?:\)|$)/gi,
];
function dangerZones(t: string): [number, number][] {
  const z: [number, number][] = [];
  for (const re of ZONE_RES) {
    re.lastIndex = 0;
    for (let m; (m = re.exec(t)); ) z.push([m.index, m.index + m[0].length]);
  }
  for (let i = t.indexOf('<'); i >= 0 && i + 1 < t.length; i = t.indexOf('<', i + 1)) {
    const c = t.charCodeAt(i + 1);
    if (!((c >= 97 && c <= 122) || (c >= 65 && c <= 90) || c === 33 || c === 47)) continue;
    const end = htmlTagEnd(t, i);
    z.push([i, end]);
    if (end === t.length) break;
  }
  if (z.length < 2) return z;
  z.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out: [number, number][] = [z[0]];
  for (let i = 1; i < z.length; i++) {
    const p = out[out.length - 1], c = z[i];
    if (c[0] < p[1]) { if (c[1] > p[1]) p[1] = c[1]; }
    else out.push(c);
  }
  return out;
}
function inZones(zones: [number, number][], at: number): boolean {
  let lo = 0, hi = zones.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const [a, b] = zones[mid];
    if (at < a) hi = mid - 1;
    else if (at >= b) lo = mid + 1;
    else return true;
  }
  return false;
}
const LINKISH = /\/\/|\\|&|%|www\.|[?#]\S*=|\.[a-z]{2,}[\/?#:]|\b(?:https?|ftp|mailto|tel|sms|data|javascript|file|wss?):/i;
/** Is the run of non-space characters around a tag free of anything link-like? */
function tokenIsPlain(t: string, at: number, len: number): boolean {
  // Not U+00A0: Markdown keeps it inside a link target.
  const stop = (c: number) => c <= 32;
  let a = at, b = at + len;
  while (a > 0 && !stop(t.charCodeAt(a - 1))) a--;
  while (b < t.length && !stop(t.charCodeAt(b))) b++;
  return !LINKISH.test(t.slice(a, at) + '_' + t.slice(at + len, b));
}

/** How much of the text added straight after this one could still belong to a link, image or HTML tag. */
type Open = 'all' | 'first word' | 'none';
function openAfter(t: string): Open {
  if (!t) return 'none';
  if (dangerZones(t + '_').some(([, end]) => end > t.length)) return 'all';
  return tokenIsPlain(t + '_', t.length, 1) ? 'none' : 'first word';
}
/** Where the part of `s` that cannot continue an earlier link begins. */
function safeFrom(s: string, open: Open): number {
  if (open === 'none') return 0;
  const space = open === 'all' ? -1 : s.search(/[\x00-\x20]/);
  return space < 0 ? s.length : space;
}

/** The parts of one reply. Apps join them, so a link opened in one part must still count in the next. */
export class ReplyParts {
  private seen = '';
  constructor(private vault: Vault) {}
  /** Call at the start of each part. */
  get open() { return openAfter(this.seen); }
  add(raw: string) { this.seen += raw; }
  restore(raw: string): string {
    const from = safeFrom(raw, this.open), rest = raw.slice(from);
    this.add(raw);
    return raw.slice(0, from) + this.vault.restore(rest, isJson(rest));
  }
}

/** Text looks like a JSON document rather than prose or one of our own tags. */
export const startsLikeJson = (s: string) => /^\s*(?:\{|\[(?![A-Z]+_\d))/.test(s);

const TAG_PREFIX = /^\[(?:[A-Z]+_?)?$/;
const PARTIAL_ESC = /\\(?:u[0-9a-fA-F]{0,3})?$/;
const escaped = (s: string, at: number) => {
  let n = 0;
  while (at > n && s.charCodeAt(at - 1 - n) === 92) n++;
  return (n & 1) === 1;
};

/** Restores a streamed reply. Holds text back only until it can tell whether a tag is safe to restore. */
export class StreamRestorer {
  private buf = '';
  private json: boolean | null = null;
  private open?: Open;
  constructor(private vault: Vault, private parts = new ReplyParts(vault)) {}
  push(s: string): string {
    this.open ??= this.parts.open;
    this.parts.add(s);
    const from = safeFrom(s, this.open);
    if (from === s.length && s) return s;
    this.open = 'none';
    return s.slice(0, from) + this.take(s.slice(from));
  }
  private take(s: string): string {
    this.buf += s;
    if (!this.vault.size) return this.flush();
    if (this.json === null) {
      const h = this.buf.trimStart();
      if (!h.length || (h[0] === '[' && h.length < 16 && TAG_PREFIX.test(h))) return '';
      this.json = startsLikeJson(h);
    }
    const cut = this.safeCut();
    if (!cut) return '';
    const head = this.buf.slice(0, cut); this.buf = this.buf.slice(cut);
    return this.vault.restore(head, this.json);
  }
  flush(): string {
    const s = this.buf; this.buf = '';
    if (this.json === null) this.json = startsLikeJson(s);
    return this.vault.restore(s, this.json);
  }
  private safeCut(): number {
    const t = this.buf;
    let scanEnd = t.length;
    if (this.json) {
      const m = PARTIAL_ESC.exec(t);
      if (m && !escaped(t, m.index)) scanEnd = m.index;
    }
    let zones: [number, number][];
    if (this.json) {
      const d = decodeJson(scanEnd === t.length ? t : t.slice(0, scanEnd));
      zones = dangerZones(d.text).map(([a, b]) => [d.map[a], d.map[b]]);
    } else {
      zones = dangerZones(t);
    }
    let limit = scanEnd;
    for (const [a, b] of zones) if (b === scanEnd) { limit = a; break; }
    let z = zones.length - 1;
    for (let i = limit; i > 0; i--) {
      while (z >= 0 && zones[z][0] >= i) z--;
      if (z >= 0 && i < zones[z][1]) { i = zones[z][0] + 1; continue; }
      const c = t.charCodeAt(i - 1);
      if (c <= 32 && !(this.json && escaped(t, i - 1))) return i;
      if (this.json && c === 44 && i >= 2 && t.charCodeAt(i - 2) === 34 && !escaped(t, i - 2)) return i;
    }
    return 0;
  }
}
