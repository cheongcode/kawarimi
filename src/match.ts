/** Remove characters used to hide text or split up an ID, and flatten full-width letters. */
const HIDDEN = /[\u00ad\u200b\u2060\ufeff\u202a-\u202e\u2066-\u2069]|[\u{e0000}-\u{e007f}]/gu;
const JOINERS = /(?<=[A-Za-z0-9])[\u200c\u200d]+(?=[A-Za-z0-9])/g;
const WIDE = /[\uff03\uff0b\uff0d\uff0e\uff10-\uff19\uff20-\uff3a\uff3f\uff41-\uff5a]/g;
export const normalise = (s: string) => {
  // Fast path: these characters are all outside Latin-1.
  if (!/[\u00ad\u0100-\uffff]/.test(s)) return s;
  return s.replace(WIDE, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(HIDDEN, '').replace(JOINERS, '');
};

/** Lower case without ever changing the length, so positions still line up. */
export const fold = (s: string) => s.replace(/\p{Lu}/gu, c => { const l = c.toLowerCase(); return l.length === c.length ? l : c; });

export interface Hit { at: number; text: string }
/**
 * Finds any of many known texts, longest first, never inside a longer word.
 * Looks up slices by length instead of building one huge pattern, so 100,000 texts stay fast.
 */
export function finder(known: Iterable<string>, opts: { ignoreCase?: boolean; word: RegExp }): (t: string) => Hit[] {
  const norm = opts.ignoreCase ? fold : (s: string) => s, keys = new Set([...known].map(norm));
  const byFirst = new Map<string, number[]>();
  for (const k of keys) { const l = byFirst.get(k[0]) ?? []; if (!l.includes(k.length)) byFirst.set(k[0], [...l, k.length].sort((a, b) => b - a)); }
  const starts = new RegExp(`[${[...byFirst.keys()].map(c => c.replace(/[\]\\^-]/, '\\$&')).join('')}]`, 'g');
  const word = (c: string | undefined) => c !== undefined && opts.word.test(c);
  return raw => {
    const t = norm(raw), hits: Hit[] = [];
    starts.lastIndex = 0;
    for (let m; (m = starts.exec(t)); ) {
      const i = m.index;
      if (word(t[i - 1]) && word(t[i])) continue;
      const n = byFirst.get(t[i])!.find(n => i + n <= t.length && keys.has(t.slice(i, i + n)) && !(word(t[i + n - 1]) && word(t[i + n])));
      if (n) { hits.push({ at: i, text: raw.slice(i, i + n) }); starts.lastIndex = i + n; }
    }
    return hits;
  };
}

/** Every match, without the copy of the pattern that `matchAll` makes. That copy is most of the cost on short text such as table cells. */
export const each = (re: RegExp, t: string, fn: (m: RegExpExecArray) => void) => { re.lastIndex = 0; for (let m; (m = re.exec(t)); ) { fn(m); if (!m[0]) re.lastIndex++; } };
