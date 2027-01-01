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
