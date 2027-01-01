import { Vault, GuardError, StreamRestorer, normalise, type VaultOptions } from './vault.js';
import type { Kind } from './detect.js';

export interface LogEntry {
  time: string; id: string; event: 'request' | 'response' | 'blocked' | 'error';
  api: string; host: string; model?: string;
  /** Number of values hidden, by kind. Never the values. */
  hidden?: Record<string, number>;
  /** Which rules matched, and how often. */
  why?: Record<string, number>;
  /** True in watch mode: nothing was hidden, this is what would have been. */
  watch?: true;
  /** Tools the model called, and whether real data was handed to each. */
  tools?: { name: string; restored: boolean }[];
  ms?: number; reason?: string;
  /** Only with logBodies: the swapped text, exactly as the provider saw it. */
  body?: unknown;
}
export interface GuardOptions extends VaultOptions {
  /** Only report what would be swapped. REAL DATA IS STILL SENT. Use it to try the package out. */
  watch?: boolean;
  /** Provider hosts you have approved, e.g. ["api.openai.com"]. Anything else is refused. */
  allowHosts?: string[];
  /** Tools that may receive real data. Use an object to allow only some arguments: { send_email: ["to"] }. */
  allowTools?: string[] | Record<string, true | string[]>;
  /** Called before and after each AI call. If it throws, the call is stopped. */
  log?: (e: LogEntry) => void;
  /** Also log the swapped prompt and reply. Off by default: anything detection missed would be in them. */
  logBodies?: boolean;
  killSwitch?: KillSwitch;
  /** Tell the model what the tags mean. Default true. */
  hint?: boolean;
  /** Let images and files through unchecked. Default false. */
  allowFiles?: boolean;
  /** Let client methods this package does not cover through unchecked. Default false. */
  allowUnguarded?: boolean;
}
export class KillSwitch {
  private why: string | null = null;
  stop(reason = 'stopped') { this.why = reason; }
  resume() { this.why = null; }
  get reason() { return this.why; }
}

type Any = Record<string, any>;
const HINT = 'Tags such as [PERSON_01] or [ACCOUNT_01] stand for real values that were hidden from you. Copy tags exactly, including brackets. Never guess what they stand for. PERSON numbers follow the alphabetical order of the real names, and [PERSON_01_A] is a short form of the name behind [PERSON_01].';

/** Protocol fields that must reach the provider unchanged. */
const PROTOCOL = new Set(['model', 'role', 'type', 'id', 'name', 'tool_call_id', 'tool_use_id', 'call_id', 'item_id', 'signature', 'encrypted_content', 'tool_choice', 'response_format', 'format', 'media_type', 'cache_control', 'stop_reason', 'status', 'finish_reason', 'prompt_cache_key', 'service_tier', 'reasoning_effort', 'include', 'modalities']);
const FILE_TYPES = new Set(['image', 'image_url', 'input_image', 'input_file', 'input_audio', 'file', 'document', 'audio', 'container_upload']);
const KEY_KIND: [RegExp, Kind][] = [
  [/^(?:customer|client|full|first|last|contact|payee|beneficiary|borrower|patient|employee|account)_?name$/i, 'PERSON'],
  [/(?:password|passwd|pwd|passphrase|secret|api[-_]?key|access[-_]?key|(?:access|auth)[-_]?token)$/i, 'SECRET'],
  [/^(?:.*_)?(?:account|acct)_?(?:no|num|number)?$/i, 'ACCOUNT'],
  [/^(?:.*_)?(?:phone|mobile|handphone)(?:_?(?:no|num|number))?$/i, 'PHONE'],
  [/^(?:home_|mailing_|billing_|street_)?address$/i, 'ADDRESS'],
  [/^company(?:_?name)?$/i, 'COMPANY'],
];
const kindForKey = (k: string) => KEY_KIND.find(([re]) => re.test(k))?.[1];

