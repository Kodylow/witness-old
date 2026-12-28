/** Page-world network (resource timing, fetch, XHR), live connections (WebSocket, EventSource), and console capture. */
import { printed } from "../console-text";
import { bodyHead, jsonHead } from "./bounded";
import { P, W, absUrl, ct, ms, st } from "./dom";
import type { ProbeRuntime } from "./types";

const BODY_MAX = 2000;
const REQ_H = new Set("accept cache-control content-length content-type if-match if-modified-since if-none-match pragma x-requested-with".split(" "));
const RES_H = new Set(
  "access-control-allow-credentials access-control-allow-headers access-control-allow-methods access-control-allow-origin age cache-control cf-cache-status content-encoding content-length content-type etag expires last-modified ratelimit-limit ratelimit-remaining ratelimit-reset retry-after server-timing vary x-cache x-correlation-id x-ratelimit-limit x-ratelimit-remaining x-ratelimit-reset x-request-id".split(" "),
);
const ERR_SHAPE = /"(?:errors|error|errorMessage|error_message)"\s*:\s*(?!null\b|false\b|""|\[\s*\]|\{\s*\})|"(?:success|ok)"\s*:\s*false\b|"status"\s*:\s*"(?:error|fail)"/;
const TYPES: Record<string, string> = { script: "Script", link: "Stylesheet", css: "Stylesheet", img: "Image", image: "Image", navigation: "Document", iframe: "Document", font: "Font", video: "Media", audio: "Media", beacon: "Ping" };

