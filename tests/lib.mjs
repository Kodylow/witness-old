/** Opens a page of a local app with Witness installed, and replays what it sent. */
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { witness } from "../dist/server.js";
const { chromium } = createRequire(import.meta.url)("playwright");
const root = new URL("..", import.meta.url).pathname;
export const read = (p) => readFileSync(root + p, "utf8");
export const DESKTOP = { viewport: { width: 1280, height: 800 } };
export const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
export const launch = () => chromium.launch({ args: ["--ignore-certificate-errors"] });

/** Installs the package the way an app would: one script line, and one route on the app's own address. */
export async function install(ctx, cfg, { csp = true, down = false, tag = () => true, recorder } = {}) {
  const got = { bodies: [], wire: 0, all: [], errors: [] };
  ctx.on("request", (r) => got.all.push({ url: r.url(), body: r.url().includes("/w/") ? r.postDataBuffer() : null, at: Date.now() }));
  await ctx.route((u) => !/\.\w{2,5}$/.test(u.pathname) && !/^\/(api|w|__)/.test(u.pathname), async (route) => {
    if (route.request().resourceType() !== "document") return route.continue();
    const res = await route.fetch();
    let html = await res.text();
    if (tag(new URL(route.request().url()).pathname)) html = html.replace("</head>", '<script defer src="/w/witness.js"></script></head>');
    const headers = { ...res.headers() };
    delete headers["content-encoding"], delete headers["content-length"];
    if (csp) {
      const inline = [...html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${createHash("sha256").update(m[1]).digest("base64")}'`);
      headers["content-security-policy"] = `script-src 'self' ${inline.join(" ")}; connect-src 'self'`;
    }
    return route.fulfill({ status: res.status(), headers, body: html });
  });
  const w = witness({ ...cfg, store: async ({ body, gzip }) => {
    got.wire += body.length;
    got.bodies.push({ at: Date.now(), text: (gzip ? gunzipSync(body) : Buffer.from(body)).toString(), wire: body.length });
  } });
  await ctx.route("**/w/**", async (route) => {
    const q = route.request();
    if (down) return down === "hang" ? undefined : route.abort();
    if (recorder && q.url().endsWith("/recorder.js")) return route.fulfill({ contentType: "text/javascript", body: recorder });
    const res = await w.handle(new Request(q.url(), { method: q.method(), headers: q.headers(), body: q.postDataBuffer() ?? undefined }));
    return route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) });
  });
  return got;
}
export const parse = (got) => {
  const rows = got.bodies.map((b) => JSON.parse(b.text)).sort((a, b) => a.seq - b.seq).flatMap((b) => b.events.map((e) => ({ ...e, page: b.page })));
  return { events: rows.filter((r) => r.k === "e").map((r) => r.m), probe: rows.filter((r) => r.k === "p").map((r) => r.m), pages: [...new Set(rows.map((r) => r.page))] };
};

/** Every drawn element's box, in page order. What Witness blocks counts as one box. */
export const boxes = () => {
  const out = [];
  const walk = (el) => {
    for (const c of el.children) {
      const tag = c.tagName.toLowerCase();
      if (/^(script|style|noscript|template|link|meta|autopsy-.*)$/.test(tag)) continue;
      const r = c.getBoundingClientRect();
      const cs = getComputedStyle(c);
      const blocked = /^(img|picture|video|audio|canvas|iframe|object|embed)$/.test(tag) || c.hasAttribute("data-witness-box") || c.hasAttribute("data-witness-block");
      out.push({ tag: tag === "image" ? "rect" : tag, x: r.x, y: r.y, w: r.width, h: r.height, vis: cs.visibility !== "hidden" && cs.opacity !== "0" && r.width > 0 && r.height > 0, cls: String(c.getAttribute("class") ?? "").slice(0, 80), blocked });
      if (!blocked) walk(c);
    }
  };
  walk(document.body);
  return out;
};

/** Replays in a sandboxed frame on a page that may not load anything. Fonts come from the app's own files, put in as data. */
export async function replay(browser, events, { viewport, at, fontsFrom, shot, probeBoxes = false }) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, ignoreHTTPSErrors: true });
  const page = await ctx.newPage();
  const tried = [], logs = [];
  page.on("console", (m) => /error|warning/.test(m.type()) && logs.push(m.text().slice(0, 300)));
  page.on("pageerror", (e) => logs.push(`pageerror ${e.message}`));
  let json = JSON.stringify(events);
  for (const f of new Set([...json.matchAll(/url\(\\"(\/[^"\\]+\.woff2?)\\"\)/g)].map((m) => m[1]))) {
    const r = await ctx.request.get(fontsFrom + f);
    if (r.ok()) json = json.replaceAll(`url(\\"${f}\\")`, `url(\\"data:font/woff2;base64,${(await r.body()).toString("base64")}\\")`);
  }
  await page.route("**/*", (route) => {
    if (route.request().url() === "http://replay.test/") return route.fulfill({ contentType: "text/html", headers: { "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data:" }, body: `<!doctype html><style>*{margin:0}body{overflow:hidden}.replayer-mouse,.replayer-mouse-tail{display:none!important}.replayer-wrapper{position:relative}iframe{border:0;display:block;pointer-events:none}</style><div id=r></div><script>${readFileSync(root + "node_modules/@rrweb/replay/umd/replay.min.js", "utf8").replaceAll("</script", "<\\/script")}</script>` });
    tried.push(route.request().url());
    return route.abort();
  });
  await page.goto("http://replay.test/");
  const info = await page.evaluate(async ({ json, at }) => {
    const events = JSON.parse(json);
    const R = globalThis.rrwebReplay?.Replayer ?? globalThis.rrweb?.Replayer ?? Object.values(globalThis).find((v) => v?.Replayer)?.Replayer;
    const r = new R(events, { root: document.getElementById("r"), mouseTail: false, showWarning: true, triggerFocus: false, insertStyleRules: ['[data-witness-box]{background:repeating-linear-gradient(45deg,#dfe3e9 0 8px,#eceff3 8px 16px)!important;outline:1px solid #b9c0cb;outline-offset:-1px}'] });
    globalThis.replayer = r;
    r.pause((at ?? events.at(-1).timestamp) - events[0].timestamp + 1);
    const f = r.iframe;
    await f.contentDocument.fonts.ready;
    // Paused, rrweb freezes every entrance animation on its first frame. A visitor saw where they ended.
    for (const a of f.contentDocument.getAnimations()) if (a.effect?.getComputedTiming().iterations !== Infinity) a.finish();
    await new Promise((ok) => setTimeout(ok, 400));
    return { sandbox: f.getAttribute("sandbox"), scripts: f.contentDocument.scripts.length, w: f.width, h: f.height, text: f.contentDocument.body.innerText.slice(0, 200) };
  }, { json, at });
  if (shot) await page.screenshot({ path: shot });
  const got = probeBoxes ? await page.frames()[1].evaluate(boxes).catch((e) => ({ error: String(e) })) : null;
  return { ...info, tried, logs, boxes: got, page, close: () => ctx.close() };
}
