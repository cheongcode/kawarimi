import { detect, usableAlias, NEVER_RESTORE, type Kind, type Span } from './detect.js';

export interface VaultOptions {
  /** Values you already know are sensitive, e.g. your customer list. */
  terms?: Partial<Record<Exclude<Kind, 'LITERAL'>, string[]>>;
  /** Values that must never be swapped. Matches the whole value, in any letter case. */
  ignore?: string[];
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
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Remove characters used to hide text or split up an ID, and flatten full-width letters. */
const HIDDEN = /[\u00ad\u200b\u2060\ufeff\u202a-\u202e\u2066-\u2069]|[\u{e0000}-\u{e007f}]|(?<=[A-Za-z0-9])[\u200c\u200d](?=[A-Za-z0-9])/gu;
const WIDE = /[\uff10-\uff19\uff21-\uff3a\uff41-\uff5a\uff20]/g;
export const normalise = (s: string) => {
  // Fast path: these characters are all outside Latin-1.
  if (!/[\u00ad\u0100-\uffff]/.test(s)) return s;
  return s.replace(HIDDEN, '').replace(WIDE, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
};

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
  private terms: RegExp | null = null;
  private termKind = new Map<string, Kind>();
  private skip: Set<string>;
  private texts: string[] = [];
  private spans: Span[][] = [];

  constructor(opts: VaultOptions = {}) {
    this.skip = new Set((opts.ignore ?? []).map(s => normalise(s).trim().toLowerCase()));
    const all: string[] = [];
    for (const [k, list] of Object.entries(opts.terms ?? {})) for (const raw of list ?? []) {
      const v = normalise(raw).trim();
      if (v.length < 2) throw new GuardError('terms must be at least 2 characters long', 'BAD_TERM');
      all.push(v); this.termKind.set(v.toLowerCase(), k as Kind);
    }
    if (all.length) this.terms = new RegExp(`(?<![\\p{L}\\p{N}])(?:${all.sort((a, b) => b.length - a.length).map(esc).join('|')})(?![\\p{L}\\p{N}])`, 'giu');
  }

  /** How many different values of each kind were hidden. Holds no real data. */
  counts(): Record<string, number> {
    const c: Record<string, number> = {};
    for (const { kind } of this.back.values()) if (kind !== 'LITERAL') c[kind] = (c[kind] ?? 0) + 1;
    return c;
  }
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
  swapAll(input: string[], whole: (Kind | undefined)[] = []): string[] {
    if (this.back.size) throw new GuardError('a vault can only be used once', 'VAULT_USED');
    const texts = input.map(normalise);
    const kindOf = (s: string) => this.termKind.get(s.toLowerCase()) ?? 'PERSON';
    const spans: Span[][] = texts.map((t, i) => whole[i] && t.trim() ? [{ start: 0, end: t.length, kind: whole[i]!, why: 'field name' }] : detect(t, this.terms, kindOf));
    const keep = (v: string) => !this.skip.has(v.toLowerCase());
    if (this.skip.size) spans.forEach((list, i) => { spans[i] = list.filter(s => s.kind === 'LITERAL' || keep(texts[i].slice(s.start, s.end))); });

    const found = new Map<string, Kind>();
    texts.forEach((t, i) => spans[i].forEach(s => { const v = t.slice(s.start, s.end); if (!found.has(v)) found.set(v, s.kind); }));

    // Short forms: after "John Tan", a lone "John" is the same person.
    const alias = new Map<string, string>();
    const people = [...found].filter(([, k]) => k === 'PERSON').map(([v]) => v);
    for (const p of people) {
      const parts = p.split(/\s+/);
      if (parts.length > 1) for (const w of parts) if (usableAlias(w) && keep(w) && !alias.has(w)) alias.set(w, p);
    }
    if (alias.size) {
      const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${[...alias.keys()].map(esc).join('|')})(?![\\p{L}\\p{N}])`, 'gu');
      texts.forEach((t, i) => {
        if (whole[i]) return;
        let j = 0; const add: Span[] = [];
        re.lastIndex = 0;
        for (let m; (m = re.exec(t)); ) {
          while (j < spans[i].length && spans[i][j].end <= m.index) j++;
          if (j < spans[i].length && spans[i][j].start < m.index + m[0].length) continue;
          add.push({ start: m.index, end: m.index + m[0].length, kind: 'PERSON', why: 'short form of a name in the same request' });
          if (!found.has(m[0])) found.set(m[0], 'PERSON');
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
    if (!this.back.size || !text.includes('[')) return text;
    let danger: [number, number][] | null = null;
    return text.replace(TAG, (g, at: number) => {
      const hit = this.back.get(g);
      if (!hit || NEVER_RESTORE.has(hit.kind)) return g;
      danger ??= dangerZones(text);
      if (danger.some(([a, b]) => at >= a && at < b) || !tokenIsPlain(text, at, g.length, json)) return g;
      return json ? JSON.stringify(hit.value).slice(1, -1) : hit.value;
    });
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

/** Markdown link targets, HTML tags, script/style bodies and CSS url(). Unclosed ones run to the end. */
const ZONES = /\]\([^)]*(?:\)|$)|<(script|style|iframe|svg|object)\b[\s\S]*?(?:<\/\1\s*>|$)|<[a-z!\/][^>]*(?:>|$)|url\([^)]*(?:\)|$)/gi;
function dangerZones(t: string): [number, number][] {
  const z: [number, number][] = [];
  ZONES.lastIndex = 0;
  for (let m; (m = ZONES.exec(t)); ) z.push([m.index, m.index + m[0].length]);
  return z;
}
const LINKISH = /\/\/|\\|&|%|www\.|[?#]\S*=|\.[a-z]{2,}[\/?#:]|\b(?:https?|ftp|mailto|tel|sms|data|javascript|file|wss?):/i;
/** Is the run of non-space characters around a tag free of anything link-like? */
function tokenIsPlain(t: string, at: number, len: number, json: boolean): boolean {
  const stop = (c: number) => c <= 32 || c === 160 || (json && c === 34);
  let a = at, b = at + len;
  while (a > 0 && !stop(t.charCodeAt(a - 1))) a--;
  while (b < t.length && !stop(t.charCodeAt(b))) b++;
  return !LINKISH.test(t.slice(a, b));
}

/** Text looks like a JSON document rather than prose or one of our own tags. */
export const startsLikeJson = (s: string) => /^\s*(?:\{|\[(?![A-Z]+_\d))/.test(s);

/** Restores a streamed reply. Holds text back only until it can tell whether a tag is safe to restore. */
export class StreamRestorer {
  private buf = '';
  private json: boolean | null = null;
  constructor(private vault: Vault) {}
  push(s: string): string {
    this.buf += s;
    if (!this.vault.size) return this.flush();
    if (this.json === null) {
      const h = this.buf.trimStart();
      if (h.length < 3) return '';
      this.json = startsLikeJson(h);
    }
    const cut = this.safeCut();
    if (!cut) return '';
    const head = this.buf.slice(0, cut); this.buf = this.buf.slice(cut);
    return this.vault.restore(head, this.json);
  }
  flush(): string { const s = this.buf; this.buf = ''; return this.vault.restore(s, this.json ?? false); }
  private safeCut(): number {
    const t = this.buf; let limit = t.length;
    ZONES.lastIndex = 0;
    for (let m; (m = ZONES.exec(t)); ) if (m.index + m[0].length === t.length) { limit = m.index; break; }
    for (let i = limit; i > 0; i--) {
      const c = t.charCodeAt(i - 1);
      if (c <= 32) return i;
      if (this.json && c === 44 && t[i - 2] === '"' && t[i - 3] !== '\\') return i;
    }
    return 0;
  }
}
