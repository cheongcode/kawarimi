// Shared by the home page and the live demo.
const $ = id => document.getElementById(id), { Vault, guard } = kawarimi, TAG = /\[[A-Z]+_\d+(?:_[A-Z]+)?\]/g;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches, wait = ms => new Promise(r => setTimeout(r, ms));
// Everything typed by a visitor goes in as text, never as HTML.
const make = (tag, text = '', cls = '') => { const e = document.createElement(tag); e.textContent = text; if (cls) e.className = cls; return e; };
const fill = (el, nodes) => { const f = document.createDocumentFragment(); for (const n of nodes) f.append(n); el.replaceChildren(f); };
/** Text with every match of `re` wrapped in an element. */
const marked = (text, re, tag = 'span', cls = 'tag') => { const out = []; let last = 0; for (const m of text.matchAll(re)) { out.push(text.slice(last, m.index), make(tag, m[0], cls)); last = m.index + m[0].length; } return [...out, text.slice(last)]; };
const chips = (box, names, pick) => { const all = names.map((n, i) => { const b = make('button', n); b.onclick = () => { all.forEach(x => x.setAttribute('aria-pressed', x === b)); pick(i); }; return b; }); box.append(...all); all[0].click(); };
async function copyText(b, text) { const was = b.textContent; try { await navigator.clipboard.writeText(text); b.textContent = 'Copied'; } catch { const all = make('textarea', text); document.body.append(all); all.select(); b.textContent = document.execCommand('copy') ? 'Copied' : 'Could not copy'; all.remove(); } setTimeout(() => { b.textContent = was; }, 1800); }
/** The table of what was hidden and why. */
function showFound(vault, safe) {
  const tags = (safe.match(TAG) ?? []).filter(t => !t.startsWith('[LITERAL')), rows = new Map(vault.findings().map((f, i) => [f.value, [tags[i], f.why]]));
  fill($('found'), [...rows].slice(0, 200).map(([value, [tag, why]]) => { const tr = make('tr'), td = make('td'); td.append(make('span', tag, 'tag')); tr.append(make('td', value), td, make('td', why)); return tr; }));
  document.querySelector('.found').hidden = !rows.size; $('none').hidden = !!rows.size;
  return rows.size;
}

// "This was missed": only the shape of the detail and a few masked words leave the page, and only when the visitor presses submit on GitHub.
// Every character becomes one of a fixed few, so nothing original can remain.
const shape = s => [...s].map(c => /\s/.test(c) ? ' ' : /\p{Lu}/u.test(c) ? 'X' : /\p{Script=Han}/u.test(c) ? '字' : /\p{L}/u.test(c) ? 'x' : /\p{N}/u.test(c) ? '0' : /\p{M}/u.test(c) ? '' : '#').join('');
// Detection just failed on this message, so it is not trusted here. Only words that announce a detail stay readable. Even an everyday word can be part of a password.
const SAFE_WORDS = new Set('account address bank call called cc code contact customer email from hp ic id is key mobile my name nric number password phone pin to token'.split(' '));
const context = s => s.split(/(\s+)/).map(w => SAFE_WORDS.has(w.toLowerCase()) ? w.toLowerCase() : shape(w)).join('');
let chosen = null;
document.addEventListener('selectionchange', () => { const m = $('msg'); if (document.activeElement === m && m.selectionEnd > m.selectionStart) chosen = [m.selectionStart, m.selectionEnd]; });
function report() {
  const text = $('msg').value, help = $('missHelp');
  if (!chosen || !text.slice(...chosen).trim() || text.slice(...chosen).length > 80) { help.textContent = 'First select the missed detail in the message box, up to 80 characters. Then press this again.'; $('msg').focus(); return; }
  const [a, b] = chosen, words = (s, n) => n < 0 ? s.split(/\s+/).slice(n).join(' ') : s.split(/\s+/).slice(0, n).join(' ');
  const around = `${context(words(text.slice(0, a), -4))}<<${shape(text.slice(a, b))}>>${context(words(text.slice(b), 4))}`, lower = !/\p{Lu}/u.test(text.slice(a, b));
  const body = `**What was missed** (masked, between << and >>)\n\n${around}\n\n**What kind of detail is it?** For example a name, ID or address:\n\n\n**Typed in lower case:** ${lower ? 'yes' : 'no'}\n**Version:** 0.6.0\n\nPlease do not add real personal details.`;
  $('reportText').textContent = body; $('reportGo').href = `https://github.com/cheongcode/kawarimi/issues/new?title=${encodeURIComponent('Missed detail')}&body=${encodeURIComponent(body)}`;
  $('report').hidden = false; help.textContent = '';
}
$('missed').onclick = report; $('reportNo').onclick = () => { $('report').hidden = true; $('reportGo').removeAttribute('href'); }; $('reportGo').onclick = () => { $('report').hidden = true; };
$('msg').addEventListener('input', () => { chosen = null; $('report').hidden = true; });
