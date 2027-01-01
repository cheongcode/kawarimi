/** Names that are on no list: capitalised words that are not everyday words, places or products. */
import type { Span } from './detect.js';
import { isListedName, phrasesIn } from './informal.js';
import { isOrdinary } from './ordinary.js';

/** Each part needs its own separator, so no text can be split in more than one way and slow the search. */
const PART = "\\p{Lu}[\\p{Ll}\\p{M}]+(?:(?:['’-]\\p{Lu}?|\\p{Lu})[\\p{Ll}\\p{M}]+){0,3}|\\p{Lu}['’]\\p{Lu}[\\p{Ll}\\p{M}]+|\\p{Lu}\\.";
const LINK = 'de|da|do|dos|das|del|della|di|du|la|le|Ó|Ní|van|von|der|den|ter|ten|bin|binte|al|el|y|e';
const RUN = new RegExp(`(?<![\\p{L}\\p{N}_@/.#-])(?:${PART})(?:[ \\u00a0](?:(?:${LINK})[ \\u00a0]){0,2}(?:${PART})){0,6}(?![\\p{L}\\p{N}_@/])`, 'gu');
const WORD = new RegExp(`(?:${PART})`, 'gu');
/** The same for plain English text, where Unicode classes are not needed and cost several times more. */
const plain = (re: RegExp) => new RegExp(re.source.replace(/\[\\p\{Ll\}\\p\{M\}\]/g, '[a-z]').replace(/\\p\{Lu\}/g, '[A-Z]').replace(/\\p\{L\}/g, 'a-zA-Z').replace(/\\p\{N\}/g, '0-9'), 'g');
const PLAIN_RUN = plain(RUN), PLAIN_WORD = plain(WORD);
/** Words that are followed by, or come just before, a person. */
const BEFORE = /(?:^|[\s,(])(?:dear|hi|hello|hey|thanks|thank you|regards|cheers|sincerely|contact|attn|attention|cc|put|ask|tell|call|meet|email|by|from|for|to|with|and|mr|mrs|ms|miss|dr|prof|sir|herr|frau|señora?|sra?|sr|mme|mlle|monsieur|madame|signora?|pan|pani|senhora?|dhr|mevr|hola|bonjour|hallo|ciao|cześć|customer|client|patient|colleague|manager|user|name|did|does|has|when|that|para|von|für|pour|por|per|voor|dla|till|an)[\s:,.]*$/iu;
/** Everyday words the list may not hold in this form, such as plurals and "Synchronization". */
const FORMED = /(?:tions?|sions?|ments?|ness|ity|ities|ing|ings|ed|ives?|ous|able|ible|isms?|ary|aries|ional|ics?|ized|ised|ical|ly|ware|sets?|ators?|ful|less|ance|ence)$/;
const everyday = (w: string) => { if (/['’]s$/.test(w)) w = w.slice(0, -2); return isOrdinary(w) || FORMED.test(w) && w.length > 5 || w.endsWith('s') && isOrdinary(w.slice(0, -1)); };
const GREETING = /(?:^|[\s,(])(?:dear|hi|hello|hey|hola|bonjour|hallo|ciao|cześć|olá|mr|mrs|ms|miss|dr|herr|frau|señora?|mme|signora?|pani?|senhora?)\.?[\s,]*$/iu;
const SENTENCE_START = /(?:^|[.!?]\s|^\s+)$/, CAMEL = /[a-z]{3}[A-Z]/;
const TITLE = /^(?:Mr|Mrs|Ms|Miss|Dr|Herr|Frau|Pani?|Mme)\.?$/;
/** Words that open a heading or a request, not a name. */
const VERB = /^(?:The|A|An|Add|Use|Update|Fix|Remove|Support|New|My|Our|Your|This|Is|Are|Can|Did|Does|Please)$/;
const AFTER = /^(?:,? (?:said|says|asked|asks|called|calls|will|would|wants|needs|has|had|is|was|sent|wrote|joined|left|approved|signed|requested|reported|confirmed|replied|from)\b|['’]s\b)/;
/** A name is rarely followed by one of these. */
const THING = /^[ -](?:\d|API|SDK|CLI|App|Inc|Ltd|LLC|GmbH|Corp|Co|Cloud|Pro|Plus|Max|Edition|Server|Studio|Framework|Library|Protocol|Museum|Station|Airport|Hotel|University|School|Hospital|River|Lake|Mount|Island|Beach|Park|Bridge|Tower|Street|Road|Avenue|Line|Times|Sands|News|Post|Bank|Airlines|Group|Foundation|Specification|License|Licence|WebSocket|Sandbox|Guardrails|Central|Hotline|Airways|Breakfast|World|Search|Requests?|Blocks?|Batches|Outputs?|Rights|Profiles?|Gateway|Chat)\b/;

/** Companies whose products are written like a first name and a surname. */
const MAKER = /^(?:Amazon|Google|Microsoft|Apple|Meta|Claude|Anthropic|OpenAI|Vercel|Azure|Adobe|Oracle|Samsung|Sony|Nvidia|Intel)$/;

export function strangers(t: string, out: Span[], places = phrasesIn(t)): void {
  // Most names are already found by now. Those need no second look.
  let hidden: Uint8Array | undefined;
  const found = (from: number, to: number) => {
    if (!hidden) { hidden = new Uint8Array(t.length); for (const s of out) hidden.fill(1, s.start, s.end); }
    return hidden.subarray(from, to).indexOf(0) < 0;
  };
  let place = 0;
  const ascii = !/[^\x00-\x7f]/.test(t), word = ascii ? PLAIN_WORD : WORD;
  const run = ascii ? PLAIN_RUN : RUN;
  run.lastIndex = 0;
  for (let m; (m = run.exec(t)); ) {
    // One capitalised word, as at the start of every sentence, is only a name after a greeting or title.
    if (!m[0].includes(' ') && !m[0].includes('\u00a0') && !GREETING.test(t.slice(Math.max(0, m.index - 24), m.index))) continue;
    if (found(m.index, m.index + m[0].length)) continue;
    const parts = [...m[0].matchAll(word)].map(w => ({ a: m.index + w.index, b: m.index + w.index + w[0].length, w: w[0], initial: w[0].length === 2 && w[0][1] === '.' }));
    const odd = parts.map(p => p.initial || isListedName(p.w) || !everyday(p.w));
    // Keep the stretch from the first to the last word that is not ordinary.
    // "Rose Gold" is two words that can be names. At least one must be on no everyday list.
    if (!parts.some((p, i) => odd[i] && !p.initial && !everyday(p.w))) continue;
    const from = odd.indexOf(true), to = odd.lastIndexOf(true);
    if (from < 0 || MAKER.test(parts[0].w)) continue;
    const kept = parts.slice(from, to + 1), real = kept.filter((p, i) => !p.initial && odd[from + i]).length;
    let start = kept[0].a, end = kept[kept.length - 1].b;
    const before = t.slice(Math.max(0, start - 24), start), after = t.slice(end, end + 24);
    if (THING.test(after) || THING.test(' ' + kept[kept.length - 1].w) || !real) continue;
    const known = places();
    while (place < known.length && known[place][1] <= m.index) place++;
    if (place < known.length && known[place][0] < end && known[place][1] > start) continue;
    // In the middle of a sentence capitals are deliberate, so the whole run is one name.
    if (parts.length > 2 && parts.length < 5 && !odd[0] && !VERB.test(parts[0].w) && SENTENCE_START.test(t.slice(Math.max(0, parts[0].a - 3), parts[0].a)) && !parts.some(p => CAMEL.test(p.w))) { out.push({ start: parts[1].a, end: parts[parts.length - 1].b, kind: 'PERSON', why: 'capitalised words that are not everyday words' }); continue; }
    const whole = parts.length > 1 && parts.length < 5 && !VERB.test(parts[0].w) && /(?:[\p{Ll},]\s|")$/u.test(t.slice(Math.max(0, parts[0].a - 2), parts[0].a)) && !/\b(?:the|a|an|in|at|on|of|near|use|using|via|our|your|new)\s$/i.test(t.slice(Math.max(0, parts[0].a - 8), parts[0].a)) && !parts.some(p => CAMEL.test(p.w));
    if (whole) { start = parts[parts.length > 2 && TITLE.test(parts[0].w) ? 1 : 0].a; end = parts[parts.length - 1].b; }
    else if (kept.length < 2) {
      // One odd word. Its neighbour may be an ordinary word used as a surname, as in "Rory Ferry".
      const next = parts[to + 1], prev = from > 0 ? parts[from - 1] : undefined, cue = BEFORE.test(before) || AFTER.test(next ? t.slice(next.b, next.b + 24) : after);
      if (next && cue) end = next.b;
      else if (!GREETING.test(before)) {
        if (!(prev && BEFORE.test(t.slice(Math.max(0, prev.a - 24), prev.a)))) continue;
        start = prev.a;
      }
    } else if (real < kept.length - kept.filter(p => p.initial).length && kept.length > 3) continue;
    if (t[end - 1] === '.') end--;
    out.push({ start, end, kind: 'PERSON', why: 'capitalised words that are not everyday words' });
  }
}
