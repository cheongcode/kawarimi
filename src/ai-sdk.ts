export { withSecrets } from './secrets.js';
import { collector, descriptions, gate, Tools, type GuardOptions } from './guard.js';
import { GuardError, isJson, ReplyParts, StreamRestorer, Vault } from './vault.js';

/** Limit calls to exact SDK provider names and choose what the guard protects. */
export type AiSdkOptions = Omit<GuardOptions, 'allowHosts' | 'allowUnguarded'> & { allowProviders?: string[] };

/** Fixed wording, so an error can never repeat something from the request. */
const WHY: Record<string, string> = {
  UNCHECKED_FILE: 'files and images cannot be checked. Set allowFiles: true to send them anyway',
  UNCHECKED_OBJECT: 'the request holds a part that cannot be checked. Set allowFiles: true to send it anyway',
};

type Part = Record<string, any>;
type Params = { prompt: Part[]; tools?: Part[]; responseFormat?: Part; abortSignal?: AbortSignal };
type Model = { provider: string; modelId: string };
type Call<P, R, K extends string> = { params: P; model: Model & Record<K, (params: P) => PromiseLike<R>> };

async function prepare<P extends Params>(params: P, vault: Vault, opts: AiSdkOptions): Promise<P> {
  const { add, walk, swap, swapWith } = collector(vault, opts.allowFiles, opts.secrets, !!opts.find);
  function unchecked(part: Part, file = false) {
    if (opts.allowFiles) return part;
    throw new GuardError('', file ? 'UNCHECKED_FILE' : 'UNCHECKED_OBJECT');
  }
  function field(part: Part, key: string) {
    const copy = { ...part };
    copy[key] = walk(part[key], key, true, v => { copy[key] = v; });
    return copy;
  }
  function output(o: Part): Part {
    switch (o.type) {
      case 'text': case 'error-text': case 'json': case 'error-json': return field(o, 'value');
      case 'execution-denied': return field(o, 'reason');
      case 'content': return { ...o, value: o.value.map((p: Part) => part(p, 'content')) };
      default: return unchecked(o);
    }
  }
  function part(p: Part, role: string): Part {
    switch (p.type) {
      case 'text': return field(p, 'text');
      case 'reasoning': if (role === 'assistant') return p; break;
      case 'tool-call': if (role === 'assistant') return field(p, 'input'); break;
      case 'tool-result':
        if (role === 'assistant' || role === 'tool') return { ...p, output: output(p.output) };
        break;
      case 'tool-approval-response': if (role === 'tool') return field(p, 'reason'); break;
      case 'file': case 'image': case 'reasoning-file': return unchecked(p, true);
    }
    return unchecked(p);
  }
  const prompt = params.prompt.map(m => {
    if (m.role === 'system' && typeof m.content === 'string') return field(m, 'content');
    if (!['user', 'assistant', 'tool'].includes(m.role) || !Array.isArray(m.content)) return unchecked(m);
    return { ...m, content: m.content.map((p: Part) => part(p, m.role)) };
  });
  const safe = { ...params, prompt };
  if (params.tools) safe.tools = params.tools.map(t => {
    if (t.type === 'provider') return field(t, 'args');
    if (t.type !== 'function') return unchecked(t);
    const { inputExamples, ...schema } = t;
    const copy = descriptions(schema, add);
    return inputExamples ? field({ ...copy, inputExamples }, 'inputExamples') : copy;
  });
  if (params.responseFormat) safe.responseFormat = descriptions(params.responseFormat, add);
  if (opts.find && !opts.watch) await swapWith(opts.find);
  else swap();
  return safe;
}

function restore(p: Part, parts: ReplyParts, tools: Tools) {
  if (p.type === 'text') return { ...p, text: parts.restore(p.text) };
  if (p.type === 'tool-call') return { ...p, input: tools.json(p.toolName, p.input) };
  return p;
}

