/** Records the made-up shop below, breaking three ways, into format/sample: what the collector and the dashboard are tested with. */
import http from "node:http";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { DESKTOP, PHONE, install, launch, parse, replay } from "./lib.mjs";
const JS = `const $=(q)=>document.querySelector(q);const say=(t)=>{$('#note').textContent=t};
$('#add').onclick=()=>{say('Added to your basket');$('#n').textContent=+$('#n').textContent+1};
$('#pay').onclick=function pay(){fetch('/api/orders/8841',{method:'POST'}).then(r=>{if(!r.ok)say('Something went wrong')})};
$('#track').onclick=function track(){const order=undefined;say(order.status)};
$('#go').onclick=(e)=>{e.preventDefault();history.pushState({},'','/basket');$('h1').textContent='Your basket';$('#list').innerHTML='<li>Blue teapot</li><li>Six cups</li>'};`;
const PAGE = `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width"><title>Teapot shop</title><link rel="stylesheet" href="/assets/shop.css"></head><body><nav><b>Teapots</b><a id="go" href="/basket">Basket <span id="n">0</span></a></nav><main><h1>Blue teapot</h1><img src="/assets/teapot.png" width="320" height="200" alt="A blue teapot"><canvas width="320" height="60"></canvas><p>Holds six cups. Made by hand.</p><ul id="list"></ul><label>Gift note <input placeholder="Write a note"></label><div class="row"><button id="add">Add to basket</button><button id="pay" data-witness-name="Pay now">Pay now</button><button id="track">Track order</button><button class="dead" id="save">Save for later</button></div><p id="note" data-witness-show></p></main><script src="/assets/shop.js"></script></body></html>`;
const CSS = `body{margin:0;font:17px/1.5 system-ui,sans-serif;color:#1c2430;background:#f6f4ef}nav{display:flex;justify-content:space-between;padding:16px 24px;background:#24425c;color:#fff}nav a{color:#fff}main{max-width:720px;margin:24px auto;padding:0 20px}img,canvas{display:block;margin:12px 0}.row{display:flex;flex-wrap:wrap;gap:10px;margin:20px 0}button{font:inherit;padding:10px 16px;border:0;border-radius:8px;background:#24425c;color:#fff}.dead{background:#d8d4c8;color:#1c2430}input{font:inherit;padding:8px}`;
const server = http.createServer((q, r) => {
  if (q.url === "/assets/shop.js") return r.writeHead(200, { "content-type": "text/javascript" }).end(JS);
  if (q.url === "/assets/shop.css") return r.writeHead(200, { "content-type": "text/css" }).end(CSS);
  if (q.url.startsWith("/api/")) return setTimeout(() => r.writeHead(500, { "content-type": "application/json" }).end('{"error":"card declined"}'), 300);
  if (q.url.endsWith(".png")) return r.writeHead(404).end();
  r.writeHead(200, { "content-type": "text/html" }).end(PAGE);
});
await new Promise((ok) => server.listen(4457, ok));
const b = await launch(), out = new URL("../format/sample/", import.meta.url).pathname;
mkdirSync(out, { recursive: true });
for (const f of readdirSync(out)) if (f.endsWith(".json")) rmSync(out + f);
const cfg = { endpoint: "/w", project: "teapots", release: "2026.12.1", staticPaths: ["/assets/"], exclude: ["/account"], routes: ["/", "/basket", "/api/orders/:id"] };
await Promise.all([["desktop", DESKTOP], ["phone", PHONE]].map(async ([name, dev]) => {
  const ctx = await b.newContext(dev), got = await install(ctx, cfg), p = await ctx.newPage(), press = (q) => (name === "phone" ? p.tap(q) : p.click(q));
  await p.goto("http://localhost:4457/"); await p.waitForTimeout(2000);
  if (name === "desktop") await p.mouse.move(500, 400, { steps: 20 });
  await press("#add"); await p.waitForTimeout(800);
  await p.click("input"); await p.keyboard.type("Happy birthday", { delay: 60 }); await p.waitForTimeout(600);
  for (let i = 0; i < 5; i++) { await press("#save"); await p.waitForTimeout(170); }
  await p.waitForTimeout(1500); await press("#pay"); await p.waitForTimeout(1500);
  await press("#track"); await p.waitForTimeout(1500); await press("#go"); await p.waitForTimeout(6000);
  got.bodies.forEach((x, i) => writeFileSync(`${out}${name}-${i}.json`, x.text));
  const { events, probe } = parse(got);
  const r = await replay(b, events, { viewport: dev.viewport, fontsFrom: "http://localhost:4457", shot: `/tmp/sample-${name}.png` });
  console.log(name, got.bodies.length, "batches,", got.wire, "bytes sent,", events.length, "replay events; replay loads", r.tried.length, "things, warnings", r.logs);
  console.log(probe.filter((x) => !["cursor", "react-status"].includes(x.type) && x.input?.type !== "keydown").map((x) => JSON.stringify(x).slice(0, 210)).join("\n"));
  await r.close(); await ctx.close();
}));
await b.close(); server.close();
