/** Node only: an append-only log where each line is chained to the one before it. */
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import type { LogEntry } from './guard.js';

const hash = (prev: string, line: string) => createHash('sha256').update(prev + '\n' + line).digest('hex');
const START = '0'.repeat(64);

/** Use one file per process: two processes writing to the same file would break the chain. */
export function fileLog(path: string): (e: LogEntry) => void {
  let prev = START;
  if (existsSync(path)) { const r = verifyLog(path); if (!r.ok) throw new Error(`log was changed at line ${r.line}: ${path}`); prev = r.last; }
  return e => {
    const line = JSON.stringify(e), h = hash(prev, line);
    appendFileSync(path, JSON.stringify({ hash: h, entry: e }) + '\n', { mode: 0o600 });
    prev = h;
  };
}
/** Finds edited, removed or reordered lines. It cannot see lines cut off the end, so keep `last` somewhere else. */
export function verifyLog(path: string): { ok: boolean; line: number; last: string } {
  let prev = START, n = 0;
  for (const raw of readFileSync(path, 'utf8').split('\n')) {
    if (!raw) continue; n++;
    try { const r = JSON.parse(raw); if (r.hash !== hash(prev, JSON.stringify(r.entry))) return { ok: false, line: n, last: prev }; prev = r.hash; }
    catch { return { ok: false, line: n, last: prev }; }
  }
  return { ok: true, line: n, last: prev };
}
