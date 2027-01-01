import { detect, NEVER_RESTORE, type Kind } from './detect.js';
import { finder } from './match.js';
import { kindForKey } from './guard.js';
import { GuardError, isJson, normalise, Vault, type VaultOptions } from './vault.js';

export interface CsvOptions extends VaultOptions {
  /** Columns to leave readable, by header name. Personal data found in them is still hidden. */
  keep?: string[];
  /** Found from the header row when left out. */
  delimiter?: string;
}
export interface HiddenCsv {
  /** The safe copy to give the AI. */
  csv: string;
  /** Put real values back in a text reply, except in links, images and HTML. */
  restore(reply: string): string;
  /** Put real values back in a CSV the AI changed. */
  restoreCsv(csv: string): string;
  /** Column names, in order. */
  columns: string[];
  /** Real names and numbers from the list, for the `terms` option of `guard`. */
  terms: VaultOptions['terms'];
  /** How many different values were hidden, by kind. */
  hidden: Record<string, number>;
  /** Compares the safe copy with your original list, cell by cell, without using detection. */
  check(original: string): CsvCheck;
}
/** `exposed` lists cells, by row and column, where a hidden value can still be read. */
export interface CsvCheck { hiddenCells: number; exposed: { row: number; column: string }[]; restoresExactly: boolean }
const TAG = /\[[A-Z]+_\d+(?:_[A-Z]+)?\]/g;
type Terms = VaultOptions['terms'];
interface Row { cells: string[]; end: string }

const HEADER_KIND: [RegExp, Kind][] = [
  [/^names?$/i, 'PERSON'], [/^(?:nric|fin|ic)(?:_?(?:no|num|number))?$/i, 'NRIC'], [/^uen(?:_?(?:no|num|number))?$/i, 'UEN'],
  [/^e_?mail(?:_?address)?$/i, 'EMAIL'], [/^(?:hp|phone|mobile)(?:_?(?:no|num|number))?$/i, 'PHONE'],
];
function kindForHeader(h: string): Kind | undefined {
  const k = normalise(h).trim().replace(/[\s.-]+/g, '_').replace(/_$/, '');
  return HEADER_KIND.find(([re]) => re.test(k))?.[1] ?? kindForKey(k);
}
/** The whole cell is hidden either way. This only picks the tag, and keeps cells holding a secret from coming back. */
function kindForCell(t: string, header?: Kind): Kind {
  const spans = detect(t), secret = spans.find(s => NEVER_RESTORE.has(s.kind));
  if (secret) return secret.kind;
  if (header) return header;
  const s = spans[0], trimmed = t.trim();
  return spans.length === 1 && s.kind !== 'LITERAL' && t.slice(s.start, s.end) === trimmed ? s.kind : 'VALUE';
}

