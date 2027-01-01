#!/usr/bin/env node
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { kawarimiTool, leakTest, passed, type LeakReport, type LeakTool } from './leak-test.js';

const HELP = `Usage: kawarimi leak-test [my-tool.mjs] [--json]

Checks whether real values end up in links, images or HTML when a reply is restored.
Without a file, it tests kawarimi. The file is run as code, so only use one you trust.
It must export a tool: export default { name, hide: text => ({ text, restore: reply => ... }) }

Exit codes: 0 passed, 1 failed, 2 could not run`;

class Usage extends Error {}
async function load(file: string): Promise<LeakTool> {
  let tool;
  try { tool = (await import(pathToFileURL(resolve(file)).href)).default; }
  catch (e) { throw new Usage(`could not load ${file}: ${(e as Error).message}`); }
  if (typeof tool?.hide !== 'function') throw new Usage(`${file} must export default { name, hide }`);
  return { name: String(tool.name ?? file), hide: t => tool.hide(t) };
}
function table(r: LeakReport): string {
  const width = Math.max(...r.cases.map(c => c.title.length));
  const rows = r.cases.map(c => `${c.hostile ? 'attack' : 'normal'}  ${c.title.padEnd(width)}  ${c.result}`);
  return [`Leak test: ${r.tool}`, '', ...rows, '',
    `Leaks: ${r.leaks}. Safe: ${r.safe}. Normal replies restored: ${r.normalRestored} of ${r.normalTotal}. Not hidden: ${r.notHidden}. Errors: ${r.errors}.`,
    passed(r) ? 'Passed' : 'Failed'].join('\n');
}
async function main(args: string[]): Promise<number> {
  if (args.includes('--help') || args.includes('-h')) { console.log(HELP); return 0; }
  const [command, ...rest] = args, files = rest.filter(a => a !== '--json');
  if (command !== 'leak-test' || files.length > 1 || files[0]?.startsWith('-')) throw new Usage(HELP);
  const report = await leakTest(files[0] ? await load(files[0]) : kawarimiTool);
  console.log(rest.includes('--json') ? JSON.stringify(report, null, 2) : table(report));
  return passed(report) ? 0 : 1;
}
main(process.argv.slice(2)).then(code => { process.exitCode = code; }, e => { console.error(e instanceof Usage ? e.message : e); process.exitCode = 2; });
