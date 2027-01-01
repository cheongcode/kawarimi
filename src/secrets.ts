import { GuardError } from './vault.js';
import { finder } from './match.js';

/** A value kept locally and the tools, arguments and destinations that may receive it. */
export interface Secret {
  value: string;
  tools: string[] | Record<string, string[]>;
  hosts?: string[];
}
/** Secrets indexed by the names the model can use. */
export type Secrets = Record<string, Secret>;
/** One use of a named placeholder in tool arguments. */
export type SecretUse = { name: string; tool: string; filled: boolean };

const names = (v: unknown): v is string[] =>
  Array.isArray(v) && v.length > 0 && v.every(x => typeof x === 'string' && x.trim());

function validate(name: string, secret: Secret) {
  const bad = (why: string) => { throw new GuardError(`Secret ${name}: ${why}`, 'BAD_SECRET'); };
  if (!/^[A-Z][A-Z0-9_]{1,63}$/.test(name)) bad('invalid name');
  if (secret?.value === undefined) bad('missing value, check the environment variable');
  const { value, tools, hosts } = secret;
  if (typeof value !== 'string' || value.length < 8 || value.trim() !== value) bad('expected at least 8 characters without surrounding whitespace');
  if (!names(tools) && (!tools || typeof tools !== 'object' || Array.isArray(tools) ||
    !names(Object.keys(tools)) || !Object.values(tools).every(names))) bad('list the permitted tools and arguments');
  if (hosts !== undefined && (!Array.isArray(hosts) || (hosts.length && !names(hosts)))) bad('invalid hosts');
}

function destination(raw: string): string {
  try {
    const url = new URL(raw.startsWith('//') ? 'https:' + raw : raw);
    // URL drops an explicit default port. Require permission for it too.
    const port = raw.match(/:(\d+)$/)?.[1];
    if (!url.hostname || url.hostname.endsWith('.')) return '';
    return url.hostname.toLowerCase() + (port ? ':' + port : '');
  } catch { return ''; }
}

const link = /(?:\b[a-z][a-z\d+.-]*:)?[\\/]{2}[^\s\\/?#]*|\b[a-z][a-z\d+.-]*:(?=[^\s"'])/gi;
const placeholder = /{{([A-Z][A-Z0-9_]{1,63})}}/g;

function walk(v: any, visit: (s: string, arg?: string) => string, arg?: string, keys = false): any {
  if (typeof v === 'string') return visit(v, arg);
  if (Array.isArray(v)) return v.map(x => walk(x, visit, arg, keys));
  if (!v || typeof v !== 'object') return v;
  const proto = Object.getPrototypeOf(v);
  if (proto !== Object.prototype && proto !== null) return v;
  return Object.fromEntries(Object.entries(v).map(([k, x]) =>
    [keys ? visit(k) : k, walk(x, visit, arg ?? k, keys)]));
}

function redactor(replacements: Map<string, string>) {
  const find = finder(replacements.keys(), { word: /[^\s\S]/ });
  function replace(s: string) {
    let out = '', last = 0;
    for (const { at, text } of find(s)) {
      out += s.slice(last, at) + replacements.get(text);
      last = at + text.length;
    }
    return out + s.slice(last);
  }
  const decoder = new TextDecoder('utf-8', { fatal: true });
  return function hide(s: string) {
    if (s.includes('\\')) s = s.replace(/"(?:[^"\\]|\\.)*"/g, raw => {
      try {
        const text = JSON.parse(raw), safe = replace(text);
        return safe === text ? raw : JSON.stringify(safe);
      } catch { return raw; }
    });
    s = replace(s);
    if (s.includes('%')) s = s.replace(/(?:%[\da-f]{2}|[\w.!~*'()-])+/gi, raw => {
      if (!raw.includes('%')) return raw;
      try {
        const text = decodeURIComponent(raw), safe = replace(text);
        return safe === text ? raw : safe;
      } catch { return raw; }
    });
    return s.replace(/[\w+/-]{11,}={0,2}/g, raw => {
      try {
        const binary = atob(raw.replace(/-/g, '+').replace(/_/g, '/'));
        const text = decoder.decode(Uint8Array.from(binary, c => c.charCodeAt(0)));
        const hit = find(text)[0];
        return hit ? replacements.get(hit.text)! : raw;
      } catch { return raw; }
    });
  };
}

/**
 * Let Vercel AI SDK tools use secrets. The model, the stream and the browser only ever see `{{NAME}}`:
 * the real value goes in as your tool runs on the server.
 */
export function withSecrets<T extends Record<string, any>>(tools: T, secrets: Secrets, onUse?: (use: SecretUse) => void): T {
  const policy = secretPolicy(secrets);
  return Object.fromEntries(Object.entries(tools).map(([name, tool]) => [name, typeof tool?.execute !== 'function' ? tool : {
    ...tool,
    execute(input: any, ...rest: any[]) {
      const uses: SecretUse[] = [], filled = policy.fill(name, input, uses);
      uses.forEach(u => onUse?.(u));
      return tool.execute(filled, ...rest);
    },
  }])) as T;
}

/** Validate once and share the same request and tool rules across providers. */
export function secretPolicy(config: Secrets = {}) {
  const rules = new Map<string, Secret>();
  const replacements = new Map<string, string>();
  const hints: string[] = [];
  for (const [name, rule] of Object.entries(config)) {
    validate(name, rule);
    rules.set(name, structuredClone(rule));
    const { value, tools } = rule, tag = `{{${name}}}`;
    const base = btoa(Array.from(new TextEncoder().encode(value), b => String.fromCharCode(b)).join(''));
    const url = base.replace(/\+/g, '-').replace(/\//g, '_');
    const hex = Array.from(new TextEncoder().encode(value), b => b.toString(16).padStart(2, '0')).join('');
    for (const form of [value, hex, hex.toUpperCase(), JSON.stringify(value).slice(1, -1), base, base.replace(/=+$/, ''),
      url, url.replace(/=+$/, ''), encodeURIComponent(value)])
      replacements.set(form, tag);
    hints.push(`Write ${tag} where the secret goes in ${(Array.isArray(tools) ? tools : Object.keys(tools)).join(', ')}.`);
  }
  const hide = redactor(replacements);
  const scrub = <T>(v: T): T => rules.size ? walk(v, hide, undefined, true) : v;
  function fill(tool: string, input: any, audit: SecretUse[]) {
    if (!rules.size) return input;
    const hosts: string[] = [];
    walk(input, s => {
      for (const m of s.replace(/[\t\r\n]/g, '').matchAll(link)) hosts.push(destination(m[0]));
      return s;
    }, undefined, true);
    const approved = new Set<string>();
    for (const [name, { hosts: allowed }] of rules) {
      if (!allowed || hosts.length && hosts.every(h => allowed.some(a => a.toLowerCase() === h))) approved.add(name);
    }
    return walk(input, (s, arg) => s.replace(/[^ ]+/g, token => {
      const start = token.replace(/[\t\r\n]/g, '').search(link);
      return token.replace(placeholder, (tag, name, at) => {
        const rule = rules.get(name);
        if (!rule) return tag;
        const { tools } = rule;
        const permitted = Array.isArray(tools) ? tools.includes(tool) :
          !Array.isArray(input) && arg !== undefined && Object.hasOwn(tools, tool) && tools[tool].includes(arg);
        const filled = permitted && approved.has(name) && (start < 0 || at < start);
        audit.push({ name, tool, filled });
        return filled ? rule.value : tag;
      });
    }));
  }
  return { scrub, fill, active: !!rules.size, hint: hints.join(' ') };
}
