import { record } from "@rrweb/record";
import { autopsyProbe } from "../../vendor/autopsy/src/probe/index";
import { epochOf } from "../../vendor/autopsy/src/clock";
import type { ProbeMessage } from "../../vendor/autopsy/src/probe/types";
import { isExcluded } from "./config";
import { DomGate } from "./dom-events";
import type { WitnessGlobal } from "./loader";
import { Masker, SHOWN, maskText } from "./mask";
import { ProbeGate } from "./probe-events";

const SEND_EVERY = 5000;
const SLICE_MS = 6;
/** Waiting events past this mean the network or Witness is gone: recording ends rather than use the visitor's memory. */
const MAX_WAITING = 4 << 20;
/** Browsers allow 64 KB in all for requests that outlive their page. */
const CLOSING_BYTES = 58_000;
const VISIT_GAP = 30 * 60_000;
const PICTURES = "img,picture,video,audio,canvas,iframe,object,embed";
const BIND = `__witness${Math.random().toString(36).slice(2, 8)}`;

const device = () => (!matchMedia("(pointer:coarse)").matches ? "desktop" : Math.min(screen.width, screen.height) < 600 ? "phone" : "tablet");
/** Name and major version. The full user agent can single a person out. */
const browser = () => {
  const m = /(Edg|OPR|Firefox|FxiOS|CriOS|Chrome)\/(\d+)/.exec(navigator.userAgent.replace(/Chrome\/\S+(?=.*(?:Edg|OPR)\/)/, "")) ?? /(Safari)/.exec(navigator.userAgent.replace(/Version\/(\d+).*Safari.*/, "Safari"));
  const name = { Edg: "Edge", OPR: "Opera", FxiOS: "Firefox", CriOS: "Chrome" }[m?.[1] ?? ""] ?? m?.[1] ?? "Other";
  const version = m?.[2] ?? /Version\/(\d+)/.exec(navigator.userAgent)?.[1];
  return version ? `${name} ${version}` : name;
};
/** The site that led here: its host only. */
const source = () => {
  try {
    const u = new URL(document.referrer);
    return u.origin === location.origin ? "internal" : u.hostname;
  } catch {
    return "direct";
  }
};

