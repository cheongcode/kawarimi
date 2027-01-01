# kawarimi

> **Kawarimi no jutsu**: the ninja trick of leaving a decoy in your place. Here, the AI gets the decoy and your customer's data stays with you.

Hides personal data and secrets from your OpenAI and Anthropic calls, then puts them back only where it is safe. One wrapper around the client you already use. TypeScript, zero dependencies.

**[Try the live demo](https://kawarimi.vercel.app)**. It runs in your browser and sends nothing anywhere.

It knows Singapore formats: NRIC, FIN, UEN, local phone numbers, bank accounts, addresses and names.

```
You send       John Tan, S1234567D, owes $500
The AI sees    [PERSON_01], [NRIC_01], owes $500
You get back   John Tan, S1234567D, owes $500
```

> Experimental. Detection is best effort and will miss things. Do not rely on it as your only control.

```
npm install kawarimi
```

## Is it for you?

**Yes**, if a Node.js app sends customer messages or records to OpenAI or Claude, above all with Singapore data, or if an AI agent reads web pages or emails that could carry a prompt injection.

**No**, if you need strong name detection in many languages. kawarimi uses rules, not a model, so a tool with a trained model will find more names. For cleaning logs only, a log redaction library is a better fit.

## Use it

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
  killSwitch,
});

// Use `ai` as normal. killSwitch.stop('incident') blocks every call.
```

`guard(new Anthropic())` works the same way.

| Covered | Not covered yet (blocked by default) |
|---|---|
| OpenAI `chat.completions.create`, with streaming | Responses API streaming |
| OpenAI `responses.create`, without streaming | `.stream()`, `.parse()` and `.asResponse()`, embeddings |
| Anthropic `messages.create`, with streaming | Images, PDFs and other files |

## Use it with the Vercel AI SDK

```ts
import { generateText, wrapLanguageModel } from 'ai';
import { kawarimiMiddleware } from 'kawarimi/ai-sdk';

const model = wrapLanguageModel({
  model: yourModel,
  middleware: kawarimiMiddleware({ allowTools: { send_email: ['to'] } }),
});
```

`generateText`, `streamText`, structured output and tools work as usual. Use `allowProviders` here instead of `allowHosts`.

## Let the AI use an API key it never sees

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
**With the Vercel AI SDK**, give the same `secrets` to the middleware and wrap your tools. The SDK can stream tool calls to the browser, so the stream keeps the placeholder and the key goes in only as your tool runs on the server:

```ts
import { kawarimiMiddleware, withSecrets } from 'kawarimi/ai-sdk';

const model = wrapLanguageModel({ model: yourModel, middleware: kawarimiMiddleware({ secrets }) });
await generateText({ model, tools: withSecrets(tools, secrets), prompt });
```

With `guard`, the reply you get back holds the real key inside the tool call. Run the tool on your server and do not send that reply to a browser.

Only full web addresses are checked against `hosts`. If your function takes a bare host name, check it there. Your function also decides what to do with the key, so do not let it print or return it.

## Hide a whole list

Detection can miss an unusual name. `hideCsv` does not guess: every cell becomes a decoy unless you keep its column.

```ts
import { hideCsv } from 'kawarimi';

const list = hideCsv(csv, { keep: ['amount', 'status'] });

list.csv;                  // safe copy to give the AI
list.restore(reply);       // real values back in a text reply
list.restoreCsv(newCsv);   // real values back in a CSV the AI changed
guard(client, { terms: list.terms });   // catch the same people in later chats
```

### Prove it worked

`check` compares the safe copy with your original, cell by cell. It does not use detection, so it cannot repeat detection's mistakes:

```ts
list.check(csv);
// { hiddenCells: 9, exposed: [], restoresExactly: true }
```

Formulas the AI adds are made inert with a leading `'`, because a formula can send any cell to a website.

`exposed` lists any row and column where a hidden value can still be read, for example because you kept a column that repeats it. Stop if it is not empty. Values shorter than 4 characters are not searched for.

Kept columns still go through detection. The result of `hideCsv` holds real values in memory, so do not log it.

## Use it with another redaction tool

A plain find and replace also fills in links an attacker planted. `safeRestore` takes any tool's tags:

```ts
import { safeRestore } from 'kawarimi';

safeRestore(reply, { '<EMAIL_1>': 'jan@example.com' });
```

## Test for leaks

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

## Try it without changing anything

`watch: true` only reports. **Real data is still sent to the AI**, so use it to check the results first, not as protection.

```ts
const ai = guard(new OpenAI(), { watch: true, log: e => console.log(e.hidden, e.why) });
```

## Fix a wrong swap

```ts
import { explain } from 'kawarimi';

explain('Call John Tan at 9123 4567');
// value "John Tan", kind "PERSON", why "known name" ...

guard(client, { ignore: ['Orchard Capital Pte Ltd'] });   // never swap this
```

`explain` returns real values, so do not log its result.

## What it finds

NRIC/FIN and UEN (checksums verified), phones, bank accounts, loan and policy numbers, company names, people, addresses, emails, cards, passwords and API keys. It also finds them inside base64, hex and link-encoded text.

## How much it catches

Another AI wrote 1,080 messages the way people in Singapore type, without seeing this code: half with something to hide, half harmless. On the second set, scored before anyone looked at it, kawarimi hid **75%** of the values completely. Version 0.3.1 managed 42%.

The misses were then used to improve it, so today it hides 90% across both sets and wrongly touches about 1 in 100 harmless messages. A value counts only when all of it is hidden. Expect a result closer to 75% on your own messages. Run it yourself: `npm run bench`.

Unusual names and lower-case company names are the weakest part. Use `terms` or `hideCsv` for the ones you know.

## Where real data does not come back

A web page can trick an AI into putting your data in a link. If the tag is restored there, the data leaks. So tags stay as tags in:

- links, images and HTML in the reply
- arguments of any tool you did not approve
- API keys, passwords and card numbers, everywhere

## MAS guidelines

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

## Develop

`npm install && npm test`, then `npm run bench`. Run `npm run demo`, then `npx serve demo` to play with the site.