export function installNetwork(rt: ProbeRuntime): void {
  const { isTop, transport, epochOf, emit, listen, wrap, onRearm, observe } = rt;
  const now = () => epochOf(ms());

  if (transport === "event") {
    let n = 0;
    rt.sendNav();
    const wrapped = new Map<string, number[]>();
    const note = (url: string, start: number) => {
      const l = wrapped.get(url);
      if (l) (l.length >= 20 && l.shift(), l.push(start));
      else {
        wrapped.set(url, [start]);
        if (wrapped.size > 300) wrapped.delete(wrapped.keys().next().value!);
      }
    };
    rt.reg().offs.push(() => wrapped.clear());

    observe("resource", (list) => {
      for (const e of list.getEntries() as PerformanceResourceTiming[]) {
        if (/^(data|blob):/.test(e.name)) continue;
        const api = e.initiatorType === "fetch" || e.initiatorType === "xmlhttprequest";
        const start = epochOf(e.startTime);
        if (api && wrapped.get(e.name)?.some((t) => Math.abs(t - start) < 150)) continue;
        emit({ type: "req", id: `t${++n}`, url: e.name, method: "GET", resourceType: api ? (e.initiatorType === "fetch" ? "Fetch" : "XHR") : (TYPES[e.initiatorType] ?? "Other"), startEpoch: start, endEpoch: epochOf(e.responseEnd), status: e.responseStatus || null, failed: false, errorText: null, size: e.transferSize || e.encodedBodySize || null, ttfb: e.responseStart > 0 ? e.responseStart - e.startTime : null });
      }
    });

    type H = Record<string, string>;
    const errBody = (s?: string) => {
      const t = s?.trimStart();
      return t && (t[0] === "{" || t[0] === "[") && ERR_SHAPE.test(t.slice(0, BODY_MAX)) ? s : undefined;
    };
    const pick = (allow: Set<string>, each: (add: (k: string, v: string) => void) => void): H | undefined => {
      let out: H | undefined;
      try {
        each((k, v) => allow.has((k = k.toLowerCase())) && ((out ??= {})[k] = String(v).slice(0, 200)));
      } catch {
        /* ignore */
      }
      return out;
    };
    type Req = { id: string; url: string; method: string; resourceType: string; start: number; reqH?: H };
    const done = (r: Req, status: number | null, failed: boolean, errorText: string | null, body?: string, resH?: H, end = now()) =>
      emit({ type: "req", id: r.id, url: r.url, method: r.method, resourceType: r.resourceType, startEpoch: r.start, endEpoch: end, status, failed, errorText, size: null, ttfb: null, ...(body ? { body: body.slice(0, BODY_MAX) } : {}), ...(r.reqH || resH ? { headers: { ...(r.reqH ? { request: r.reqH } : {}), ...(resH ? { response: resH } : {}) } } : {}) });

    let inFetch = false;
    if (typeof W.fetch === "function") {
      wrap(W, "fetch", (of) =>
        function (this: unknown, input: RequestInfo | URL, init?: RequestInit) {
          if (!rt.isEnabled() || inFetch) return of.call(this, input, init);
          const sh = init?.headers ?? (input instanceof Request ? input.headers : undefined);
          const reqH = sh && pick(REQ_H, (add) => new Headers(sh).forEach((v, k) => add(k, v)));
          const req: Req = { id: `f${++n}`, url: absUrl(typeof input === "string" ? input : input instanceof URL ? input.href : input.url), method: String(init?.method || (input instanceof Request ? input.method : "GET")).toUpperCase(), resourceType: "Fetch", start: now(), ...(reqH ? { reqH } : {}) };
          note(req.url, req.start);
          inFetch = true;
          let p: Promise<Response>;
          try {
            p = of.call(this, input, init);
          } finally {
            inFetch = false;
          }
          p.then(
            (res) => {
              const at = now();
              const resH = pick(RES_H, (add) => res.headers.forEach((v, k) => add(k, v)));
              const json = res.status >= 200 && res.status < 300 && /json|graphql/i.test(resH?.["content-type"] ?? "");
              if (res.status >= 400 || json) {
                bodyHead(res, BODY_MAX).then(
                  (b) => done(req, res.status, false, null, res.status >= 400 ? b : errBody(b), resH, at),
                  () => done(req, res.status, false, null, undefined, resH, at),
                );
              } else done(req, res.status, false, null, undefined, resH, at);
            },
            (err: unknown) => done(req, null, true, (err as Error)?.name === "AbortError" ? "net::ERR_ABORTED" : `net::ERR_FAILED (${String((err as Error)?.message ?? err)})`),
          );
          return p;
        } as typeof fetch,
      );
    }

    const meta = new WeakMap<XMLHttpRequest, Req>();
    let inXhr = false;
    const XP = XMLHttpRequest.prototype;
    wrap(XP, "open", (XO) =>
      function (this: XMLHttpRequest, method: string, url: string | URL) {
        // eslint-disable-next-line prefer-rest-params
        const args = Array.from(arguments);
        if (!rt.isEnabled() || inXhr) return (XO as (...a: unknown[]) => void).apply(this, args);
        meta.set(this, { id: `x${++n}`, url: absUrl(url), method: String(method).toUpperCase(), resourceType: "XHR", start: 0 });
        inXhr = true;
        try {
          return (XO as (...a: unknown[]) => void).apply(this, args);
        } finally {
          inXhr = false;
        }
      } as typeof XO,
    );
    wrap(XP, "setRequestHeader", (XH) =>
      function (this: XMLHttpRequest, name: string, value: string) {
        const m = rt.isEnabled() && !inXhr ? meta.get(this) : undefined;
        if (m && REQ_H.has(name.toLowerCase())) (m.reqH ??= {})[name.toLowerCase()] = String(value).slice(0, 200);
        return XH.call(this, name, value);
      },
    );
    wrap(XP, "send", (XS) =>
      function (this: XMLHttpRequest, body?: Document | XMLHttpRequestBodyInit | null) {
        const m = rt.isEnabled() && !inXhr ? meta.get(this) : undefined;
        if (m) {
          meta.delete(this);
          m.start = now();
          note(m.url, m.start);
          let aborted = false;
          this.addEventListener("abort", () => (aborted = true));
          this.addEventListener("loadend", () => {
            if (aborted) return done(m, null, true, "net::ERR_ABORTED");
            if (!this.status) return done(m, null, true, "net::ERR_FAILED");
            const resH = pick(RES_H, (add) => {
              for (const l of this.getAllResponseHeaders().split(/\r?\n/)) {
                const c = l.indexOf(":");
                if (c > 0) add(l.slice(0, c).trim(), l.slice(c + 1).trim());
              }
            });
            const rt2 = this.responseType;
            let text: string | undefined;
            if (this.status >= 400) text = rt2 === "" || rt2 === "text" ? this.responseText.slice(0, BODY_MAX) : undefined;
            else if (this.status >= 200 && this.status < 300 && /json|graphql/i.test(resH?.["content-type"] ?? "")) {
              try {
                text = errBody(rt2 === "" || rt2 === "text" ? this.responseText.slice(0, BODY_MAX) : rt2 === "json" && this.response ? jsonHead(this.response, BODY_MAX) : undefined);
              } catch {
                /* ignore */
              }
            }
            done(m, this.status, false, null, text, resH);
          });
        }
        inXhr = true;
        try {
          return XS.call(this, body);
        } finally {
          inXhr = false;
        }
      },
    );

    const brief = (a: unknown, max: number): string => {
      if (typeof a === "string") return a.slice(0, max);
      if (a instanceof Error) return (a.stack || `${a.name}: ${a.message}`).slice(0, max);
      if (a === null || typeof a !== "object") return String(a).slice(0, max);
      if (typeof Node === "function" && a instanceof Node) return `<${(a as Element).tagName?.toLowerCase() ?? a.nodeName}>`;
      try {
        return jsonHead(a, max);
      } catch {
        return String(a).slice(0, max);
      }
    };

    let inConsole = false;
    let logs = 0;
    for (const level of ["error", "warn", "log", "info"] as const) {
      const plain = /[og]$/.test(level); // log and info
      wrap(console, level, (orig) =>
        function (this: Console, ...args: unknown[]) {
          if (rt.isEnabled() && !inConsole && !(plain && logs > 3000)) {
            inConsole = true;
            try {
              const lim = plain ? 1000 : 4000;
              const text = printed(args.map((x) => brief(x, plain ? lim : 500))).slice(0, lim);
              if (!text.startsWith("[autopsy]")) {
                emit({ type: "console", epoch: now(), level: level === "warn" ? "warning" : level, text: plain && ++logs > 3000 ? "Autopsy stopped recording console.log after 3000 messages." : text, location: null, isException: false });
              }
            } catch {
              /* ignore */
            }
            try {
              return orig.apply(this, args);
            } finally {
              inConsole = false;
            }
          }
          return orig.apply(this, args);
        },
      );
    }
    onRearm(() => (logs = 0));
    listen(W, "error", (e) => e instanceof ErrorEvent && emit({ type: "console", epoch: epochOf(e.timeStamp), level: "error", text: (e.error as Error | undefined)?.stack || `Uncaught ${e.message}`, location: e.filename ? `${e.filename.split("/").pop()}:${e.lineno}:${e.colno}` : null, isException: true }), true);
    listen(W, "unhandledrejection", (e) => emit({ type: "console", epoch: epochOf(e.timeStamp), level: "error", text: `Uncaught (in promise) ${(e.reason as Error | undefined)?.stack || String(e.reason)}`, location: null, isException: true }));
  }

  // ---- live connections (WebSocket, EventSource) ----
  type Close = { epoch: number; code: number | null; reason: string; clean: boolean; by: "page" | "server" | "error" };
  type Conn = { id: string; kind: "WebSocket" | "EventSource"; url: string; start: number; open: number | null; adopted: boolean; errors: number; byPage: boolean; done: boolean; sN: number; sB: number; rN: number; rB: number; at: number };
  const pid = Math.random().toString(36).slice(2, 7);
  let k = 0;
  const conns = new WeakMap<object, Conn>();
  const open = new Set<Conn>();
  const sizeOf = (d: unknown): number => (typeof d === "string" ? d.length : d instanceof Blob ? d.size : d instanceof ArrayBuffer || ArrayBuffer.isView(d) ? d.byteLength : 0);
  const report = (c: Conn, close: Close | null = null) =>
    emit({ type: "req", id: c.id, url: c.url, method: "GET", resourceType: c.kind, startEpoch: c.start, endEpoch: close ? close.epoch : null, status: c.open != null ? (c.kind === "WebSocket" ? 101 : 200) : null, failed: !!close && c.open == null, errorText: close && c.open == null ? `${c.kind} connection failed` : null, size: null, ttfb: c.open != null ? Math.max(0, c.open - c.start) : null, live: { openEpoch: c.open, ...(c.adopted ? { adopted: true } : {}), close, ...(c.errors ? { errors: c.errors } : {}) } });
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  const flushOne = (c: Conn) => {
    if (!c.sN && !c.rN) return;
    emit({ type: "live", id: c.id, epoch: c.at, s: [c.sN, c.sB], r: [c.rN, c.rB] });
    c.sN = c.sB = c.rN = c.rB = 0;
  };
  const flushAll = () => ((flushTimer = null), open.forEach(flushOne));
  const count = (c: Conn, sent: boolean, data: unknown) => {
    if (!rt.isEnabled() || c.done) return;
    if (!c.sN && !c.rN) c.at = now();
    const b = sizeOf(data);
    if (sent) (c.sN++, (c.sB += b));
    else (c.rN++, (c.rB += b));
    flushTimer ??= st(flushAll, 1000);
  };
  const finish = (c: Conn, close: Omit<Close, "epoch">) => {
    if (c.done) return;
    flushOne(c);
    c.done = true;
    open.delete(c);
    if (rt.isEnabled()) report(c, { epoch: now(), ...close });
  };
  const track = (target: EventTarget, kind: Conn["kind"], url: unknown, adopted: boolean): Conn => {
    const t = now();
    const c: Conn = { id: `${kind === "WebSocket" ? "ws" : "es"}${pid}-${++k}`, kind, url: absUrl(url), start: t, open: adopted ? t : null, adopted, errors: 0, byPage: false, done: false, sN: 0, sB: 0, rN: 0, rB: 0, at: 0 };
    conns.set(target, c);
    open.add(c);
    target.addEventListener("open", () => c.open == null && !c.done && ((c.open = now()), rt.isEnabled() && report(c)));
    target.addEventListener("message", (e) => count(c, false, (e as MessageEvent).data));
    target.addEventListener("error", () => {
      if (c.done) return;
      c.errors++;
      if (kind === "EventSource" && (target as EventSource).readyState === 2) finish(c, { code: null, reason: "", clean: false, by: "error" });
    });
    if (kind === "WebSocket") target.addEventListener("close", (e) => finish(c, { code: (e as CloseEvent).code, reason: String((e as CloseEvent).reason || "").slice(0, 120), clean: (e as CloseEvent).wasClean, by: c.byPage ? "page" : !(e as CloseEvent).wasClean ? "error" : "server" }));
    if (rt.isEnabled()) report(c);
    return c;
  };

  let inCtor = false;
  for (const kind of ["WebSocket", "EventSource"] as const) {
    const w = W as unknown as Record<string, unknown>;
    if (typeof w[kind] !== "function") continue;
    wrap(w, kind, (Orig) => {
      const O = Orig as unknown as new (...a: unknown[]) => EventTarget;
      const Wr = function (this: unknown, ...args: unknown[]) {
        if (!new.target) return (O as unknown as (...a: unknown[]) => unknown).apply(this, args);
        const outer = !inCtor;
        inCtor = true;
        let inst: EventTarget;
        try {
          inst = Reflect.construct(O, args, new.target === Wr ? O : new.target) as EventTarget;
        } finally {
          if (outer) inCtor = false;
        }
        if (outer && rt.isEnabled() && !conns.has(inst)) {
          try {
            const c = track(inst, kind, args[0], false);
            if (kind === "EventSource") {
              const add = inst.addEventListener;
              const seen = new Set(["open", "error", "message"]);
              Object.defineProperty(inst, "addEventListener", {
                configurable: true,
                writable: true,
                value(this: EventTarget, type: string, ...rest: unknown[]) {
                  if (typeof type === "string" && !seen.has(type)) (seen.add(type), add.call(this, type, (e: Event) => count(c, false, (e as MessageEvent).data)));
                  return (add as (...a: unknown[]) => void).call(this, type, ...rest);
                },
              });
            }
          } catch {
            /* ignore */
          }
        }
        return inst;
      };
      Wr.prototype = O.prototype;
      Object.setPrototypeOf(Wr, O);
      return Wr as unknown as typeof Orig;
    });
  }

  let inLive = false;
  if (typeof WebSocket === "function") {
    wrap(WebSocket.prototype, "send", (os) =>
      function (this: WebSocket, data: string | ArrayBufferLike | Blob | ArrayBufferView) {
        if (rt.isEnabled() && !inLive) {
          inLive = true;
          try {
            const c = conns.get(this) ?? (this.readyState === 1 ? track(this, "WebSocket", this.url, true) : null);
            if (c) count(c, true, data);
          } finally {
            inLive = false;
          }
        }
        return os.call(this, data);
      },
    );
    wrap(WebSocket.prototype, "close", (oc) =>
      function (this: WebSocket, ...args: unknown[]) {
        const c = conns.get(this);
        if (c) c.byPage = true;
        return (oc as (...a: unknown[]) => void).apply(this, args);
      } as typeof oc,
    );
  }
  if (typeof EventSource === "function") {
    wrap(EventSource.prototype, "close", (oc) =>
      function (this: EventSource) {
        const c = conns.get(this);
        if (c) finish(c, { code: null, reason: "", clean: true, by: "page" });
        return oc.call(this);
      },
    );
  }
  onRearm(() => {
    for (const c of open) {
      c.id = `${c.kind === "WebSocket" ? "ws" : "es"}${pid}-${++k}`;
      c.start = now();
      if (c.open != null) ((c.open = c.start), (c.adopted = true));
      c.sN = c.sB = c.rN = c.rB = 0;
      report(c);
    }
  });
  rt.reg().offs.push(() => (flushTimer && ct(flushTimer), (flushTimer = null)));
  listen(W, "pagehide", flushAll);
}
