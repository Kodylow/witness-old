/** Plants invented names, emails, tokens and cards everywhere a page can hold them, uses the page, and searches everything it sent. */
import http from "node:http";
import { build } from "esbuild";
import { rrwebSlices } from "../recorder/rrweb-slices.mjs";
import { launch, install, parse, DESKTOP } from "./lib.mjs";
import { readFileSync } from "node:fs";
const plants = {}; let n = 0;
// Each place gets its own made-up words, so a leak names where it came from.
const syl = ["zor", "quim", "vex", "blyth", "dro", "fenk", "wup", "gral", "jorv", "myx", "teb", "hulk"];
const word = () => { n++; return [0, 1, 2].map((k) => syl[Math.floor(n / syl.length ** k) % syl.length]).join("") + "q"; };
const P = (where, kind = "name") => { const w = word(), W = w[0].toUpperCase() + w.slice(1); const v = kind === "email" ? `${w}@person.invalid` : kind === "token" ? `sk_live_${w}A8x${w}` : kind === "card" ? "4242 4242 4242 " + String(4000 + n) : kind === "slug" ? w : `${W} ${W}son`; plants[where] = kind === "card" ? v : w; return v; };
const html = () => `<!doctype html><html lang="en" data-owner="${P("html data attr")}"><head><title>${P("title")}</title><meta name="description" content="${P("meta")}"><meta name="author" content="${P("meta author")}">
<style id="s">.known{color:#123}.q::before{content:"${P("css content")}"} .bg{background:url(/img/${P("css url", "slug")}.png)} [data-x="${P("css attr selector")}"]{color:red} /* ${P("css comment")} */ @import url("/x/${P("css import", "slug")}.css");</style></head>
<body><h1 class="known ${P("class", "slug")}" id="${P("id", "slug")}" title="${P("title attr")}" aria-label="${P("aria-label")}" data-name="${P("data attr")}" data-state="${P("data-state", "slug")}" role="${P("role", "slug")}">${P("text")}</h1>
<p>${P("email", "email")} ${P("token", "token")} ${P("card", "card")}</p><!-- ${P("comment")} -->
<p style="color:red;--who:${P("css variable", "slug")};font-family:'${P("font family")}';background:url(/a/${P("style url", "slug")}.png);animation-name:${P("animation name", "slug")};grid-area:${P("grid area", "slug")};nonsense:${P("bad style", "slug")}">x</p>
<img src="/img/${P("img src", "slug")}.png" srcset="/img/${P("srcset", "slug")}.png 2x" alt="${P("alt")}" width="40" height="40"><picture><source srcset="/img/${P("source", "slug")}.png"><img src="/i/${P("picture img", "slug")}.png"></picture>
<svg width="50" height="50" aria-label="${P("svg label")}"><title>${P("svg title")}</title><text x="1" y="10" fill="${P("svg fill", "slug")}">${P("svg text")}</text><image href="/img/${P("svg image", "slug")}.png" width="9" height="9"/><path d="M0 0L5 5" id="${P("svg id", "slug")}"/><use href="#${P("svg use", "slug")}"/></svg>
<form id="f" action="/post/${P("form action", "slug")}"><label for="i1">${P("label")}</label><input id="i1" name="${P("input name")}" value="${P("input value")}" placeholder="${P("placeholder")}"><input type="hidden" value="${P("hidden value", "token")}"><input type="password" id="pw" value="${P("password", "token")}">
<textarea id="ta" placeholder="${P("ta placeholder")}">${P("textarea")}</textarea><select id="sel"><option value="${P("option value")}">${P("option text")}</option><option value="b" label="${P("option label")}">b</option></select><datalist><option value="${P("datalist")}"></datalist><input type="button" value="${P("button value")}"></form>
<div contenteditable id="ce">${P("contenteditable")}</div><details><summary>${P("summary")}</summary>${P("details")}</details><noscript>${P("noscript")}</noscript><template>${P("template")}</template><script type="application/json">{"n":"${P("json script")}"}</script>
<a id="a1" href="/people/${P("link path", "slug")}?q=${P("link query", "slug")}#${P("link hash", "slug")}" download="${P("download")}" target="${P("target", "slug")}">${P("link text")}</a><iframe srcdoc="<p>${P("iframe")}</p>" name="${P("iframe name")}"></iframe><canvas id="c" aria-label="${P("canvas label")}">${P("canvas fallback")}</canvas><${P("custom tag", "slug")}-el>${P("custom text")}</${"x"}-el>
<div id="shade"></div><div id="live"></div><button id="go" class="known">${P("button")}</button><button id="boom" data-testid="row-${P("test id", "slug")}">boom</button>
<script src="/assets/app.js"></script></body></html>`;
const js = () => `
const S=document.getElementById('shade').attachShadow({mode:'open'});S.innerHTML='<p title="${P("shadow attr")}">${P("shadow text")}</p>';
window.go=async()=>{const L=document.getElementById('live');
L.innerHTML='<b title="${P("added attr")}" class="${P("added class", "slug")}">${P("added text")}</b><img src="/i/${P("added img", "slug")}.png" alt="${P("added alt")}">';
await 0;L.firstChild.firstChild.data='${P("changed text")}';L.firstChild.setAttribute('data-who','${P("changed attr")}');L.firstChild.setAttribute('class','${P("changed class", "slug")}');L.firstChild.style.setProperty('--n','${P("changed css var", "slug")}');L.firstChild.style.backgroundImage='url(/z/${P("changed bg", "slug")}.png)';
document.title='${P("changed title")}';const st=document.createElement('style');st.textContent='.n::after{content:"${P("added style")}"}';document.head.append(st);st.sheet.insertRule('.m::after{content:"${P("inserted rule")}"}');
const ad=new CSSStyleSheet();ad.replaceSync('.k::after{content:"${P("adopted sheet")}"}');document.adoptedStyleSheets=[ad];
history.pushState({},'','/people/${P("pushed path", "slug")}?name=${P("pushed query", "slug")}#${P("pushed hash", "slug")}');
await fetch('/api/find/${P("fetch path", "slug")}?q=${P("fetch query", "slug")}',{method:'POST',headers:{'x-name':'${P("request header", "slug")}'},body:JSON.stringify({n:'${P("request body")}'})}).catch(()=>{});
await fetch('/assets/${P("fetch under assets", "slug")}').catch(()=>{});
const x=new XMLHttpRequest();x.open('GET','/api/x/${P("xhr path", "slug")}');x.send();
try{new WebSocket('ws://'+location.host+'/ws/${P("socket path", "slug")}')}catch{}
console.log('${P("console.log")}');console.error('Could not invite ${P("console.error")}',{who:'${P("console object")}'});console.warn('${P("console.warn")}');
const el=document.getElementById('ce');el.textContent='${P("edited content")}';document.getElementById('sel').value='b';
setTimeout(()=>{throw new TypeError('No reply from ${P("thrown error")}')},10);setTimeout(()=>{class E2 extends Error{};const e=new E2('${P("custom error")}\\n    at ${P("fake frame", "slug")} (http://x.invalid/${P("fake frame url", "slug")}.js:1:1)');e.name='${P("error name", "slug")}';throw e},20);
Promise.reject('${P("rejected string")}');Promise.reject(new Error('email ${P("rejected error", "email")}'));JSON.parse('{"${P("json error")}');};
document.getElementById('go').onclick=()=>go();document.getElementById('boom').onclick=()=>{const guests={};guests['${P("property name", "slug")}'].x['${P("property name 2", "slug")}']};`;
const code = js();
const PAGE = html();
const server = http.createServer((q, r) => {
  if (q.url === "/assets/app.js") return r.writeHead(200, { "content-type": "text/javascript" }).end(code);
  if (q.url.startsWith("/api/") || q.url.startsWith("/assets/")) return r.writeHead(500, { "content-type": "application/json", "x-n": P0 }).end(JSON.stringify({ error: P0 }));
  if (/\.(png|css)$/.test(q.url)) return r.writeHead(404).end();
  r.writeHead(200, { "content-type": "text/html" }).end(PAGE);
});
const P0 = P("response body");
await new Promise((ok) => server.listen(4455, ok));
const cfg = { endpoint: "/w", project: "plants", release: "1", staticPaths: ["/assets/"], exclude: ["/private"], routes: ["/", "/people/:name", "/api/find/:x"] };
const b = await launch();
const search = (hay, words) => Object.entries(words).filter(([, v]) => { const s = v.toLowerCase(); return [s, s.replace(/ /g, ""), encodeURIComponent(s), Buffer.from(v).toString("base64").slice(0, -4)].some((x) => hay.includes(x.toLowerCase())); }).map(([k]) => k);
let bad = 0;
/** The same recorder with every mask and gate propped open. If the search finds little here, passing the real run means nothing. */
const unmasked = readFileSync(new URL("../recorder/src/recorder.ts", import.meta.url), "utf8")
  .replace(/blockSelector: .*,\n/, "").replace('maskTextSelector: "*",', "").replace("maskAllInputs: true,", "").replace('maskInputFn: () => "",', "").replace(/slimDOMOptions: .*,\n/, "");
