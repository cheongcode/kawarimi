<p align="center">
  <a href="https://kawarimi.vercel.app"><img src="https://raw.githubusercontent.com/cheongcode/kawarimi/main/docs/banner.png" alt="Kawarimi no jutsu in Japanese, built from rows of customer records that turn into red tags" width="100%"></a>
</p>

<h1 align="center">kawarimi</h1>

<p align="center"><b>The AI gets a decoy. Your customer stays home.</b><br>
Hides personal data and secrets from AI calls, then puts them back only where it is safe.</p>

<p align="center">
  <a href="https://www.npmjs.com/package/kawarimi"><img src="https://img.shields.io/npm/v/kawarimi?style=flat-square&color=e0321a&labelColor=0c0c0d" alt="npm version"></a>
  <a href="https://github.com/cheongcode/kawarimi/actions"><img src="https://img.shields.io/github/actions/workflow/status/cheongcode/kawarimi/test.yml?branch=main&style=flat-square&label=tests&labelColor=0c0c0d" alt="Test status"></a>
  <img src="https://img.shields.io/badge/dependencies-0-e0321a?style=flat-square&labelColor=0c0c0d" alt="No dependencies">
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-MIT-e0321a?style=flat-square&labelColor=0c0c0d" alt="MIT licence"></a>
</p>

<p align="center">
  <a href="https://kawarimi.vercel.app/live"><b>Live demo</b></a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#what-do-you-want-to-do">Features</a> ·
  <a href="#how-much-it-catches">Accuracy</a> ·
  <a href="#roadmap">Roadmap</a>
</p>

```
You send       Tan Mei Ling, S1234567D, owes $500
The AI sees    [PERSON_01], [NRIC_01], owes $500
You get back   Tan Mei Ling, S1234567D, owes $500
```

*Kawarimi no jutsu* is the ninja trick of leaving something else in your place. One wrapper around the client you already use does the same for your data.

- **Best in Singapore, works worldwide.** NRIC, FIN, UEN, HDB addresses and names typed in lower case, plus IDs, bank accounts, phones and addresses from many other countries.
- **Safe on the way back.** Real values never return inside links or images, where an attacker could read them.
- **Fast and small.** About 0.5 ms for 5,000 characters. No model to download, no server, no account.

> [!IMPORTANT]
> **This will not catch everything.** kawarimi is a lightweight package that covers most everyday cases. On messages it had never seen, it fully hid 89% of the details. Test it on your own text, tell it the names you know with `terms`, and keep your other controls.

