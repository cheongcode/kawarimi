/** Lower case without ever changing the length, so positions still line up. */
const fold = (s: string) => s.replace(/\p{Lu}/gu, c => { const l = c.toLowerCase(); return l.length === c.length ? l : c; });

export interface Hit { at: number; text: string }
/**
 * Finds any of many known texts, longest first, never inside a longer word.
 * Looks up slices by length instead of building one huge pattern, so 100,000 texts stay fast.
 */
export function finder(known: Iterable<string>, opts: { ignoreCase?: boolean; word: RegExp }): (t: string) => Hit[] {
  const norm = opts.ignoreCase ? fold : (s: string) => s, keys = new Set([...known].map(norm));
  const byFirst = new Map<string, number[]>();
  for (const k of keys) { const l = byFirst.get(k[0]) ?? []; if (!l.includes(k.length)) byFirst.set(k[0], [...l, k.length].sort((a, b) => b - a)); }
  const word = (c: string | undefined) => c !== undefined && opts.word.test(c);
  return raw => {
    const t = norm(raw), hits: Hit[] = [];
    for (let i = 0; i < t.length; ) {
      const inWord = word(t[i]) && word(t[i - 1]);
      const n = inWord ? undefined : byFirst.get(t[i])?.find(n => i + n <= t.length && keys.has(t.slice(i, i + n)) && !(word(t[i + n - 1]) && word(t[i + n])));
      if (n) { hits.push({ at: i, text: raw.slice(i, i + n) }); i += n; } else i++;
    }
    return hits;
  };
}