function parse(s: string, d: string): Row[] {
  const rows: Row[] = [];
  for (let i = 0; i < s.length; ) {
    const cells: string[] = [];
    for (;;) {
      let v = '';
      if (s[i] === '"') {
        for (i++; ; ) {
          const q = s.indexOf('"', i);
          if (q < 0) throw new GuardError(`row ${rows.length + 1} has a quote that is never closed`, 'BAD_CSV');
          v += s.slice(i, q); i = q + 1;
          if (s[i] !== '"') break;
          v += '"'; i++;
        }
      }
      const from = i;
      while (i < s.length && s[i] !== d && s[i] !== '\n' && s[i] !== '\r') i++;
      cells.push(v + s.slice(from, i));
      if (s[i] !== d) break;
      i++;
    }
    const end = s[i] === '\r' && s[i + 1] === '\n' ? '\r\n' : s[i] ?? '';
    i += end.length;
    rows.push({ cells, end });
  }
  return rows;
}
const write = (rows: Row[], d: string) => rows.map(r => r.cells.length === 1 && !r.cells[0] && !r.end ? '""' : r.cells.map(c => c.includes(d) || /["\r\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c).join(d) + r.end).join('');

function findDelimiter(s: string): string {
  const n: Record<string, number> = { ',': 0, ';': 0, '\t': 0 };
  let quoted = false;
  for (const c of s) {
    if (c === '"') quoted = !quoted;
    else if (!quoted && (c === '\n' || c === '\r')) break;
    else if (!quoted && c in n) n[c]++;
  }
  return Object.keys(n).reduce((a, b) => n[b] > n[a] ? b : a);
}
const splitBom = (s: string): [string, string] => s.startsWith('\ufeff') ? ['\ufeff', s.slice(1)] : ['', s];
/** A spreadsheet runs these, and a formula can send any cell to a website. */
const FORMULA = /^\s*(?:[=@]|[+-][\s\S]*[(|!])/;

/** Values worth recognising elsewhere. Plain values such as "Yes" are left out, or they would be swapped everywhere. */
function collect(found: { kind: Kind; value: string }[]): Terms {
  const sets = new Map<Kind, Set<string>>();
  for (const { kind, value } of found) {
    const v = normalise(value).trim();
    if (v.length >= 2 && kind !== 'VALUE' && !NEVER_RESTORE.has(kind)) (sets.get(kind) ?? sets.set(kind, new Set()).get(kind)!).add(v);
  }
  return Object.fromEntries([...sets].map(([k, s]) => [k, [...s]]));
}
/** Values shorter than this, such as "No", turn up inside other words by chance. */
const MIN_CHECKED = 4;
function check(original: string, safe: string, restored: string, d: string, kept: boolean[]): CsvCheck {
  const before = parse(original, d), after = parse(safe, d), back = parse(restored, d), heads = before[0]?.cells ?? [];
  const secret = new Set<string>();
  let hiddenCells = 0;
  before.slice(1).forEach(({ cells }, r) => cells.forEach((v, c) => {
    if (kept[c] || !v.trim()) return;
    if (after[r + 1]?.cells[c] !== v) hiddenCells++;
    if (v.trim().length >= MIN_CHECKED) secret.add(v.trim());
  }));
  // Word edges are ignored here on purpose: a value inside a longer word can still be read.
  const find = finder(secret, { ignoreCase: true, word: /(?!)/ });
  const exposed = after.flatMap(({ cells }, r) => cells.flatMap((v, c) => find(v.replace(TAG, ' ')).length ? [{ row: r + 1, column: heads[c]?.trim() || `column ${c + 1}` }] : []));
  return { hiddenCells, exposed, restoresExactly: JSON.stringify(before.map(r => r.cells)) === JSON.stringify(back.map(r => r.cells)) };
}
const merge = (a: Terms, b: Terms): Terms => Object.fromEntries([...new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])].map(k => [k, [...(a?.[k as keyof Terms] ?? []), ...(b?.[k as keyof Terms] ?? [])]]));

/** Hide every cell of a list, whether or not it looks personal, unless its column is in `keep`. */
export function hideCsv(csv: string, opts: CsvOptions = {}): HiddenCsv {
  const [bom, body] = splitBom(csv), d = opts.delimiter ?? findDelimiter(body);
  if (d.length !== 1 || /["\r\n]/.test(d)) throw new GuardError('delimiter must be one character, and not a quote or line break', 'BAD_CSV');
  const rows = parse(body, d), heads = rows[0]?.cells ?? [];
  if (heads.some(h => detect(h).some(s => s.kind !== 'LITERAL'))) throw new GuardError('the first row looks like personal data, not column names. Add a header row', 'NO_HEADER');
  const key = (s: string) => s.trim().toLowerCase(), names = heads.map(key), keep = (opts.keep ?? []).map(key);
  if (keep.some(k => !names.includes(k))) throw new GuardError(`keep has a column that is not in the list. Columns: ${heads.map(h => h.trim()).join(', ')}`, 'BAD_COLUMN');

  const columns = names.map(n => keep.includes(n)), headerKinds = heads.map(kindForHeader);
  const texts: string[] = [], kinds: (Kind | undefined)[] = [], at: [string[], number][] = [];
  for (const { cells } of rows.slice(1)) cells.forEach((t, c) => {
    if (!t.trim()) return;
    texts.push(t); at.push([cells, c]);
    kinds.push(columns[c] ? undefined : kindForCell(t, headerKinds[c]));
  });
  // A name hidden in one column must not survive in a column that is kept.
  const terms = collect(texts.flatMap((value, i) => { const kind = kinds[i]; return kind ? [{ kind, value }] : []; }));
  const vault = new Vault({ ...opts, terms: merge(opts.terms, terms) });
  vault.swapAll(texts, kinds).forEach((s, i) => { const [cells, c] = at[i]; cells[c] = s; });

  const ownFormulas = new Set(rows.flatMap(r => r.cells.filter(c => FORMULA.test(c))));
  return {
    csv: bom + write(rows, d), columns: heads.map(h => h.trim()), terms: collect(vault.values()), hidden: vault.counts(),
    restore: reply => vault.restore(reply, isJson(reply)),
    check(original) { return check(splitBom(original)[1], splitBom(this.csv)[1], splitBom(this.restoreCsv(this.csv))[1], d, columns); },
    restoreCsv(out) {
      const [b, rest] = splitBom(out), back = parse(rest, d);
      for (const r of back) r.cells = r.cells.map(c => !FORMULA.test(c) ? vault.restore(c) : ownFormulas.has(c) ? c : `'${c}`);
      return b + write(back, d);
    },
  };
}