/** Copy a request, swap every string in it, and return the copy. The caller's object is untouched. */
export function swapRequest(body: Any, vault: Vault, allowFiles = false): Any {
  const texts: string[] = [], kinds: (Kind | undefined)[] = [], set: ((s: string) => void)[] = [];
  const add = (s: string, kind: Kind | undefined, put: (s: string) => void) => { texts.push(s); kinds.push(kind); set.push(put); };
  const after: (() => void)[] = [];

  const walk = (v: any, key: string, data: boolean, put: (v: any) => void): any => {
    if (typeof v === 'string') {
      const kind = data ? kindForKey(key) : undefined;
      const s = normalise(v).trim();
      // JSON inside a string: open it, so escapes like "\nS1234567D" cannot hide a value.
      if (!kind && (s[0] === '{' || s[0] === '[') && !/[:[,]\s*-?\d{16,}/.test(s)) {
        try {
          const parsed = JSON.parse(s);
          if (parsed && typeof parsed === 'object') {
            const box: Any = {}; box.v = walk(parsed, '', true, x => { box.v = x; });
            after.unshift(() => put(JSON.stringify(box.v)));
            return v;
          }
        } catch { /* not JSON, treat as text */ }
      }
      add(v, kind, put); return v;
    }
    if (typeof v === 'number' && data && Number.isInteger(v) && Math.abs(v) >= 1e6) {
      const kind = kindForKey(key); if (kind) add(String(v), kind, put); return v;
    }
    if (Array.isArray(v)) { const out: any[] = []; v.forEach((x, i) => { out[i] = walk(x, key, data, y => { out[i] = y; }); }); return out; }
    if (!v || typeof v !== 'object') return v;
    const proto = Object.getPrototypeOf(v);
    if (proto !== Object.prototype && proto !== null) {
      if (allowFiles) return v;
      throw new GuardError(`cannot check a ${proto?.constructor?.name ?? 'custom'} object in "${key || 'request'}"`, 'UNCHECKED_OBJECT');
    }
    if (!data && (v.type === 'thinking' || v.type === 'redacted_thinking' || v.type === 'reasoning')) return v;
    if (!data && FILE_TYPES.has(v.type)) {
      const textOnly = v.type === 'document' && ['text', 'content'].includes(v.source?.type);
      if (!textOnly) { if (allowFiles) return v; throw new GuardError(`"${v.type}" content cannot be checked. Set allowFiles: true to send it anyway`, 'UNCHECKED_FILE'); }
    }
    const out: Any = {};
    for (const [k, x] of Object.entries(v)) {
      const def = (value: any) => Object.defineProperty(out, k, { value, enumerable: true, writable: true, configurable: true });
      if (!data && (PROTOCOL.has(k) || x === undefined)) { def(x); continue; }
      if (!data && k === 'tools') { def(descriptions(x, add)); continue; }
      def(walk(x, k, data || (k === 'input' && v.type === 'tool_use') || k === 'metadata', def));
    }
    return out;
  };
  const copy = walk(body, '', false, () => {});
  const swapped = vault.swapAll(texts, kinds);
  swapped.forEach((s, i) => set[i](s));
  after.forEach(f => f());
  return copy;
}
/** Tool schemas must stay valid, so only their descriptions are swapped. */
function descriptions(v: any, add: (s: string, k: undefined, put: (s: string) => void) => void): any {
  if (Array.isArray(v)) return v.map(x => descriptions(x, add));
  if (!v || typeof v !== 'object') return v;
  const out: Any = {};
  for (const [k, x] of Object.entries(v)) {
    if (k === 'description' && typeof x === 'string') { out[k] = x; add(x, undefined, s => { out[k] = s; }); }
    else out[k] = descriptions(x, add);
  }
  return out;
}

class Tools {
  used: { name: string; restored: boolean }[] = [];
  constructor(private vault: Vault, private rule: GuardOptions['allowTools']) {}
  private allowed(name: string): true | string[] | false {
    const r = this.rule; if (!r) return false;
    if (Array.isArray(r)) return r.includes(name);
    return Object.hasOwn(r, name) ? r[name] : false;
  }
  args(name: string, input: any): any {
    const a = this.allowed(name); this.used.push({ name, restored: !!a });
    if (!a) return input;
    if (a === true || !input || typeof input !== 'object') return a === true ? this.vault.restoreDeep(input) : input;
    return Object.fromEntries(Object.entries(input).map(([k, v]) => [k, a.includes(k) ? this.vault.restoreDeep(v) : v]));
  }
  json(name: string, s: string): string {
    let v; try { v = JSON.parse(s); } catch { this.used.push({ name, restored: false }); return s; }
    const r = this.args(name, v); return this.used[this.used.length - 1].restored ? JSON.stringify(r) : s;
  }
}
const isJson = (s: string) => { if (!/^\s*[{[]/.test(s)) return false; try { JSON.parse(s); return true; } catch { return false; } };

function restoreReply(api: string, r: any, vault: Vault, tools: Tools): any {
  const text = (s: any) => typeof s === 'string' ? vault.restore(s, isJson(s)) : s;
  if (api === 'chat.completions') for (const c of r?.choices ?? []) {
    const m = c.message; if (!m) continue;
    m.content = text(m.content); if (m.refusal) m.refusal = text(m.refusal);
    for (const t of m.tool_calls ?? []) {
      if (t.function) t.function.arguments = tools.json(t.function.name, t.function.arguments);
      else if (t.custom) tools.used.push({ name: t.custom.name, restored: false });
    }
  } else if (api === 'messages') for (const b of r?.content ?? []) {
    if (b.type === 'text') b.text = text(b.text);
    else if (b.type === 'tool_use') b.input = tools.args(b.name, b.input);
  } else for (const o of r?.output ?? []) {
    if (o.type === 'message') for (const c of o.content ?? []) if (c.type === 'output_text') c.text = text(c.text);
    if (o.type === 'function_call') o.arguments = tools.json(o.name, o.arguments);
  }
  if (api === 'responses' && typeof r?.output_text === 'string')
    r.output_text = (r.output ?? []).flatMap((o: any) => o.type === 'message' ? o.content : []).filter((c: any) => c.type === 'output_text').map((c: any) => c.text).join('');
  return r;
}

async function* streamChat(src: AsyncIterable<any>, vault: Vault, tools: Tools, tick: () => void) {
  const st = new Map<number, { text: StreamRestorer; calls: Map<number, { name: string; args: string }> }>();
  const finish = (s: ReturnType<typeof get>) => {
    const d: Any = {}; const rest = s.text.flush(); if (rest) d.content = rest;
    if (s.calls.size) d.tool_calls = [...s.calls].map(([index, c]) => ({ index, function: { arguments: tools.json(c.name, c.args) } }));
    s.calls.clear(); return d;
  };
  const get = (i: number) => st.get(i) ?? st.set(i, { text: new StreamRestorer(vault), calls: new Map() }).get(i)!;
  let last: any;
  for await (const ch of src) {
    tick(); last = ch;
    for (const c of ch.choices ?? []) {
      const s = get(c.index), d = c.delta ?? (c.delta = {});
      if (typeof d.content === 'string') d.content = s.text.push(d.content);
      for (const t of d.tool_calls ?? []) if (t.function) {
        const k = s.calls.get(t.index) ?? s.calls.set(t.index, { name: '', args: '' }).get(t.index)!;
        if (t.function.name) k.name += t.function.name;
        k.args += t.function.arguments ?? ''; t.function.arguments = '';
      }
      if (c.finish_reason) {
        const f = finish(s);
        if (f.content) d.content = (d.content ?? '') + f.content;
        if (f.tool_calls) d.tool_calls = [...(d.tool_calls ?? []), ...f.tool_calls];
      }
    }
    yield ch;
  }
  // The provider ended without a finish reason: hand over what is still held.
  for (const [index, s] of st) { const delta = finish(s); if (Object.keys(delta).length) yield { ...last, choices: [{ index, delta, finish_reason: null }] }; }
}
async function* streamMessages(src: AsyncIterable<any>, vault: Vault, tools: Tools, tick: () => void) {
  const st = new Map<number, { text?: StreamRestorer; tool?: { name: string; args: string } }>();
  for await (const e of src) {
    tick();
    if (e.type === 'content_block_start') {
      const b = e.content_block;
      if (b.type === 'text') { const text = new StreamRestorer(vault); st.set(e.index, { text }); if (b.text) b.text = text.push(b.text); }
      else if (b.type === 'tool_use') st.set(e.index, { tool: { name: b.name, args: '' } });
    } else if (e.type === 'content_block_delta') {
      const s = st.get(e.index);
      if (e.delta.type === 'text_delta' && s?.text) { e.delta.text = s.text.push(e.delta.text); if (!e.delta.text) continue; }
      else if (e.delta.type === 'input_json_delta' && s?.tool) { s.tool.args += e.delta.partial_json; continue; }
    } else if (e.type === 'content_block_stop') {
      const s = st.get(e.index); st.delete(e.index);
      const rest = s?.text?.flush();
      if (rest) yield { type: 'content_block_delta', index: e.index, delta: { type: 'text_delta', text: rest } };
      if (s?.tool) yield { type: 'content_block_delta', index: e.index, delta: { type: 'input_json_delta', partial_json: tools.json(s.tool.name, s.tool.args || '{}') } };
    }
    yield e;
  }
}

function addHint(api: string, b: Any): void {
  if (api === 'chat.completions') b.messages = [{ role: 'system', content: HINT }, ...(b.messages ?? [])];
  else if (api === 'messages') b.system = Array.isArray(b.system) ? [...b.system, { type: 'text', text: HINT }] : b.system ? `${b.system}\n\n${HINT}` : HINT;
  else b.instructions = b.instructions ? `${b.instructions}\n\n${HINT}` : HINT;
}

/** Wrap an OpenAI or Anthropic client. Use the result exactly like the original. */
export function guard<T extends object>(client: T, opts: GuardOptions = {}): T {
  const host = () => { try { return new URL((client as Any).baseURL).host; } catch { return ''; } };
  const write = (e: Omit<LogEntry, 'time'>) => {
    try { opts.log?.({ time: new Date().toISOString(), ...e }); }
    catch (cause) { throw new GuardError(`log failed, so the call was stopped: ${(cause as Error)?.message}`, 'LOG_FAILED'); }
  };
  const run = async (api: string, call: (b: Any, o: any) => any, body: Any, ropts: any) => {
    const id = globalThis.crypto.randomUUID(), at = Date.now(), h = host();
    const base = { id, api, host: h, model: body?.model };
    const block = (message: string, code: string): never => { write({ ...base, event: 'blocked', reason: code }); throw new GuardError(message, code); };
    const tick = () => { if (opts.killSwitch?.reason) block(`AI calls are switched off: ${opts.killSwitch.reason}`, 'KILLED'); };
    tick();
    if (opts.allowHosts && !opts.allowHosts.includes(h)) block(`"${h || 'unknown host'}" is not an approved AI provider`, 'HOST_NOT_ALLOWED');
    const vault = new Vault(opts);
    if (opts.watch) {
      let found: Partial<LogEntry>;
      try { swapRequest(body, vault); found = { hidden: vault.counts(), why: vault.reasons() }; }
      catch (e) { found = { reason: (e as GuardError)?.code ?? 'CHECK_FAILED' }; }
      vault.clear(); write({ ...base, event: 'request', watch: true, ...found });
      return call(body, ropts);
    }
    if (ropts?.body || ropts?.query) block('request options cannot carry a body or query', 'UNCHECKED_OPTIONS');
    if (body?.previous_response_id || body?.conversation) block('server-side conversations are not supported: send the full history instead', 'SERVER_STATE');
    if (body?.stream && api === 'responses') block('streaming the Responses API is not supported yet', 'UNSUPPORTED');
    let safe: Any;
    try { safe = swapRequest(body, vault, opts.allowFiles); }
    catch (e) { if (e instanceof GuardError) write({ ...base, event: 'blocked', reason: e.code }); throw e; }
    if (opts.hint !== false && vault.size) addHint(api, safe);
    write({ ...base, event: 'request', hidden: vault.counts(), why: vault.reasons(), ...(opts.logBodies && { body: structuredClone(safe) }) });
    const tools = new Tools(vault, opts.allowTools);
    const done = (body?: unknown) => write({ ...base, event: 'response', ms: Date.now() - at, tools: tools.used, ...(opts.logBodies && body !== undefined && { body }) });
    let r;
    try { r = await call(safe, ropts); }
    catch (e) { write({ ...base, event: 'error', ms: Date.now() - at, reason: (e as Error)?.name }); throw e; }
    tick();
    if (!body?.stream) {
      const seen = opts.logBodies ? structuredClone(JSON.parse(JSON.stringify(r))) : undefined;
      restoreReply(api, r, vault, tools); done(seen); vault.clear(); return r;
    }
    const inner = (api === 'messages' ? streamMessages : streamChat)(r, vault, tools, tick);
    return { controller: r.controller, async *[Symbol.asyncIterator]() { try { yield* inner; } finally { done(); vault.clear(); } } };
  };

  const COVERED: Record<string, string> = { 'chat.completions.create': 'chat.completions', 'messages.create': 'messages', 'responses.create': 'responses' };
  const wrap = (obj: any, path: string): any => new Proxy(obj, {
    get(target, prop) {
      const v = Reflect.get(target, prop, target);
      if (typeof prop === 'symbol' || prop === 'constructor' || prop === 'toJSON' || prop === 'then') return v;
      const p = path ? `${path}.${prop}` : prop;
      if (typeof v === 'function') {
        const api = COVERED[p];
        if (api) return (b: Any, o?: any) => run(api, (x, y) => v.call(target, x, y), b, o);
        if (opts.allowUnguarded || opts.watch) return v.bind(target);
        return () => { throw new GuardError(`"${p}" is not covered, so it was blocked. Set allowUnguarded: true to use it unchecked`, 'NOT_COVERED'); };
      }
      const resource = v && typeof v === 'object' && Object.keys(COVERED).some(c => c.startsWith(p + '.'));
      if (resource) return wrap(v, p);
      if (v && typeof v === 'object' && v._client) return wrap(v, p);
      return v;
    },
  });
  return wrap(client, '') as T;
}
