# Changelog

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
