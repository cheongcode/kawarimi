# Changelog

## 0.6.0

Added
- Works for messages from other countries: national and tax IDs, IBANs, phones and addresses, and names that are on no list. On messages it had never seen, details hidden went from 25% to 89%.
- Far more Singapore names in lower case, condo addresses, masked ICs and small company names. On unseen messages, from 78% to 89%, with fewer harmless messages touched.
- `find`: plug in your own finder, such as a pattern for staff IDs or an on-device model.
- A fair comparison with four other open-source tools, including where kawarimi does worse, and how to combine them.
- A [live demo](https://kawarimi.vercel.app/live) for your own text and files, with a speed test.
- Tested with Gemini, Mistral, DeepSeek, Groq, OpenRouter and Ollama through the OpenAI client, using pretend replies.
- The site can run the accuracy test live, and can prepare a masked report when something is missed.

Changed
- The package is 106 KB to download, up from 67 KB, mostly a filter of 20,000 everyday words. A 5,000 character message takes about 0.5 ms.

Fixed
- Long text made of one repeated short pattern could slow detection down.
- A label such as "account" could hide the words after it.

## 0.5.0

Added
- `secrets`: let an AI use an API key it never sees. It writes `{{NAME}}`, and the real key goes in only for the tool, argument and address you approved.
- Names typed in lower case or ALL CAPS, without a surname or a title, including Chinese, Malay, Indian and other Asian names and names in Chinese characters.
- ICs with a missing or wrong last letter or typed with spaces, passport numbers, PINs, one-time codes, login tokens, printed bank account numbers and informal addresses.
- Personal data and secrets inside base64, hex and link-encoded text are found and hidden, including `Basic` login headers.

Changed
- A typical 5,000 character message takes about 0.4 ms, up from 0.2 ms in 0.3.1, because far more is checked.

Fixed
- A word in front of a company name, as in "copy Kopi Brothers Pte Ltd", was hidden with it.
- Request options could replace the checked address or body (`path`, `defaultBaseURL`, `fetchOptions.body`). They are now refused.

## 0.4.0

Added
- `hideCsv`: hide a whole list, including values detection would miss. `check` proves the result against the original.
- `safeRestore`: safe restoring for tags made by any redaction tool.
- `kawarimi leak-test`: a command that checks any tool for leaks when values are restored.
- `kawarimi/ai-sdk`: middleware for the Vercel AI SDK.

Fixed
- A link split over two text parts of one reply could still get a real value.
- A name straight after an NRIC was merged into it.

Changed
- `detect` takes only the text. Pass known values through `terms` instead of a pattern.
- Long `terms` lists no longer slow calls down. Restoring with 2,000 tags now takes milliseconds.

## 0.3.1

- Renamed from `merguard` to `kawarimi`. The API is the same: change the package name in your imports.

## 0.3.0

Fixed
- A crafted AI reply could get a real value restored inside a link, through quoted HTML attributes, JSON escapes, Markdown links or no-break spaces.
- A password, key or card number that repeated another value could be restored.
- JSON object keys, and JSON holding very long numbers, were sent unchecked.
- `killSwitch` and `allowHosts` were skipped for uncovered methods under `allowUnguarded` and `watch`.
- A labelled name could hide the rest of its sentence.
- `withResponse()`, `tee()` and `toReadableStream()` threw on guarded calls.

Added
- Detection of `x-api-key`, `dbPassword`, URL passwords without a username, Chinese names before a title, and values split by no-break spaces.

Changed
- `asResponse()` is refused, because a raw response cannot be restored.