const open = (await build({ entryPoints: ["recorder/src/recorder.ts"], bundle: true, write: false, format: "iife", target: "es2022", plugins: [rrwebSlices, { name: "open", setup(x) {
  x.onLoad({ filter: /src\/recorder\.ts$/ }, () => ({ contents: unmasked, loader: "ts" }));
  x.onLoad({ filter: /src\/dom-events\.ts$/ }, () => ({ contents: "export class DomGate{constructor(){} *event(e){return e}}", loader: "ts" }));
  x.onLoad({ filter: /src\/probe-events\.ts$/ }, () => ({ contents: "export class ProbeGate{constructor(){} message(m){return m}}", loader: "ts" }));
} }] })).outputFiles[0].text;
for (const control of [true, false]) {
  const ctx = await b.newContext({ ...DESKTOP }); const got = await install(ctx, cfg, { csp: false, ...(control ? { recorder: open } : {}) }); const p = await ctx.newPage();
  const thrown = []; p.on("pageerror", (e) => thrown.push(String(e.stack).slice(0, 300)));
  await p.goto(`http://localhost:4455/people/${P("page path", "slug")}?token=${P("page query", "token")}#${P("page hash", "slug")}`); await p.waitForTimeout(2500);
  for (const [sel, where] of [["#i1", "typed"], ["#pw", "typed password"], ["#ta", "typed textarea"], ["#ce", "typed contenteditable"]]) { await p.click(sel); await p.keyboard.type(P(where)); }
  await p.click("#go"); await p.waitForTimeout(800); await p.click("#boom"); await p.selectOption("#sel", { index: 0 }); await p.mouse.wheel(0, 300); await p.waitForTimeout(6500);
  const w = got.all.filter((x) => x.url.includes("/w/"));
  const hay = (got.bodies.map((x) => x.text).join("\n") + w.map((x) => x.url).join("\n")).toLowerCase();
  const { events, probe } = parse(got);
  const found = search(hay, plants);
  if (control) { console.log(`Control, gates open: finds ${found.length} of ${Object.keys(plants).length} plants. Not found: ${Object.keys(plants).filter((k) => !found.includes(k)).join(", ")}`); if (found.length < 100) bad++; await ctx.close(); continue; }
  bad += found.length;
  console.log("thrown", thrown.length, [...new Set(thrown)].slice(0, 12));
  console.log(`Planted page: ${Object.keys(plants).length} plants, ${events.length} replay events, ${probe.length} probe events, leaks: ${found.length}`, found);
  console.log(probe.filter((x) => x.type === "console").map((x) => x.text.split("\n").slice(0, 2).join(" |")).slice(-14).join("\n"));
  console.log([...new Set(probe.filter((x) => x.type === "req").map((x) => `${x.method} ${x.url} ${x.status}`))].join("\n"));
  console.log(probe.filter((x) => x.type === "input").map((x) => `${x.input.type} ${x.input.key ?? ""} ${x.input.target?.selector}`).join("; ").slice(0, 600));
  if (!events.length) bad++;
}
await b.close(); server.close(); console.log(bad ? "FAILED" : "PASSED"); process.exit(bad ? 1 : 0);
