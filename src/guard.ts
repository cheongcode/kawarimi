import { secretPolicy, type Secrets, type SecretUse } from './secrets.js';
import { Vault, GuardError, StreamRestorer, ReplyParts, normalise, uniqueKeys, isJson, findAll, type Finder, type VaultOptions } from './vault.js';
import type { Kind, Span } from './detect.js';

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
  /** Named placeholders used in tool arguments. */
  secrets?: SecretUse[];
  ms?: number; reason?: string;
  /** Only with logBodies: the swapped text, exactly as the provider saw it. */
  body?: unknown;
}
export interface GuardOptions extends VaultOptions {
  /** Your own finder, such as a pattern for staff IDs or an on-device model. It adds to the built-in rules. Not used in watch mode. */
  find?: Finder;
  /** Only report what would be swapped. REAL DATA IS STILL SENT. Use it to try the package out. */
  watch?: boolean;
  /** Provider hosts you have approved, e.g. ["api.openai.com"]. Anything else is refused. */
  allowHosts?: string[];
  /** Local credentials available through named placeholders. */
  secrets?: Secrets;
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
export const HINT = 'Tags such as [PERSON_01] or [ACCOUNT_01] stand for real values that were hidden from you. Copy tags exactly, including brackets. Never guess what they stand for. PERSON numbers follow the alphabetical order of the real names, and [PERSON_01_A] is a short form of the name behind [PERSON_01].';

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
export const kindForKey = (k: string) => { const n = normalise(k); return KEY_KIND.find(([re]) => re.test(n))?.[1]; };

const isNumChar = (c: number) => (c >= 48 && c <= 57) || c === 46 || c === 101 || c === 69 || c === 43 || c === 45;
const isBigInt = (raw: string) => /^-?\d{7,}$/.test(raw) || (Number.isInteger(Number(raw)) && Math.abs(Number(raw)) >= 1e6);

export type Add = (s: string, kind: Kind | undefined, put: (s: string) => void) => void;
/** Collects every string of a request, so they can all be swapped together. Call `swap` last. */
export function collector(vault: Vault, allowFiles = false, secrets?: Secrets, numbers = false) {
  const texts: string[] = [], kinds: (Kind | undefined)[] = [], set: ((s: string) => void)[] = [];
  const add = (s: string, kind: Kind | undefined, put: (s: string) => void) => { texts.push(s); kinds.push(kind); set.push(put); };
  const after: (() => void)[] = [];

  // Process JSON with 16+ digit integers token-by-token so escapes are decoded without rounding large numbers.
  const swapJsonTokens = (s: string, put: (s: string) => void) => {
    const parts: string[] = [];
    const stack: { obj: boolean; key: string; expectKey: boolean; keys: { idx: number; from: string; k: string }[] }[] = [];
    const objects: { idx: number; from: string; k: string }[][] = [];
    let last = 0;
    for (let i = 0; i < s.length; ) {
      const c = s.charCodeAt(i);
      if (c === 123) { stack.push({ obj: true, key: '', expectKey: true, keys: [] }); i++; }
      else if (c === 91) { stack.push({ obj: false, key: stack.length ? stack[stack.length - 1].key : '', expectKey: false, keys: [] }); i++; }
      else if (c === 125 || c === 93) { const f = stack.pop(); if (f?.obj && f.keys.length) objects.push(f.keys); i++; }
      else if (c === 58) { const f = stack[stack.length - 1]; if (f?.obj) f.expectKey = false; i++; }
      else if (c === 44) { const f = stack[stack.length - 1]; if (f?.obj) { f.expectKey = true; f.key = ''; } i++; }
      else if (c === 34) {
        let j = i + 1;
        while (j < s.length) {
          const ch = s.charCodeAt(j);
          if (ch === 92) { j += 2; continue; }
          if (ch === 34) { j++; break; }
          j++;
        }
        parts.push(s.slice(last, i));
        const raw = s.slice(i, j), decoded: string = JSON.parse(raw), idx = parts.length;
        parts.push(raw);
        last = i = j;
        const f = stack[stack.length - 1];
        if (f?.obj && f.expectKey) {
          f.key = decoded;
          const entry = { idx, from: decoded, k: decoded };
          f.keys.push(entry);
          add(decoded, undefined, swapped => { entry.k = swapped; });
        } else {
          walk(decoded, f ? f.key : '', true, swapped => { parts[idx] = JSON.stringify(swapped); });
        }
      } else if (c === 45 || (c >= 48 && c <= 57)) {
        let j = i + 1;
        while (j < s.length && isNumChar(s.charCodeAt(j))) j++;
        const raw = s.slice(i, j), f = stack[stack.length - 1], kind = f ? kindForKey(f.key) : undefined;
        if (kind ? isBigInt(raw) : numbers || /^-?\d{13,}$/.test(raw)) {
          parts.push(s.slice(last, i));
          const idx = parts.length;
          parts.push(raw);
          add(raw, kind, swapped => { if (swapped !== raw) parts[idx] = JSON.stringify(swapped); });
          last = j;
        }
        i = j;
      } else {
        i++;
      }
    }
    if (last < s.length) parts.push(s.slice(last));
    after.push(() => {
      for (const objKeys of objects) {
        // An exact duplicate keeps its name, so the last one still wins as in JSON.parse.
        const distinct = [...new Map(objKeys.map(e => [e.from, e.k]))];
        const names = uniqueKeys(distinct.map(([, k]) => k)), to = new Map(distinct.map(([from], i) => [from, names[i]]));
        for (const e of objKeys) parts[e.idx] = JSON.stringify(to.get(e.from));
      }
      put(parts.join(''));
    });
  };

  const walk = (v: any, key: string, data: boolean, put: (v: any) => void): any => {
    if (typeof v === 'string') {
      const tag = secrets && /^{{([A-Z][A-Z0-9_]{1,63})}}$/.exec(v);
      if (secrets && tag && Object.hasOwn(secrets, tag[1])) return v;
      const kind = data ? kindForKey(key) : undefined;
      const s = normalise(v).trim();
      // JSON inside a string: open it, so escapes like "\nS1234567D" cannot hide a value.
      if (!kind && (s[0] === '{' || s[0] === '[')) {
        try {
          const parsed = JSON.parse(s);
          if (parsed && typeof parsed === 'object') {
            if (/[:[,]\s*-?\d{16,}/.test(s)) { swapJsonTokens(s, put); return v; }
            const box: Any = {}; box.v = walk(parsed, '', true, x => { box.v = x; });
            after.push(() => put(JSON.stringify(box.v)));
            return v;
          }
        } catch { /* not JSON, treat as text */ }
      }
      add(v, kind, put); return v;
    }
    if (typeof v === 'number' && data && Number.isInteger(v) && (numbers || Math.abs(v) >= 1e6)) {
      const kind = Math.abs(v) >= 1e6 ? kindForKey(key) : undefined; if (kind || numbers) add(String(v), kind, s => { if (s !== String(v)) put(s); }); return v;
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
    if (data) {
      const entries: { k: string; v: any }[] = [];
      for (const [k, x] of Object.entries(v)) {
        const e = { k, v: undefined as any };
        entries.push(e);
        add(k, undefined, s => { e.k = s; });
        e.v = walk(x, k, true, y => { e.v = y; });
      }
      after.push(() => {
        const keys = uniqueKeys(entries.map(e => e.k));
        entries.forEach((e, i) => Object.defineProperty(out, keys[i], { value: e.v, enumerable: true, writable: true, configurable: true }));
      });
      return out;
    }
    for (const [k, x] of Object.entries(v)) {
      const def = (value: any) => Object.defineProperty(out, k, { value, enumerable: true, writable: true, configurable: true });
      if (PROTOCOL.has(k) || x === undefined) { def(x); continue; }
      if (k === 'tools') { def(descriptions(x, add)); continue; }
      def(walk(x, k, (k === 'input' && v.type === 'tool_use') || k === 'metadata', def));
    }
    return out;
  };
  const swap = (extra?: Span[][]) => { vault.swapAll(texts, kinds, extra).forEach((s, i) => set[i](s)); after.forEach(f => f()); };
  return { add, walk, swap, swapWith: async (find: Finder) => swap(await findAll(find, texts, secrets && /\{\{[A-Z][A-Z0-9_]{1,63}\}\}/g)) };
}
/** The same as `swapRequest`, plus whatever the caller's own finder spots. */
export async function swapRequestWith(find: Finder, body: Any, vault: Vault, allowFiles = false, secrets?: Secrets): Promise<Any> {
  const { walk, swapWith } = collector(vault, allowFiles, secrets, true), copy = walk(body, '', false, () => {});
  await swapWith(find);
  return copy;
}
/** Copy a request, swap every string in it, and return the copy. The caller's object is untouched. */
export function swapRequest(body: Any, vault: Vault, allowFiles = false, secrets?: Secrets): Any {
  const { walk, swap } = collector(vault, allowFiles, secrets), copy = walk(body, '', false, () => {});
  swap();
  return copy;
}
/** Tool schemas must stay valid, so only their descriptions are swapped. */
export function descriptions(v: any, add: Add): any {
  if (Array.isArray(v)) return v.map(x => descriptions(x, add));
  if (!v || typeof v !== 'object') return v;
  const out: Any = {};
  for (const [k, x] of Object.entries(v)) {
    if (k === 'description' && typeof x === 'string') { out[k] = x; add(x, undefined, s => { out[k] = s; }); }
    else out[k] = descriptions(x, add);
  }
  return out;
}

export class Tools {
  used: { name: string; restored: boolean }[] = [];
  secrets: SecretUse[] = [];
  constructor(private vault: Vault, private rule: GuardOptions['allowTools'], private policy?: ReturnType<typeof secretPolicy>) {}
  get audit() { return { tools: this.used, ...(this.secrets.length && { secrets: this.secrets }) }; }
  allowed(name: string): true | string[] | false {
    const r = this.rule; if (!r) return false;
    if (Array.isArray(r)) return r.includes(name);
    return Object.hasOwn(r, name) ? r[name] : false;
  }
  args(name: string, input: any, record = true, audit = this.secrets): any {
    const a = this.allowed(name);
    if (record) this.used.push({ name, restored: !!a });
    if (a === true) input = this.vault.restoreDeep(input);
    else if (a && input && typeof input === 'object')
      input = Object.fromEntries(Object.entries(input).map(([k, v]) => [k, a.includes(k) ? this.vault.restoreDeep(v) : v]));
    return this.policy ? this.policy.fill(name, input, audit) : input;
  }
  json(name: string, s: string, record = true, audit = this.secrets): string {
    let v; try { v = JSON.parse(s); } catch { if (record) this.used.push({ name, restored: false }); return s; }
    const start = audit.length, r = this.args(name, v, record, audit);
    return this.allowed(name) || audit.slice(start).some(x => x.filled) ? JSON.stringify(r) : s;
  }
}

function restoreReply(api: string, r: any, vault: Vault, tools: Tools): any {
  const parts = new ReplyParts(vault);
  const text = (s: any) => typeof s === 'string' ? vault.restore(s, isJson(s)) : s;
  if (api === 'chat.completions') for (const c of r?.choices ?? []) {
    const m = c.message; if (!m) continue;
    m.content = text(m.content); if (m.refusal) m.refusal = text(m.refusal);
    for (const t of m.tool_calls ?? []) {
      if (t.function) t.function.arguments = tools.json(t.function.name, t.function.arguments);
      else if (t.custom) tools.used.push({ name: t.custom.name, restored: false });
    }
  } else if (api === 'messages') for (const b of r?.content ?? []) {
    if (b.type === 'text') b.text = parts.restore(b.text);
    else if (b.type === 'tool_use') b.input = tools.args(b.name, b.input);
  } else for (const o of r?.output ?? []) {
    if (o.type === 'message') for (const c of o.content ?? []) if (c.type === 'output_text') c.text = parts.restore(c.text);
    if (o.type === 'function_call') o.arguments = tools.json(o.name, o.arguments);
  }
  if (api === 'responses' && typeof r?.output_text === 'string')
    r.output_text = (r.output ?? []).flatMap((o: any) => o.type === 'message' ? o.content : []).filter((c: any) => c.type === 'output_text').map((c: any) => c.text).join('');
  return r;
}

/** SDKs end an aborted stream normally, so held text must be dropped rather than flushed. */
const aborted = (src: any): boolean => !!src?.controller?.signal?.aborted;

async function* streamChat(src: AsyncIterable<any>, vault: Vault, tools: Tools, tick: () => void) {
  const st = new Map<number, { text: StreamRestorer; refusal: StreamRestorer; calls: Map<number, { name: string; args: string }> }>();
  const finish = (s: ReturnType<typeof get>) => {
    const d: Any = {}; const rest = s.text.flush(); if (rest) d.content = rest;
    const ref = s.refusal.flush(); if (ref) d.refusal = ref;
    if (s.calls.size) d.tool_calls = [...s.calls].map(([index, c]) => ({ index, function: { arguments: tools.json(c.name, c.args) } }));
    s.calls.clear(); return d;
  };
  const get = (i: number) => st.get(i) ?? st.set(i, { text: new StreamRestorer(vault), refusal: new StreamRestorer(vault), calls: new Map() }).get(i)!;
  let last: any;
  for await (const ch of src) {
    tick(); last = ch;
    for (const c of ch.choices ?? []) {
      const s = get(c.index), d = c.delta ?? (c.delta = {});
      if (typeof d.content === 'string') d.content = s.text.push(d.content);
      if (typeof d.refusal === 'string') d.refusal = s.refusal.push(d.refusal);
      for (const t of d.tool_calls ?? []) if (t.function) {
        const k = s.calls.get(t.index) ?? s.calls.set(t.index, { name: '', args: '' }).get(t.index)!;
        if (t.function.name) k.name += t.function.name;
        k.args += t.function.arguments ?? ''; t.function.arguments = '';
      }
      if (c.finish_reason) {
        const f = finish(s);
        if (f.content) d.content = (d.content ?? '') + f.content;
        if (f.refusal) d.refusal = (d.refusal ?? '') + f.refusal;
        if (f.tool_calls) d.tool_calls = [...(d.tool_calls ?? []), ...f.tool_calls];
      }
    }
    yield ch;
  }
  // The provider ended without a finish reason: hand over what is still held.
  if (aborted(src)) return;
  for (const [index, s] of st) { const delta = finish(s); if (Object.keys(delta).length) { tick(); yield { ...last, choices: [{ index, delta, finish_reason: null }] }; } }
}
async function* streamMessages(src: AsyncIterable<any>, vault: Vault, tools: Tools, tick: () => void) {
  const parts = new ReplyParts(vault);
  const st = new Map<number, { text?: StreamRestorer; tool?: { name: string; args: string } }>();
  function* flush(index: number) {
    const s = st.get(index); if (!s) return;
    st.delete(index); tick();
    const rest = s.text?.flush();
    if (rest) yield { type: 'content_block_delta', index, delta: { type: 'text_delta', text: rest } };
    if (s.tool) yield { type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: tools.json(s.tool.name, s.tool.args || '{}') } };
  }
  for await (const e of src) {
    tick();
    if (e.type === 'content_block_start') {
      const b = e.content_block;
      if (b.type === 'text') { const text = new StreamRestorer(vault, parts); st.set(e.index, { text }); if (b.text) b.text = text.push(b.text); }
      else if (b.type === 'tool_use') st.set(e.index, { tool: { name: b.name, args: '' } });
    } else if (e.type === 'content_block_delta') {
      const s = st.get(e.index);
      if (e.delta.type === 'text_delta' && s?.text) { e.delta.text = s.text.push(e.delta.text); if (!e.delta.text) continue; }
      else if (e.delta.type === 'input_json_delta' && s?.tool) { s.tool.args += e.delta.partial_json; continue; }
    } else if (e.type === 'content_block_stop') {
      yield* flush(e.index);
    } else if (e.type === 'message_stop') {
      for (const index of [...st.keys()]) yield* flush(index);
    }
    yield e;
  }
  if (aborted(src)) return;
  for (const index of [...st.keys()]) yield* flush(index);
}

class GuardedPromise<T = any> extends Promise<T> {
  constructor(private work: Promise<{ data: T; meta?: Any }>, private rawResp?: () => Promise<never>) {
    super(resolve => resolve(undefined as T));
  }
  private val() { return this.work.then(r => r.data); }
  override then<R1 = T, R2 = never>(onfulfilled?: ((v: T) => R1 | PromiseLike<R1>) | null, onrejected?: ((e: any) => R2 | PromiseLike<R2>) | null) {
    return this.val().then(onfulfilled, onrejected);
  }
  override catch<R = never>(onrejected?: ((e: any) => R | PromiseLike<R>) | null) {
    return this.val().catch(onrejected);
  }
  override finally(onfinally?: (() => void) | null) {
    return this.val().finally(onfinally);
  }
  withResponse(): Promise<Any> {
    return this.work.then(r => r.meta ? { ...r.meta, data: r.data } : Promise.reject(new GuardError('withResponse() is not available on this client', 'NOT_COVERED')));
  }
  asResponse(): Promise<never> {
    this.work.catch(() => {});
    return this.rawResp ? this.rawResp() : Promise.reject(new GuardError('asResponse() is not covered because a raw response cannot be restored', 'NOT_COVERED'));
  }
}

function wrapStream(api: string, r: any, vault: Vault, tools: Tools, tick: () => void, done: () => void) {
  let started = false, finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    try { done(); } finally { vault.clear(); }
  };
  const iter = () => {
    if (started) return (async function* () { throw new GuardError('cannot iterate over a consumed stream', 'STREAM_CONSUMED'); })();
    started = true;
    const gen = (async function* () {
      try { yield* (api === 'messages' ? streamMessages : streamChat)(r, vault, tools, tick); }
      finally { finish(); }
    })();
    const ret = gen.return.bind(gen);
    gen.return = async (v?: any) => { try { return await ret(v); } finally { finish(); } };
    return gen;
  };
  const Ctor = r?.constructor;
  if (typeof Ctor === 'function' && Ctor !== Object && typeof r.iterator === 'function' && typeof Ctor.prototype?.tee === 'function') return new Ctor(iter, r.controller);
  return { controller: r?.controller, [Symbol.asyncIterator]: iter };
}

function addHint(api: string, b: Any, hint: string): void {
  if (api === 'chat.completions') b.messages = [{ role: 'system', content: hint }, ...(b.messages ?? [])];
  else if (api === 'messages') b.system = Array.isArray(b.system) ? [...b.system, { type: 'text', text: hint }] : b.system ? `${b.system}\n\n${hint}` : hint;
  else b.instructions = b.instructions ? `${b.instructions}\n\n${hint}` : hint;
}

/** The log, kill switch and approved-provider checks that every kind of client shares. */
export function gate(opts: GuardOptions) {
  const policy = secretPolicy(opts.secrets);
  const message = policy.scrub([HINT, policy.hint].filter(Boolean).join(' '));
  const hint = (vault: Vault) => opts.hint !== false && (vault.size || policy.active) ? message : '';
  const write = (e: Omit<LogEntry, 'time'>) => {
    try { opts.log?.(policy.scrub({ time: new Date().toISOString(), ...e })); }
    catch (cause) { throw new GuardError(`log failed, so the call was stopped: ${(cause as Error)?.message}`, 'LOG_FAILED'); }
  };
  const check = (api: string, model: string | undefined, h: string) => {
    const base = { id: globalThis.crypto.randomUUID(), api, host: h, ...(model !== undefined && { model }) };
    const block = (message: string, code: string): never => { write({ ...base, event: 'blocked', reason: code }); throw new GuardError(message, code); };
    const tick = () => { if (opts.killSwitch?.reason) block(`AI calls are switched off: ${opts.killSwitch.reason}`, 'KILLED'); };
    tick();
    if (opts.allowHosts && !opts.allowHosts.includes(h)) block(`"${h || 'unknown host'}" is not an approved AI provider`, 'HOST_NOT_ALLOWED');
    return { base, block, tick };
  };
  return { write, check, policy, hint };
}

/** Wrap an OpenAI or Anthropic client. Use the result exactly like the original. */
export function guard<T extends object>(client: T, opts: GuardOptions = {}): T {
  const hostOf = (c: any) => { try { return new URL(c.baseURL).host; } catch { return ''; } };
  const { write, check, policy, hint } = gate(opts);
  /** The SDKs let these take the place of what was checked. */
  const moved = (o: any) => o?.path || o?.defaultBaseURL || o?.baseURL;
  const replaced = (o: any) => moved(o) || o?.body || o?.query || o?.fetchOptions?.body || (client as Any).fetchOptions?.body;
  const run = (api: string, call: (b: Any, o: any) => any, body: Any, ropts: any) => {
    if (opts.watch) {
      try {
        const { base, block } = check(api, body?.model, hostOf(client));
        if (opts.allowHosts && moved(ropts)) block('request options cannot change the address', 'UNCHECKED_OPTIONS');
        const vault = new Vault(opts);
        let found: Partial<LogEntry>;
        try { swapRequest(body, vault); found = { hidden: vault.counts(), why: vault.reasons() }; }
        catch (e) { found = { reason: (e as GuardError)?.code ?? 'CHECK_FAILED' }; }
        finally { vault.clear(); }
        write({ ...base, event: 'request', watch: true, ...found });
        return call(body, ropts);
      } catch (e) {
        const rej = Promise.reject(e);
        return new GuardedPromise(rej, () => rej);
      }
    }
    if (ropts) ropts = { ...ropts };
    const work = (async () => {
      const at = Date.now(), { base, block, tick } = check(api, body?.model, hostOf(client));
      const vault = new Vault(opts);
      let handedOff = false;
      try {
        if (replaced(ropts)) block('request options cannot replace the body, query or address', 'UNCHECKED_OPTIONS');
        if (body?.previous_response_id || body?.conversation) block('server-side conversations are not supported: send the full history instead', 'SERVER_STATE');
        if (body?.stream && api === 'responses') block('streaming the Responses API is not supported yet', 'UNSUPPORTED');
        let safe: Any;
        const input = policy.scrub(body);
        try { safe = opts.find ? await swapRequestWith(opts.find, input, vault, opts.allowFiles, opts.secrets) : swapRequest(input, vault, opts.allowFiles, opts.secrets); }
        catch (e) { if (e instanceof GuardError) write({ ...base, event: 'blocked', reason: e.code }); throw e; }
        const message = hint(vault);
        if (message) addHint(api, safe, message);
        write({ ...base, event: 'request', hidden: vault.counts(), why: vault.reasons(), ...(opts.logBodies && { body: structuredClone(safe) }) });
        const tools = new Tools(vault, opts.allowTools, policy);
        const done = (body?: unknown) => write({ ...base, event: 'response', ms: Date.now() - at, ...tools.audit, ...(opts.logBodies && body !== undefined && { body }) });
        // A slow finder leaves time for the switch, the address or the client to change.
        if (opts.find) { check(api, body?.model, hostOf(client)); if (replaced(ropts)) block('request options cannot replace the body, query or address', 'UNCHECKED_OPTIONS'); }
        let r, wr;
        try {
          const raw = call(safe, ropts);
          if (typeof raw?.withResponse === 'function') { wr = await raw.withResponse(); r = wr.data; }
          else r = await raw;
        } catch (e) { write({ ...base, event: 'error', ms: Date.now() - at, reason: (e as Error)?.name }); throw e; }
        tick();
        if (!body?.stream) {
          const seen = opts.logBodies ? structuredClone(JSON.parse(JSON.stringify(r))) : undefined;
          restoreReply(api, r, vault, tools); done(seen);
          return { data: r, meta: wr };
        }
        const stream = wrapStream(api, r, vault, tools, tick, done);
        handedOff = true;
        // The live body would bypass restoring, the kill switch and the log.
        const { status, statusText, headers } = wr?.response ?? {};
        return { data: stream, meta: wr && { ...wr, response: new Response(null, { status, statusText, headers }) } };
      } finally {
        if (!handedOff) vault.clear();
      }
    })();
    return new GuardedPromise(work);
  };

  const COVERED: Record<string, string> = { 'chat.completions.create': 'chat.completions', 'messages.create': 'messages', 'responses.create': 'responses' };
  const ctor = Object.getPrototypeOf(client)?.constructor;
  const wrap = (obj: any, path: string): any => new Proxy(obj, {
    get(target, prop) {
      const v = Reflect.get(target, prop, target);
      if (typeof prop === 'symbol' || prop === 'constructor' || prop === 'toJSON' || prop === 'then') return v;
      const p = path ? `${path}.${prop}` : prop;
      if (typeof v === 'function') {
        const api = COVERED[p];
        if (api) return (b: Any, o?: any) => run(api, (x, y) => v.call(target, x, y), b, o);
        if (opts.allowUnguarded || opts.watch) return (...args: any[]) => {
          // The SDK sends absolute URLs as they are, ignoring baseURL.
          const url = p.includes('.') ? undefined : typeof args[0] === 'string' ? args[0] : args[0]?.path;
          check(p, undefined, /^[a-z][a-z\d+.-]*:/i.test(url ?? '') ? hostOf({ baseURL: url }) : hostOf(client));
          const res = v.apply(target, args);
          if (res && typeof res === 'object' && typeof ctor === 'function' && ctor !== Object && res instanceof ctor) {
            check(p, undefined, hostOf(res));
            return guard(res, opts);
          }
          return res;
        };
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
