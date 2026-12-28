/** Light/always-on probe: cursor, viewport, interactive regions, deferred input, SPA nav, and sync flash. */
import { D, W, afterFrame, ct, ctx, ga, gcs, idleAfterFrame, inkEl, inspecting, interactive, ms, r4, rect, sa, hidden, reader, st, vh, vw } from "./dom";
import type { ProbeRuntime } from "./types";

export function installBase(rt: ProbeRuntime): (id: string) => void {
  const { isTop, bindingName, flashPx, flashColor, transport, epochOf, emit, flush, listen, wrap } = rt;
  const isLight = rt.isLight;
  let curW = vw();
  let curH = vh();

  if (isTop && transport === "event") {
    D.addEventListener(`${bindingName}:inspect-took`, () => (rt.inspectTook = true));
    D.addEventListener(`${bindingName}:ink-at`, (e) => {
      try {
        const d = JSON.parse(String((e as CustomEvent).detail)) as { id: string; x: number; y: number };
        const under = D.elementsFromPoint(d.x, d.y).find((x) => !inkEl(x)) ?? null;
        emit({ type: "mark-el", id: String(d.id), el: ctx(under && interactive(under)) });
      } catch {
        /* ignore */
      }
    });
  }

  emit({ type: "hello", epoch: Date.now(), url: location.href, top: isTop, viewport: { width: W.innerWidth, height: W.innerHeight, devicePixelRatio: W.devicePixelRatio } });

  // ---- deferred input queue (zero sync layout/DOM walks during click/keydown/submit) ----
  type Pending = { epoch: number; type: "click" | "keydown" | "submit"; el: EventTarget | null; point?: [number, number]; key?: string; alreadySelected?: boolean };
  const q: Pending[] = [];
  let sched = false;
  let fb: ReturnType<typeof setTimeout> | undefined;
  const drain = () => {
    sched = false;
    ct(fb);
    for (const p of q.splice(0)) {
      emit({
        type: "input",
        epoch: p.epoch,
        input: { type: p.type, ...(p.key !== undefined ? { key: p.key } : {}), target: ctx(p.el), ...(p.point ? { point: p.point } : {}), ...(p.alreadySelected ? { alreadySelected: true } : {}) },
      });
    }
  };
  const queueInput = (p: Pending) => {
    q.push(p);
    if (sched) return;
    sched = true;
    afterFrame(drain);
    fb = st(drain, 50);
  };
  addEventListener("pagehide", drain);
  // A page that can be gone back to is let go of before its pagehide reaches a DevTools session: the click that leaves it has to be sent earlier.
  if (rt.transport !== "event") addEventListener("beforeunload", drain);

  // ---- cursor, viewport, and interactive regions ----
  const moveAt = (epoch: number, x: number, y: number) => emit({ type: "cursor", epoch, x: r4(x / curW), y: r4(y / curH) });
  let lastMove = -Infinity;
  let trailing: ReturnType<typeof setTimeout> | null = null;
  let tT = 0;
  let tX = 0;
  let tY = 0;
  const move = (t: number, x: number, y: number) => ((lastMove = t), moveAt(epochOf(t), x, y));

  if (isTop) {
    listen(
      W,
      "pointermove",
      (e) => {
        if (!e.isTrusted) return;
        if (e.timeStamp - lastMove >= (isLight() ? 16 : 33)) {
          if (trailing) ct(trailing);
          trailing = null;
          move(e.timeStamp, e.clientX, e.clientY);
        } else {
          tT = e.timeStamp;
          tX = e.clientX;
          tY = e.clientY;
          trailing ??= st(() => ((trailing = null), move(tT, tX, tY)), 40);
        }
      },
      { capture: true, passive: true },
    );

    const followed = new WeakSet<HTMLIFrameElement>();
    listen(
      W,
      "pointerout",
      (e) => {
        if (!e.isTrusted) return;
        const to = e.relatedTarget;
        if (!to) return emit({ type: "cursor", epoch: epochOf(e.timeStamp), x: null, y: null });
        if (!(to instanceof HTMLIFrameElement)) return;
        try {
          const fw = to.contentWindow as (Window & typeof globalThis) | null;
          if (!fw?.document) throw 0;
          if (!followed.has(to)) {
            followed.add(to);
            let last = -Infinity;
            listen(
              fw,
              "pointermove",
              (ev) => {
                if (ev.timeStamp - last < (isLight() ? 16 : 33)) return;
                last = ev.timeStamp;
                const r = rect(to);
                moveAt(epochOf(ms() - fw.performance.now() + ev.timeStamp), r.left + to.clientLeft + ev.clientX, r.top + to.clientTop + ev.clientY);
              },
              { capture: true, passive: true },
            );
          }
        } catch {
          emit({ type: "cursor", epoch: epochOf(e.timeStamp), x: null, y: null });
        }
      },
      { capture: true, passive: true },
    );

    let rz: ReturnType<typeof setTimeout> | null = null;
    listen(W, "resize", (e) => {
      rt.lastMoveAt = e.timeStamp;
      curW = vw();
      curH = vh();
      if (rz) ct(rz);
      rz = st(() => emit({ type: "viewport", epoch: epochOf(e.timeStamp), width: W.innerWidth, height: W.innerHeight }), 60);
    });

    // ---- lightweight interactive regions ----
    let interTimer: ReturnType<typeof setTimeout> | null = null;
    let lastInterJson = "[]";
    const isPriv = (el: Element) =>
      inkEl(el) ||
      (el.tagName === "INPUT" && /^(password|hidden)$/.test((el as HTMLInputElement).type)) ||
      /password|cc-|one-time-code/i.test(ga(el, "autocomplete")!) ||
      !!el.closest?.("[data-private],[data-autopsy-private],autopsy-ink,autopsy-inspect");
    const safeText = (root: Element, max: number): string => {
      let out = "";
      const say = reader();
      const walk = (n: Node) => {
        if (out.length >= max) return;
        if (n.nodeType === 3) return void (out += say(n));
        if (n.nodeType !== 1) return;
        const el = n as Element;
        if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|TEXTAREA)$/.test(el.tagName) || (el as HTMLElement).isContentEditable) return;
        if (el !== root && (isPriv(el) || el.hasAttribute("hidden") || ga(el, "aria-hidden") === "true")) return;
        for (let c = el.firstChild; c && out.length < max; c = c.nextSibling) walk(c);
      };
      walk(root);
      return out;
    };
    const scanInteractive = () => {
      if (!rt.isEnabled() || !D.body) return;
      const t0 = ms();
      const w = vw();
      const h = vh();
      const regions: { kind: "code" | "link" | "url" | "button" | "text"; rect: [number, number, number, number]; text: string; href?: string; label?: string }[] = [];
      const seen = new Set<Element>();
      const codeEls: Element[] = [];
      const add = (el: Element, kind: "code" | "link" | "url" | "button" | "text", rawText: string, rawHref?: string, rawLabel?: string) => {
        if (regions.length >= 40 || seen.has(el) || isPriv(el)) return;
        const r = rect(el);
        if (r.width < 12 || r.height < 10 || r.right <= 0 || r.bottom <= 0 || r.left >= w || r.top >= h || ((r.width * r.height) / (w * h) > 0.88 && kind !== "code")) return;
        const cs = gcs(el);
        if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) === 0) return;
        const x0 = Math.max(0, r.left / w);
        const y0 = Math.max(0, r.top / h);
        const rw = Math.min(1, r.right / w) - x0;
        const rh = Math.min(1, r.bottom / h) - y0;
        if (rw < 0.008 || rh < 0.008) return;
        const text = (kind === "code" ? rawText.replace(/\r\n?/g, "\n").trim() : rawText.replace(/\s+/g, " ").trim()).slice(0, kind === "code" ? 1800 : 240);
        const href = rawHref && /^https?:\/\//i.test(rawHref) ? rawHref.slice(0, 500) : undefined;
        const label = rawLabel ? rawLabel.replace(/\s+/g, " ").trim().slice(0, 100) : undefined;
        if (!text && !href) return;
        seen.add(el);
        regions.push({ kind, rect: [r4(x0), r4(y0), r4(rw), r4(rh)], text: text || href || "", ...(href ? { href } : {}), ...(label && label !== text ? { label } : {}) });
      };
      const each = (sel: string, fn: (el: Element) => void) => {
        if (ms() - t0 > 2 || regions.length >= 40) return;
        const ns = D.querySelectorAll(sel);
        for (let i = 0; i < ns.length && regions.length < 40 && ((i & 7) || ms() - t0 <= 2); i++) fn(ns[i]!);
      };
      try {
        each('pre,code,[role="code"],.xterm-rows,kbd,samp', (el) => {
          if ((el.tagName === "CODE" && el.closest("pre")) || codeEls.some((p) => p.contains(el))) return;
          const txt = safeText(el, 2200);
          if (txt.trim().length >= 2) (add(el, "code", txt), seen.has(el) && codeEls.push(el));
        });
        each("a[href]", (el) => {
          const a = el as HTMLAnchorElement;
          if (!/^https?:\/\//i.test(a.href)) return;
          const txt = hidden(ga(a, "aria-label") || safeText(a, 300));
          add(a, "link", txt || a.href, a.href, txt);
        });
        each('button,[role="button"],input[type="submit"]', (b) => {
          const txt = hidden(ga(b, "aria-label") || (b as HTMLInputElement).value || safeText(b, 300));
          if (txt.trim()) add(b, "button", txt, (b.closest("a[href]") as HTMLAnchorElement | null)?.href, txt);
        });
        each("h1,h2,h3,[data-copyable],.copyable", (el) => {
          const txt = safeText(el, 300).trim();
          if (!txt || txt.length > 240 || !/https?:\/\/[^\s<>"']+|(?:[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)?#\d{1,7}\b|\bPR\s*#?\d{1,7}\b/i.test(txt)) return;
          const m = /https?:\/\/[^\s<>"']+/.exec(txt);
          add(el, m ? "url" : "text", txt, m?.[0]);
        });
      } catch {
        /* ignore */
      }
      const bodyJson = JSON.stringify(regions);
      if (bodyJson === lastInterJson) return;
      lastInterJson = bodyJson;
      emit({ type: "interactive", epoch: epochOf(t0), ...(/^https?:\/\//i.test(location.href) ? { url: location.href.slice(0, 500) } : {}), regions });
    };
    const schedInter = (delay: number) => {
      if (!rt.isEnabled()) return;
      ct(interTimer!);
      interTimer = st(() => ((interTimer = null), idleAfterFrame(scanInteractive, 300)), delay);
    };
    listen(W, "pointerup", () => schedInter(300), { capture: true, passive: true });
    listen(D, "scroll", () => schedInter(350), { capture: true, passive: true });
    for (const [ev, d] of [["resize", 350], ["popstate", 450], ["hashchange", 300]] as const) listen(W, ev, () => schedInter(d));
    if (D.readyState === "complete") schedInter(250);
    else listen(W, "load", () => schedInter(350));
    rt.reg().offs.push(() => (ct(interTimer!), (interTimer = null), (lastInterJson = "")));
    rt.reg().ons.push(() => ((lastInterJson = ""), schedInter(200)));
    rt.interactiveAtStop = () => (ct(interTimer!), (interTimer = null), scanInteractive());
  }

  // ---- input ----
  let pressed: { el: Element; selected: boolean } | null = null;
  let lastLabel: { control: Element | null; t: number } | null = null;
  listen(
    W,
    "pointerdown",
    (e) => {
      if (isTop && e.isTrusted) move(e.timeStamp, e.clientX, e.clientY);
      rt.inspectTook = false;
      const el = inkEl(e.target) ? null : interactive(e.target);
      if (!el) return void (pressed = null);
      const inp = ((el as HTMLLabelElement).control ?? el) as HTMLInputElement;
      const opt = el.closest("[role=tab],[role=radio],[role=option],[role=menuitemradio],[aria-current]") ?? el;
      const role = ga(opt, "role");
      const ac = ga(opt, "aria-current");
      pressed = { el, selected: (inp.type === "radio" && inp.checked) || ga(opt, "aria-selected") === "true" || ((role === "radio" || role === "menuitemradio") && ga(opt, "aria-checked") === "true") || (!!ac && ac !== "false") };
    },
    { capture: true, passive: true },
  );

  listen(
    W,
    "click",
    (e) => {
      if (!e.isTrusted || !isTop || inkEl(e.target)) return;
      if (rt.inspectTook) return void (rt.inspectTook = false);
      const me = e as MouseEvent;
      const el = interactive(e.target);
      if (el && lastLabel && lastLabel.control === el && e.timeStamp - lastLabel.t < 100) return;
      lastLabel = el instanceof HTMLLabelElement ? { control: el.control, t: e.timeStamp } : null;
      queueInput({ epoch: epochOf(e.timeStamp), type: "click", el, ...(me.clientX || me.clientY ? { point: [me.clientX / curW, me.clientY / curH] } : {}), alreadySelected: !!pressed?.selected && !!el && pressed.el === el });
    },
    { capture: true, passive: true },
  );

  listen(
    W,
    "keydown",
    (e) => {
      if (e.repeat || !e.isTrusted || !isTop || ((e.key === "Escape" || e.key === "Alt") && inspecting())) return;
      let k = e.key.length === 1 ? (e.key === " " ? "Space" : "a character") : e.key;
      if (isLight() && (e.metaKey || e.ctrlKey || e.altKey) && !/^(Meta|Control|Alt|Shift|OS)$/.test(e.key)) {
        const main = /^Key[A-Z]$/.test(e.code) ? e.code.slice(3) : /^Digit\d$/.test(e.code) ? e.code.slice(5) : e.key.length === 1 ? e.key.toUpperCase() : e.key;
        k = [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Meta", main].filter(Boolean).join("+");
      }
      queueInput({ epoch: epochOf(e.timeStamp), type: "keydown", key: k, el: e.target });
    },
    { capture: true, passive: true },
  );

  listen(W, "submit", (e) => queueInput({ epoch: epochOf(e.timeStamp), type: "submit", el: e.target }), { capture: true, passive: true });

  let lastScroll = -Infinity;
  let scrollTail: ReturnType<typeof setTimeout> | null = null;
  // Someone scrolls with a wheel, a finger, a key or the scrollbar; what they started may run on for a while.
  let hand = -Infinity;
  let theirs = -Infinity;
  for (const k of ["wheel", "touchmove", "pointerdown", "keydown"] as const) listen(W, k, (e) => e.isTrusted && (hand = e.timeStamp), { capture: true, passive: true });
  const scrolled = (ts: number) => ((lastScroll = ts), emit({ type: "input", epoch: epochOf(ts), input: { type: "scroll", target: null, ...(ts > theirs ? { by: "page" as const } : {}) } }));
  listen(
    D,
    "scroll",
    (e) => {
      const ts = (rt.lastMoveAt = e.timeStamp);
      if (ts - hand < 3000 || ts - theirs < 200) theirs = ts;
      if (scrollTail) ct(scrollTail);
      scrollTail = null;
      if (ts - lastScroll >= 500) return scrolled(ts);
      scrollTail = st(() => ((scrollTail = null), ts > lastScroll && scrolled(ts)), 150);
    },
    { capture: true, passive: true },
  );

  // ---- SPA navigations ----
  const navEmit = () => emit({ type: "nav", epoch: Date.now(), url: location.href, kind: "spa" });
  let inHist = false;
  for (const m of ["pushState", "replaceState"] as const) {
    wrap(history, m, (orig) =>
      function (this: History, ...args: Parameters<History["pushState"]>) {
        if (!rt.isEnabled() || inHist) return orig.apply(this, args);
        const before = location.href;
        inHist = true;
        try {
          return orig.apply(this, args);
        } finally {
          inHist = false;
          if (location.href !== before) navEmit();
        }
      } as History["pushState"],
    );
  }
  listen(W, "popstate", navEmit);

  // ---- sync flash ----
  return (id: string) => {
    drain();
    const isStop = /(^|-)stop(-\d+)?$/.test(id);
    if (id === "stop") rt.screenAtStop?.();
    if (isStop) rt.interactiveAtStop?.();
    const pageStop = isStop && !rt.isLight() && rt.heavyState() === "on" && rt.isEnabled() ? rt.pageAtStop : null;
    const d = D.createElement("div");
    sa(d, "data-autopsy-flash", id);
    d.style.cssText = `position:fixed;left:0;top:0;width:${flashPx}px;height:${flashPx}px;background:${flashColor};z-index:2147483647;pointer-events:none;`;
    (D.body || D.documentElement).appendChild(d);
    // trap-lint-ignore raf-timestamp: the flash's time is the frame it paints in, not how long work took
    requestAnimationFrame((ts) => {
      const epoch = epochOf(ts);
      if (pageStop) emit({ type: "page-pending", epoch });
      emit({ type: "flash", id, epoch });
      rt.clearFlushTimer();
      flush();
      st(() => d.remove(), 300);
      if (pageStop) st(() => pageStop(epoch), 0);
    });
  };
}