function start(g: WitnessGlobal): void {
  const cfg = g.config;
  const here = () => !isExcluded(cfg, location.pathname);
  if (!here()) return;
  const masker = new Masker(cfg);
  const dom = new DomGate(masker);
  const probe = new ProbeGate(cfg, masker);
  const undo: (() => void)[] = [];
  let live = true;

  /** What happened, exactly as seen. Only ever in this page's memory: it leaves through a gate or not at all. */
  let raw: ({ k: "e"; e: any } | { k: "p"; s: string })[] = [];
  let ready: string[] = [];
  let readyBytes = 0;
  let working: Generator<void, void> | null = null;
  let idle = 0;
  let timer = 0;
  let seq = 0;
  let failures = 0;
  let sending = false;
  let pictured = false;
  /** The picture has a hole, so it needs taking again before more changes to it mean anything. */
  let torn = false;
  /** A visit: this tab, until it has been quiet for half an hour. Nothing outlives the tab, so nothing links two visits. */
  const session = (() => {
    const fresh = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
    try {
      const had = /^([\da-f]{24}) (\d+)$/.exec(sessionStorage.getItem("witness") ?? "");
      if (had && Date.now() - Number(had[2]) < VISIT_GAP) return had[1]!;
    } catch {
      /* storage is off: this page is its own visit */
    }
    return fresh;
  })();
  const stillHere = () => {
    try {
      sessionStorage.setItem("witness", `${session} ${Date.now()}`);
    } catch {
      /* as above */
    }
  };
  stillHere();
  const page = Math.random().toString(36).slice(2, 10);
  const about = JSON.stringify({ v: 1, project: cfg.project, release: cfg.release, session, page, start: Math.round(performance.timeOrigin), route: masker.url(location.href), device: device(), browser: browser(), source: source() }).slice(0, -1);

  function stop(): void {
    if (!live) return;
    live = false;
    for (const f of undo.splice(0).reverse()) try { f(); } catch { /* the page may have gone further than us */ }
    raw = [];
    ready = [];
    working = null;
    clearInterval(timer);
  }
  g.stop = stop;
  /** Every way in checks this first: a page that's off limits ends the recording and drops whatever hasn't been sent. */
  const allowed = () => live && (here() || (stop(), false));

  const tagOf = (id: number) => record.mirror.getNode(id)?.nodeName.toLowerCase() ?? "";
  const add = (json: string) => {
    ready.push(json);
    readyBytes += json.length;
    if (readyBytes > MAX_WAITING) stop();
  };
  /** JSON for a snapshot, a node at a time. */
  function* nodeJson(n: any, out: string[]): Generator<void> {
    const { childNodes, ...own } = n;
    const s = JSON.stringify(own);
    if (!childNodes) return void out.push(s);
    out.push(s.slice(0, -1), ',"childNodes":[');
    for (let i = 0; i < childNodes.length; i++) {
      if (i) out.push(",");
      yield* nodeJson(childNodes[i], out);
    }
    out.push("]}");
    if (out.length % 64 < 3) yield;
  }
  function* work(): Generator<void, void> {
    while (raw.length) {
      const r = raw.shift()!;
      if (r.k === "p") {
        for (const m of JSON.parse(r.s) as ProbeMessage[]) {
          const kept = probe.message(m);
          if (kept) add(`{"k":"p","m":${JSON.stringify(kept)}}`);
        }
      } else {
        // The page as it was then, read now (recorder/rrweb-slices.mjs).
        if (r.e.type === 2) yield* r.e.data.node.late();
        const e = (yield* dom.event(r.e, tagOf)) as any;
        if (e?.type === 2) {
          const out: string[] = [];
          yield;
          yield* nodeJson(e.data.node, out);
          add(`{"k":"e","m":{"type":2,"timestamp":${e.timestamp},"data":{"initialOffset":${JSON.stringify(e.data.initialOffset)},"node":${out.join("")}}}}`);
          // A picture is too big to send while the page closes, so it goes as soon as it's ready.
          pictured = true;
        } else if (e) add(`{"k":"e","m":${JSON.stringify(e)}}`);
      }
      yield;
    }
  }
  const run = (budget: number) => {
    idle = 0;
    if (!allowed()) return;
    const end = performance.now() + budget;
    try {
      working ??= work();
      while (live && performance.now() < end) {
        if (!working!.next().done) continue;
        working = null;
        if (pictured) void send();
        return;
      }
    } catch {
      // Something here couldn't be read safely, so none of it goes.
      stop();
      return;
    }
    later();
  };
  const later = () => {
    if (idle || !live) return;
    idle = "requestIdleCallback" in window ? requestIdleCallback((d) => run(Math.max(2, Math.min(SLICE_MS, d.timeRemaining()))), { timeout: 1000 }) : (setTimeout(() => run(SLICE_MS), 50) as unknown as number);
  };
  const push = (r: (typeof raw)[number]) => {
    if (!allowed()) return;
    raw.push(r);
    later();
  };

  async function send(leaving = false): Promise<void> {
    if (!allowed() || !ready.length || (sending && !leaving)) return;
    let lines = ready;
    pictured = false;
    if (leaving && readyBytes > CLOSING_BYTES) {
      // A closing page may send little. What happened matters more than the last of the picture.
      lines = lines.filter((l) => l.startsWith('{"k":"p"'));
      while (lines.length && lines.reduce((n, l) => n + l.length, 0) > CLOSING_BYTES) lines = lines.slice(lines.length >> 1);
      torn = true;
    }
    ready = [];
    readyBytes = 0;
    sending = true;
    const text = `${about},"seq":${seq++}${leaving ? ',"hidden":true' : ""},"events":[${lines.join(",")}]}`;
    stillHere();
    try {
      let body: BodyInit = text;
      let type = "application/json";
      if (!leaving && "CompressionStream" in window) {
        body = await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).blob();
        type = "application/gzip";
      }
      // Compressing takes a moment, and the page may have moved somewhere off limits meanwhile.
      if (!allowed()) return;
      const res = await quietFetch(`${cfg.endpoint}/i`, { method: "POST", body, headers: { "content-type": type }, keepalive: leaving, credentials: "omit", referrerPolicy: "no-referrer" });
      if (!res.ok) throw 0;
      failures = 0;
    } catch {
      // Sending again could send it twice, and a gap would break the replay. Two failures end the recording.
      if (++failures > 1 || seq === 1) stop();
      else if (live) record.takeFullSnapshot(true);
    } finally {
      sending = false;
    }
  }

  const quietFetch = window.fetch.bind(window);

  // Before the router hears of it: a click that leads somewhere off limits ends the recording first.
  for (const k of ["pushState", "replaceState"] as const) {
    const orig = history[k];
    const mine = function (this: History, ...a: Parameters<History["pushState"]>) {
      try {
        if (live && a[2] != null && isExcluded(cfg, new URL(String(a[2]), location.href).pathname)) stop();
      } catch {
        /* the page's own mistake, for the browser to report */
      }
      return orig.apply(this, a);
    };
    history[k] = mine;
    undo.push(() => history[k] === mine && (history[k] = orig));
  }
  const onPop = () => void allowed();
  addEventListener("popstate", onPop, true);
  undo.push(() => removeEventListener("popstate", onPop, true));

  const onClick = (e: MouseEvent) => {
    const el = e.composedPath()[0];
    if (el instanceof Element) probe.clicked(epochOf(e.timeStamp), el);
  };
  addEventListener("click", onClick, { capture: true, passive: true });
  undo.push(() => removeEventListener("click", onClick, true));
  const heard = (e: Event) => push({ k: "p", s: (e as CustomEvent<string>).detail });
  document.addEventListener(BIND, heard);
  autopsyProbe(BIND, 0, "transparent", "event");
  undo.push(() => {
    document.dispatchEvent(new CustomEvent(`${BIND}:off`));
    document.removeEventListener(BIND, heard);
  });
  for (const x of g.early.splice(0)) push({ k: "p", s: JSON.stringify([{ type: "console", epoch: x.epoch, level: "error", text: (x.rejection ? "Uncaught (in promise) " : "") + x.stack, location: null, isException: true }]) });

  const picture = () => record({
    emit: (e) => push({ k: "e", e }),
    blockSelector: PICTURES.split(",").map((t) => `${t}:not([data-witness-show])`).join(",") + ",[data-witness-block]" + (cfg.block ? `,${cfg.block}` : ""),
    maskTextSelector: "*",
    maskTextFn: (t, el) => {
      if (el?.closest("textarea,[contenteditable]")) return "";
      return el?.closest("[data-witness-show]") ? SHOWN + t : maskText(t);
    },
    maskAllInputs: true,
    maskInputFn: () => "",
    slimDOMOptions: { script: true, comment: true, headFavicon: true, headWhitespace: true, headMetaSocial: true, headMetaRobots: true, headMetaHttpEquiv: true, headMetaVerification: true, headMetaAuthorship: true, headMetaDescKeywords: true },
    sampling: { mousemove: 100, scroll: 150, media: 800, input: "last" },
    recordCanvas: false,
    collectFonts: false,
    inlineImages: false,
    errorHandler: () => true,
  });
  // Its own turn, so that starting up is several short tasks.
  setTimeout(() => {
    if (!allowed()) return;
    const end = picture();
    if (end) undo.push(end);
  });

  timer = window.setInterval(() => void send(), SEND_EVERY);
  const leave = () => {
    if (document.visibilityState !== "hidden") {
      if (torn && allowed()) record.takeFullSnapshot(true);
      torn = false;
      return;
    }
    run(20);
    void send(true);
  };
  document.addEventListener("visibilitychange", leave);
  undo.push(() => document.removeEventListener("visibilitychange", leave));
}

const g = (window as unknown as { witness?: WitnessGlobal }).witness;
if (g) {
  try {
    start(g);
  } catch {
    g.stop?.();
  }
}