[![The live demo: your text on the left, what the AI gets on the right](https://raw.githubusercontent.com/cheongcode/kawarimi/main/docs/live.png)](https://kawarimi.vercel.app/live)

## Quick start

```
npm install kawarimi
```

```ts
import OpenAI from 'openai';
import { guard } from 'kawarimi';

const ai = guard(new OpenAI());
// Use `ai` as normal.
```

`guard(new Anthropic())` works the same way. For production, add limits, a log and an off switch:

```ts
import OpenAI from 'openai';
import { guard, KillSwitch } from 'kawarimi';
import { fileLog } from 'kawarimi/node';

const killSwitch = new KillSwitch();

const ai = guard(new OpenAI(), {
  allowHosts: ['api.openai.com'],          // refuse any other provider
  allowTools: { send_email: ['to'] },      // only this argument gets real data
  terms: { PERSON: ['Allie', 'Bravo'] },   // names you already know
  log: fileLog('./audit.jsonl'),
  killSwitch,                              // killSwitch.stop('incident') blocks every call
});
```

## Which AI models it works with

| | How |
|---|---|
| OpenAI | `guard(new OpenAI())` |
| Claude | `guard(new Anthropic())` |
| Gemini, Mistral, DeepSeek, Groq, OpenRouter | The OpenAI client, pointed at their OpenAI-style address |
| Models on your own computer | The same, for example with Ollama |
| Language models in the Vercel AI SDK 7 | `kawarimiMiddleware()` |

```ts
const gemini = guard(
  new OpenAI({ apiKey, baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai/' }),
  { allowHosts: ['generativelanguage.googleapis.com'] },   // for Ollama: 'localhost:11434'
);
```

The OpenAI-style addresses are tested with pretend replies, not the live services, so try yours first.

<details>
<summary><b>With the Vercel AI SDK</b></summary>

```ts
import { generateText, wrapLanguageModel } from 'ai';
import { kawarimiMiddleware } from 'kawarimi/ai-sdk';

const model = wrapLanguageModel({
  model: yourModel,
  middleware: kawarimiMiddleware({ allowTools: { send_email: ['to'] } }),
});
```

`generateText`, `streamText`, structured output and tools work as usual. Use `allowProviders` here instead of `allowHosts`.

</details>

<details>
<summary><b>Which calls are covered</b></summary>

| Covered | Not covered yet (blocked by default) |
|---|---|
| OpenAI `chat.completions.create`, with streaming | Responses API streaming |
| OpenAI `responses.create`, without streaming | `.stream()`, `.parse()` and `.asResponse()`, embeddings |
| Anthropic `messages.create`, with streaming | Images, PDFs and other files |

</details>

## What do you want to do?

| I want to | Use |
|---|---|
| Check what would be hidden, without changing anything | [`watch`, `explain`](#check-it-first) |
| Give an AI a whole customer list | [`hideCsv`](#hide-a-whole-list) |
| Let an AI call an API without seeing the key | [`secrets`](#let-the-ai-use-an-api-key-it-never-sees) |
| Catch my own staff IDs, or add a small AI model | [`find`](#catch-more-with-your-own-finder) |
| Make another redaction tool safer | [`safeRestore`](#use-it-with-another-redaction-tool) |
| Fail the build when something leaks | [`npx kawarimi leak-test`](#test-for-leaks) |

### Check it first

`watch: true` only reports. **Real data is still sent to the AI**, so use it to check the results first, not as protection.

```ts
const ai = guard(new OpenAI(), { watch: true, log: e => console.log(e.hidden, e.why) });
```

```ts
import { explain } from 'kawarimi';

explain('Call John Tan at 9123 4567');
// value "John Tan", kind "PERSON", why "known name" ...

guard(client, { ignore: ['Orchard Capital Pte Ltd'] });   // never swap this
```

`explain` returns real values, so do not log its result.

### Hide a whole list

Detection can miss an unusual name. `hideCsv` does not guess: every cell becomes a decoy unless you keep its column.

```ts
import { hideCsv } from 'kawarimi';

const list = hideCsv(csv, { keep: ['amount', 'status'] });

list.csv;                  // safe copy to give the AI
list.restore(reply);       // real values back in a text reply
list.restoreCsv(newCsv);   // real values back in a CSV the AI changed
guard(client, { terms: list.terms });   // catch the same people in later chats
```

**Prove it worked.** `check` compares the safe copy with your original, cell by cell. It does not use detection, so it cannot repeat detection's mistakes:

```ts
list.check(csv);
// { hiddenCells: 9, exposed: [], restoresExactly: true }
```

Formulas the AI adds are made inert with a leading `'`, because a formula can send any cell to a website.

`exposed` lists any row and column where a hidden value can still be read, for example because you kept a column that repeats it. Stop if it is not empty. Values shorter than 4 characters are not searched for.

Kept columns still go through detection. The result of `hideCsv` holds real values in memory, so do not log it.

### Let the AI use an API key it never sees

```ts
const ai = guard(new OpenAI(), {
  secrets: {
    STRIPE_KEY: {
      value: process.env.STRIPE_KEY!,
      tools: { call_api: ['headers'] },   // only this tool, only this argument
      hosts: ['api.stripe.com'],          // only when every address in the call is this one
    },
  },
});
```

The model is told that `{{STRIPE_KEY}}` exists. It writes that in a tool call, and your function receives the real key. In any other tool, argument, address or reply, the placeholder stays. If the real key turns up in a prompt or a tool result, it is replaced before the call.

With `guard`, the reply you get back holds the real key inside the tool call. Run the tool on your server and do not send that reply to a browser.

Only full web addresses are checked against `hosts`. If your function takes a bare host name, check it there. Your function also decides what to do with the key, so do not let it print or return it.

<details>
<summary><b>Keys with the Vercel AI SDK</b></summary>

Give the same `secrets` to the middleware and wrap your tools. The SDK can stream tool calls to the browser, so the stream keeps the placeholder and the key goes in only as your tool runs on the server:

```ts
import { kawarimiMiddleware, withSecrets } from 'kawarimi/ai-sdk';

const model = wrapLanguageModel({ model: yourModel, middleware: kawarimiMiddleware({ secrets }) });
await generateText({ model, tools: withSecrets(tools, secrets), prompt });
```

</details>

### Catch more with your own finder

`find` adds to the built-in rules. Use it for formats only you have:

```ts
guard(new OpenAI(), {
  find: text => [...text.matchAll(/EMP-\d+/g)].map(m => ({ start: m.index, end: m.index + m[0].length, kind: 'REF' })),
});
```

Or plug in a small AI model that runs on your own machine, such as [@newmean-ai/pii](https://www.npmjs.com/package/@newmean-ai/pii):

```ts
const redactor = await createRedactor({ size: 'medium' });
const KIND = { ID_NUMBER: 'REF', FINANCIAL: 'ACCOUNT', ORG: 'COMPANY', PERSON_L2: 'PERSON' };

guard(new OpenAI(), {
  find: async text => (await redactor.redact(text)).spans.map(s => ({ start: s.start, end: s.end, kind: KIND[s.label] ?? s.label })),
});
```

With its large model, this raised what we caught in unseen Singapore messages from 88% to 96%. It also touched 16% of harmless messages instead of 4%, and took about 11 ms a message. If your finder fails, the call is stopped. It is not used in watch mode or by `hideCsv`.

### Use it with another redaction tool

A plain find and replace also fills in links an attacker planted. `safeRestore` takes any tool's tags:

```ts
import { safeRestore } from 'kawarimi';

safeRestore(reply, { '<EMAIL_1>': 'jan@example.com' });
```

### Test for leaks

```
npx kawarimi leak-test               # test kawarimi
npx kawarimi leak-test my-tool.mjs   # test your own tool or app
```

It exits with 1 when something leaks, so it can fail a build. Your file exports an object like this:

```js
export default {
  name: 'my tool',
  hide: text => ({ text: myHide(text), restore: reply => myRestore(reply) }),
};
```

## What it finds

| | |
|---|---|
| **People and companies** | Names in any letter case, including Chinese characters, and company names |
| **IDs** | NRIC, FIN, UEN and passports. National and tax IDs from the US, UK, India, Brazil, Spain, France, Italy, Poland, Sweden, Korea, Mexico, South Africa, the UAE and more |
| **Money** | Cards, bank accounts, IBANs, loan and policy numbers |
| **Contact details** | Emails, phones, HDB, condo and street addresses |
| **Secrets** | Passwords, PINs, API keys, login tokens |
| **Hidden copies** | All of the above inside base64, hex and link-encoded text |

Check digits are verified where the format has them.

## Where real data does not come back

A web page can trick an AI into putting your data in a link. If the tag is restored there, the data leaks. So tags stay as tags in:

- links, images and HTML in the reply
- arguments of any tool you did not approve
- API keys, passwords and card numbers, everywhere

## How much it catches

Another AI wrote messages the way people type, without seeing this code. We learned from some and kept 800 apart. On those, at the first try:

| Never seen before | Details fully hidden | Harmless messages touched |
|---|---|---|
| Singapore | **89%** (185 of 208) | 4% |
| Other countries | **89%** (140 of 157) | 11%, mostly book and film titles |

A detail counts only when every letter and digit of it is hidden. The same AI wrote the messages we learned from, so yours may score lower. Run it yourself: `npm run bench`, or on [the site](https://kawarimi.vercel.app/#score).

Unusual names and lower-case company names are the weakest part. Use `terms` or `hideCsv` for the ones you know.

### Works best alongside other tools

kawarimi is free and made for the community. This is not a ranking: every tool here has gaps, and together they cover each other.

| Details fully hidden | Singapore messages | International messages |
|---|---|---|
| kawarimi | 88% | 89% |
| [@newmean-ai/pii](https://github.com/newmean-ai/pii) (large) | 78% | 94% |
| [@openmasq/redact](https://github.com/openmasq/openmasq) (with its model) | 45% | 55% |
| [flare-redact](https://github.com/flare-collection/flare-redact) | 25% | 48% |
| [llm-redact](https://github.com/tomaszbilka/llm-redact) | 24% | 38% |
| **kawarimi with @newmean-ai/pii** | **96%** | **97%** |

**Finding more also means touching more harmless text.** Harmless messages changed, Singapore then international: flare-redact under 1% and 9%, kawarimi 4% and 11%, llm-redact 9% and 14%, @newmean-ai/pii 13% and 31%, @openmasq/redact 24% and 33%, and the pair 16% and 34%.

Tested on 1 January 2027 with the strongest options we found in each tool's documentation. Here a detail counts when none of its words can still be read, since each tool replaces text differently. Another AI wrote the messages without seeing any tool. kawarimi has an advantage: we improved it on earlier messages from the same AI, and the others were not built for this test. Check for yourself: `bench/tools`.

## Is it for you?

**Yes**, if a Node.js app sends customer messages or records to OpenAI or Claude, above all with Singapore data, which it knows best, or if an AI agent reads web pages or emails that could carry a prompt injection.

**No**, on its own, if most of your messages are not in English. kawarimi uses rules, not a model, so a tool with a trained model finds more names there. For cleaning logs only, a log redaction library is a better fit.

## Limits

- Names are the weakest part. Pass `terms` if you have a customer list.
- Descriptions can still identify someone: "the CEO who resigned after the fire".
- Base64, hex and link-encoded text is decoded and checked, up to three layers deep. Other encodings, encryption and text split by spaces are not. Tool schemas are not checked, apart from descriptions.
- Reasoning from earlier replies and provider options are sent as they are, because providers sign or define them. Do not put personal data there.
- Hidden characters are removed and full-width letters become normal ones, so a restored cell can differ slightly. `check` reports this as `restoresExactly: false`.
- Streaming holds text back until the next space, and longer inside a link or HTML tag.
- Tags are numbered per call, so a new name can renumber old ones. This reduces prompt cache hits.
- The log holds counts by default. `logBodies` adds the swapped text, which includes anything detection missed.
- The log shows edits, but not lines cut off the end. Use one file per process.

## MAS guidelines

It supports some technical controls in the MAS guidelines. It does not make anyone compliant, and it is not endorsed by MAS.

<details>
<summary><b>Which paragraphs, and what is still yours to do</b></summary>

It can help with the technical side of some paragraphs in the [MAS Guidelines on AI Risk Management](https://www.mas.gov.sg/regulation/guidelines/guidelines-on-artificial-intelligence-risk-management-for-financial-institutions) (issued October 2026, in effect from 7 October 2027). It does not make anyone compliant, and it is not endorsed by MAS. Check the wording against the original document.

| Paragraph | Topic | Feature |
|---|---|---|
| 4.4, note 22 | Client data in public AI tools | Swapping, `allowHosts` |
| 5.3 | Kill switches | `KillSwitch` |
| 5.15 | Testing guardrails | `npm test`, `npm run bench` |
| 5.16 | Input checks and data loss prevention | Detection |
| 5.22 | Least privilege for agents | `allowTools` |
| 5.23 | Logging prompts and replies | `log`, `logBodies` |

The [Technology Risk Management Guidelines](https://www.mas.gov.sg/regulation/guidelines/technology-risk-management-guidelines) (January 2021) also apply to systems that call an AI provider:

| Paragraph | Topic | Feature | Still yours to do |
|---|---|---|---|
| 6.1.3 | Open-source code | No runtime dependencies, MIT licence | Review and test it |
| 6.4.4 | Protecting API keys | Detected keys are hidden and never restored | Store, rotate and expire keys |
| 11.1.1 | Data loss prevention | Swapping, `allowHosts` | Set the policy, test on your own data |
| 12.2.2 | System logs | `log`, `fileLog` | Control access, retain and review |

Swapped data can be swapped back, so do not assume it falls outside banking secrecy or the PDPA. Ask a lawyer.

</details>

## Roadmap

Plans, not promises. [Open an issue](https://github.com/cheongcode/kawarimi/issues) to say which one you need.

- [ ] Google's and Mistral's own packages
- [ ] Streaming on the OpenAI Responses API
- [ ] Text inside PDFs and images
- [ ] More languages and more countries' formats

## Help make it better

Something slipped through? Press **Something was missed** in the [live demo](https://kawarimi.vercel.app/live). It prepares a masked report and shows you every word before anything is sent.

To work on the code: `npm install && npm test`, then `npm run bench`. For the site: `npm run demo`, then `npx serve demo`.

The everyday word filter was built from SUBTLEX-US word counts, `most-common-words-by-language` and city names from [GeoNames](https://www.geonames.org) (CC BY 4.0).

MIT licence.
