# Witness

Session replay you host yourself, for finding what went wrong and fixing it. Everything is masked in the visitor's browser before it is sent.

**Early work: not published yet.** The recorder and its server route are here. The collector and dashboard are being built beside it.

## Adding it to an app

```ts
import { witness } from "witness-replay/server";

const w = witness({
  endpoint: "/w",
  project: "shop",
  release: process.env.RELEASE ?? "dev",
  routes: ["/", "/orders/:id"],        // any other path is recorded as "hidden"
  exclude: ["/account"],               // no recorder loads and nothing is sent
  staticPaths: ["/assets/"],           // where the app's own built files live
  store: { url: process.env.WITNESS_URL!, key: process.env.WITNESS_KEY! },
});

app.use(w.node);                       // Express or plain Node, before any body parser
// const res = await w.handle(request) // anything that speaks Request and Response; null when it isn't Witness's
```

Put `w.tag(path)` in the page's `<head>`. It is one script line, and empty on excluded pages. `script-src 'self'` and `connect-src 'self'` are enough.

## In the page

| Attribute | What it does |
| --- | --- |
| `data-witness-show` | Shows this element's text, or this image's box unblocked |
| `data-witness-block` | Hides this element whole. Use it where even the layout says something, such as a reply somebody chose |
| `data-witness-name="Pay now"` | Names a control in problem reports |

With `requireConsent: true` nothing is recorded until the page calls `witness.consent(true)`. `witness.consent(false)` stops it. Browsers that send Global Privacy Control are never recorded.

## What is never recorded

Text, labels, titles, placeholders, typed values, choices, images, query strings, fragments, request and response bodies, headers, and `console.log`. Errors keep their type, a safe message and the app's own file and line. Masked text keeps its word lengths.

## Working on it

`npm run build` makes the package. `npm test` plants made-up names, emails, tokens and cards everywhere a page can hold them and fails if any is sent. The recording format is in [format/FORMAT.md](format/FORMAT.md).

The recorder is built on [rrweb](https://github.com/rrweb-io/rrweb) and the in-page probe from Autopsy.
