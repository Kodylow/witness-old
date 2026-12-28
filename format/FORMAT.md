# The recording format, version 1

What the server route sends to a collector, and what a recording holds. `format/sample/` has two made-up visits to a teapot shop, one on a desktop and one on a phone. Each file is one request body, uncompressed. In both, the visitor presses a dead button five times, a payment fails with a 500, and a click throws a `TypeError`.

## The request

```
POST {collector}/v1/ingest
Authorization: Bearer {project key}
Content-Type: application/gzip | application/json
```

The body is one JSON object, a **batch**. `application/gzip` means the body itself is that JSON, gzipped; `application/json` means it is plain, which happens when a page is closing. A body is at most 2 MB as sent. The collector must also cap what it unzips to.

Answer `204` when stored, `401` for a bad key, `413` when too large and `429` when over a limit. The recorder never sends a batch twice. One failed send leads to a new full picture in a later batch; a second ends the recording. `seq` 0 failing ends it at once.

The route has checked only size, type and that the browser says the request is same-origin. Anyone can post to it, so the collector must treat every field as hostile. The project comes from the key, never from the body.

## A batch

| Field | Meaning |
| --- | --- |
| `v` | `1` |
| `project`, `release` | From the app's config. `release` is the deployed version, for the fix check |
| `session` | 24 hex digits. One visit: one tab, until half an hour without a send |
| `page` | One page load within the visit |
| `seq` | 0, 1, 2… within `page`. `(session, page, seq)` is unique, so ignore repeats. A gap means a lost batch. A closing page may leave out the end of the picture |
| `start` | When the page load began. Order a visit's pages by this |
| `route` | Where the page load began, as a route such as `/towns/:slug` |
| `device` | `phone`, `tablet` or `desktop` |
| `browser` | Name and major version, such as `Safari 26` |
| `source` | `direct`, `internal` (the same site) or the referring site's host. A visit's source is its first page's |
| `hidden` | `true` when sent because the page was hidden or closed. The visit may still go on |
| `events` | See below |

Every batch repeats these fields. Nothing marks a visit's last batch, because browsers give no reliable signal: call it over after 30 minutes without one.

**There is no visitor id.** Nothing Witness stores in the browser outlives the tab. "Visitors affected" is therefore a count of visits, and should be labelled so.

## Events

Each is `{"k":"e","m":…}`, an rrweb event, or `{"k":"p","m":…}`, a message from Autopsy's probe. Times are milliseconds since 1970 by the visitor's clock: `timestamp` in rrweb events, `epoch` (or `startEpoch` for requests) in probe messages. Both use the same clock, so they line up. The clock can be wrong, so note when each batch arrives too. **Probe messages come slightly out of order. Sort them by time.**

### The picture (`k: "e"`)

`@rrweb/record` 2.4.2, so play it with `@rrweb/replay` 2.4.2. A page load starts with a Meta event (type 4) and a full snapshot (type 2). A large change to the page, such as a new route, is sent as another pair.

- **Text** is `x` and `i`, one per character, with spaces kept. Text inside `data-witness-show` is real.
- **Stylesheets** are inlined in the snapshot as `_cssText`. Every address in them is emptied except the app's own font files.
- **Fonts** stay as paths such as `url("/assets/inter.woff2")` on the page's own origin (the Meta event's `href`). To show them in a frame with no network, fetch them outside it, once, only from the project's configured origin, and put them in as `data:` addresses. Otherwise text falls back.
- **Images, video, canvas and frames** are empty elements with `rr_width`, `rr_height` and `data-witness-box="img"` (or `canvas`, `video`…, or `box` for `data-witness-block`). Draw a placeholder for `[data-witness-box]`.
- **Ids** the stylesheet doesn't name become `w1`, `w2`…. Input values, checked states and choices are never sent.
- **Animations:** a paused replayer freezes entrance animations on their first frame, often invisible. Finish the finite ones: `document.getAnimations()` in the frame, then `finish()` where `iterations` isn't `Infinity`.
- Play it in a frame with no scripts and no network. Recordings are untrusted.

### What happened (`k: "p"`)

Autopsy's own message types, rebuilt with the private parts removed. The collector should ignore types it doesn't know.

| `type` | Fields |
| --- | --- |
| `input` | `input.type`: `click`, `keydown`, `submit`, `scroll`. `input.target`: `selector`, `tag`, `rect` (shares of the window), `components`. `input.point`: shares of the window. `input.key`: named keys only, others are `a character`. `input.by: "page"` when code pressed it, not a person. Clicks also have `path` and maybe `name` |
| `dom` | The page changed in answer to the last input. At most one for each input |
| `nav` | `url`, `kind`: `load`, `reload` or `spa` |
| `req` | `url` (a route), `method`, `resourceType`, `startEpoch`, `endEpoch`, `status`, `failed`, `errorText`, `size`, `ttfb` |
| `console` | `level: "error"`, `text`: error type, a safe message, then stack frames in the app's own files. `isException` is true when it was thrown and not caught |
| `event` | A slow interaction: `durationMs`, `inputDelayMs`, `processingMs`, `presentationDelayMs` |
| `loaf` | A long frame: `durationMs`, `blockingMs`, `scripts` |
| `lcp`, `fcp`, `shift` | Loading and layout-shift measures |
| `cursor`, `viewport`, `vis`, `hello`, `react` | Pointer, window size, tab hidden or shown, page start, React renders |

The recorder names no rage clicks, dead clicks or quick backs. The collector works them out, so a rule can change without a new release:

- **Dead click:** a `click` with no `input.by`, and no `dom`, `nav` or `req` between it and the next input, within a second or so. Clicks into a text field aren't dead.
- **Rage click:** several clicks on one `path`, close in time and place.
- **Grouping:** use `name` if there is one, then `path`. `path` is made of tags and places (`main > div > button:nth-of-type(2)`), with no number for list rows. An app names a control with `data-witness-name="Pay now"`.

A `req` with `failed: true` got no answer at all. An HTTP error has `failed: false` and its `status`.

## Handing over to Autopsy

The browser makes no `.autopsy` file. It is built from stored batches when asked for: send each `p` message, in time order, to Autopsy's `BundleAssembler.handleProbe`, then `finish` and `writeRecordingFile`.

## Changing this

New optional fields and new probe types may appear in version 1. Anything else raises `v`.