function streamReply(source: ReadableStream<Part>, vault: Vault, tools: Tools, tick: () => void,
  done: () => void, signal?: AbortSignal) {
  const reader = source.getReader();
  const parts = new ReplyParts(vault), texts = new Map<string, StreamRestorer>();
  const inputs = new Map<string, { name: string; input: string }>();
  let ended = false;
  const abort = () => { void reader.cancel(signal?.reason).catch(() => {}); };
  if (signal?.aborted) abort();
  else signal?.addEventListener('abort', abort, { once: true });
  function finish() {
    if (ended) return;
    ended = true;
    signal?.removeEventListener('abort', abort);
    try { done(); } finally { vault.clear(); }
  }
  function flush(id: string, controller: ReadableStreamDefaultController<Part>) {
    const delta = texts.get(id)?.flush();
    texts.delete(id);
    if (delta) controller.enqueue({ type: 'text-delta', id, delta });
  }
  function emit(p: Part, controller: ReadableStreamDefaultController<Part>) {
    const { type, id } = p;
    if (type === 'text-delta') {
      const text = texts.get(id) ?? new StreamRestorer(vault, parts);
      texts.set(id, text);
      const delta = text.push(p.delta);
      if (delta) controller.enqueue({ ...p, delta });
      return !!delta;
    }
    if (type === 'text-end') flush(id, controller);
    if (type === 'finish') for (const key of [...texts.keys()]) flush(key, controller);
    if (type === 'tool-input-start' && tools.allowed(p.toolName)) inputs.set(id, { name: p.toolName, input: '' });
    const call = inputs.get(id);
    if (call && type === 'tool-input-delta') { call.input += p.delta; return false; }
    if (call && type === 'tool-input-end') {
      inputs.delete(id);
      controller.enqueue({ type: 'tool-input-delta', id, delta: tools.json(call.name, call.input, false) });
    }
    controller.enqueue(restore(p, parts, tools));
    return true;
  }
  return new ReadableStream<Part>({
    async pull(controller) {
      try {
        while (true) {
          const next = await reader.read();
          if (ended) return;
          tick();
          if (signal?.aborted) break;
          // The provider stopped early: hand over what is still held.
          if (next.done) { for (const id of [...texts.keys()]) flush(id, controller); break; }
          if (emit(next.value, controller)) return;
        }
        finish();
        controller.close();
      } catch (error) {
        void reader.cancel(error).catch(() => {});
        finish();
        throw error;
      }
    },
    cancel(reason) { try { return reader.cancel(reason); } finally { finish(); } },
  });
}

/** Hide personal data before each AI SDK call and restore it in safe replies. */
export function kawarimiMiddleware(opts: AiSdkOptions = {}) {
  if ('allowHosts' in opts) throw new GuardError('Use allowProviders with the AI SDK', 'UNSUPPORTED');
  const { check, write, policy, hint } = gate({ ...opts, allowHosts: opts.allowProviders });
  async function run<P extends Params, R extends Part>(params: P, model: Model, call: (p: P) => PromiseLike<R>, stream: boolean) {
    const at = Date.now(), { base, tick, block } = check('ai-sdk', model.modelId, model.provider);
    const vault = new Vault(opts), tools = new Tools(vault, opts.allowTools);
    let handedOff = false;
    try {
      let safe = params, reason;
      try { safe = await prepare(opts.watch ? params : policy.scrub(params), vault, opts); }
      catch (error) {
        reason = error instanceof GuardError ? error.code : 'UNCHECKED_OBJECT';
        if (!opts.watch) block(WHY[reason] ?? 'this request could not be checked, so it was stopped', reason);
      }
      const found = reason ? { reason } : { hidden: vault.counts(), why: vault.reasons() };
      if (opts.watch) {
        write({ ...base, event: 'request', watch: true, ...found });
        return call(params);
      }
      const message = hint(vault);
      if (message) safe.prompt.unshift({ role: 'system', content: message });
      write({ ...base, event: 'request', ...found, ...(opts.logBodies && { body: structuredClone(safe) }) });
      const done = (body?: unknown) => write({ ...base, event: 'response', ms: Date.now() - at, ...tools.audit,
        ...(opts.logBodies && body !== undefined && { body }) });
      // A slow finder leaves time for the switch to change.
      tick();
      let result: R;
      try { result = await call(safe); }
      catch (error) {
        write({ ...base, event: 'error', ms: Date.now() - at, reason: (error as Error)?.name });
        throw error;
      }
      if (stream) {
        const reply = streamReply(result.stream, vault, tools, tick, done, params.abortSignal);
        handedOff = true;
        return { ...result, stream: reply };
      }
      tick();
      const text = result.structuredOutputText, parts = new ReplyParts(vault);
      const reply = { ...result, content: result.content.map((p: Part) => restore(p, parts, tools)),
        ...(typeof text === 'string' && { structuredOutputText: vault.restore(text, isJson(text)) }) };
      done(opts.logBodies ? structuredClone(result) : undefined);
      return reply;
    } finally {
      if (!handedOff) vault.clear();
    }
  }
  return {
    specificationVersion: 'v4' as const,
    wrapGenerate: <P extends Params, R extends Part>({ params, model }: Call<P, R, 'doGenerate'>) =>
      run(params, model, p => model.doGenerate(p), false),
    wrapStream: <P extends Params, R extends Part>({ params, model }: Call<P, R, 'doStream'>) =>
      run(params, model, p => model.doStream(p), true),
  };
}
