import type { Kind, Span } from './detect.js';

const LIMIT = 1024 * 1024;
/** Base64 of a nine-character NRIC. In hex it takes 18. */
const SHORTEST = 12;
const strict = new TextDecoder('utf-8', { fatal: true }), lenient = new TextDecoder();
/** Most tokens are not encoded text. Throwing for each of them costs more than all the other checks here. */
function asText(bytes: Uint8Array): string | undefined {
  const text = lenient.decode(bytes);
  if (!text.includes('\ufffd')) return text;
  return bytes.some((b, i) => b === 0xef && bytes[i + 1] === 0xbf && bytes[i + 2] === 0xbd) ? strict.decode(bytes) : undefined;
}
const alphabet = Uint8Array.from({ length: 128 }, (_, i) => Number(/[\w+/-]/.test(String.fromCharCode(i))));

function possible(t: string): boolean {
  // A separator rules out every window of that length containing it.
  for (let end = SHORTEST - 1; end < t.length;) {
    let i = end;
    while (alphabet[t.charCodeAt(i)]) {
      if (end - i === SHORTEST - 1) return true;
      i--;
    }
    end = i + SHORTEST;
  }
  return false;
}

type Format = 'base64' | 'hex' | 'link encoding';
function decode(raw: string, format: Format): string | undefined {
  try {
    if (format === 'link encoding') return decodeURIComponent(raw);
    if (format === 'hex') {
      const start = /^0x/i.test(raw) ? 2 : 0;
      const bytes = new Uint8Array((raw.length - start) / 2);
      for (let i = start; i < raw.length; i += 2) bytes[(i - start) / 2] = parseInt(raw.slice(i, i + 2), 16);
      return asText(bytes);
    }
    const binary = atob(raw.replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return asText(bytes);
  } catch {
    return undefined;
  }
}

const loginPair = (s: string) => { try { return atob(s).includes(':'); } catch { return false; } };

/** Inspect whole tokens, passing decoded text back through the same detection rules. */
export function encoded(t: string, out: Span[], scan: (text: string) => Kind | undefined): void {
  const links = t.includes('%');
  const header = /\bauthorization[ \t]*:[ \t]*basic[ \t]+/gi;
  let basic = t.includes(':') && header.test(t);
  const runs = basic || possible(t);
  if (!links && !runs) return;

  const hide = (start: number, end: number, format: Format, kind: Kind) => out.push({ start, end, kind, why: format + ' that hides personal data' });
  const inspect = (start: number, end: number, format: Format): boolean => {
    if (end - start > LIMIT) return false;
    const text = decode(t.slice(start, end), format);
    if (!text) return false;
    let controls = 0;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if ((c < 32 && c !== 9 && c !== 10 && c !== 13) || (c >= 127 && c < 160)) controls++;
    }
    if (controls > text.length / 10) return false;
    const kind = scan(text);
    if (kind) hide(start, end, format, kind);
    return !!kind;
  };

  if (links) {
    const link = (start: number, token: string) => {
      if (token.length <= LIMIT && /%[\da-f]{2}/i.test(token)) {
        inspect(start, start + token.length, 'link encoding');
      }
    };
    for (const m of t.matchAll(/[^\s"'<>]+/g)) {
      if (!m[0].includes('%')) continue;
      if (/https?:\/\/|\bwww\./i.test(m[0])) {
        for (const part of m[0].matchAll(/[^/?&=#]+/g)) link(m.index + part.index, part[0]);
      } else link(m.index, m[0]);
    }
  }
  if (!runs) return;
  for (const m of t.matchAll(/(?:0x)?[\da-f]{18,}/gi)) {
    if (!(m[0].length % 2)) inspect(m.index, m.index + m[0].length, 'hex');
  }
  const tokens = /[\w+/-]+={0,2}/g;
  const next = /\r?\n([\w+/-]+={0,2})/y;
  for (let m; (m = tokens.exec(t)); ) {
    let line = m[0];
    while (basic && header.lastIndex < m.index) basic = header.test(t);
    const auth = basic && header.lastIndex === m.index;
    if (auth) {
      // Passwords may use any character set, so look at the bytes and not the text.
      if (loginPair(line)) hide(m.index, tokens.lastIndex, 'base64', 'SECRET');
      continue;
    }
    if (line.length < SHORTEST) continue;
    const lines = [[m.index, tokens.lastIndex]];
    while (line.length >= 60 && !line.endsWith('=')) {
      next.lastIndex = tokens.lastIndex;
      const more = next.exec(t);
      if (!more) break;
      tokens.lastIndex = next.lastIndex;
      line = more[1];
      lines.push([next.lastIndex - line.length, next.lastIndex]);
    }
    if (inspect(m.index, tokens.lastIndex, 'base64')) continue;
    // Not one wrapped block: check each line alone, then each part of an address path.
    for (const [from, to] of lines) {
      if (lines.length > 1 && inspect(from, to, 'base64')) continue;
      const text = t.slice(from, to);
      if (text.includes('/')) for (const p of text.matchAll(/[^/]+/g)) if (p[0].length >= SHORTEST) inspect(from + p.index, from + p.index + p[0].length, 'base64');
    }
  }
}
