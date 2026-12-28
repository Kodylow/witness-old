/** Performance observers (LoAF, layout-shift, LCP, FCP, event timing), visibility, and post-input DOM echo. */
import { D, W, ct, ctx, inkEl, interactive, ms, st, vh, vw } from "./dom";
import type {
  PerformanceEventEntryLike,
  PerformanceLcpEntryLike,
  PerformanceLoafEntryLike,
  PerformanceShiftEntryLike,
  ProbeRuntime,
} from "./types";

/** Attributes that say what a control or panel shows now. */
const ANSWER_ATTRS = ["class", "hidden", "open", "disabled", "checked", "selected", "value", "src", "srcset", "d", "fill", "href", "inert", "data-state", ...["expanded", "checked", "selected", "pressed", "hidden", "busy", "current", "invalid", "valuenow", "label"].map((a) => `aria-${a}`)];

export function installPerf(rt: ProbeRuntime): void {
  const { isTop, epochOf, emit, listen, onRearm, observe, wrap } = rt;

  if (isTop) {
    if (D.visibilityState === "hidden") emit({ type: "vis", epoch: Date.now(), hidden: true });
    listen(D, "visibilitychange" as "load", () => emit({ type: "vis", epoch: Date.now(), hidden: D.visibilityState === "hidden" }));
    onRearm(() => {
      if (D.visibilityState === "hidden") emit({ type: "vis", epoch: Date.now(), hidden: true });
    });
  }

  if (
    !observe("long-animation-frame", (list) => {
      for (const e of list.getEntries() as PerformanceLoafEntryLike[]) {
        const scripts = ((e.scripts as Array<Record<string, unknown>>) || []).map((s) => ({
          sourceURL: String(s.sourceURL || ""),
          functionName: String(s.sourceFunctionName || ""),
          invokerType: String(s.invokerType || ""),
          invoker: String(s.invoker || ""),
          durationMs: Number(s.duration || 0),
          charPosition: Number(s.sourceCharPosition ?? -1),
          ...(Number(s.forcedStyleAndLayoutDuration) > 0 ? { forcedLayoutMs: Number(s.forcedStyleAndLayoutDuration) } : {}),
        }));
        emit({ type: "loaf", epoch: epochOf(e.startTime), durationMs: e.duration, blockingMs: Number(e.blockingDuration || 0), renderStartEpoch: e.renderStart ? epochOf(e.renderStart) : null, scripts });
      }
    })
  ) {
    observe("longtask", (list) => {
      for (const e of list.getEntries()) emit({ type: "loaf", epoch: epochOf(e.startTime), durationMs: e.duration, blockingMs: Math.max(0, e.duration - 50), renderStartEpoch: null, scripts: [] });
    });
  }

  observe("layout-shift", (list) => {
    if (!isTop) return;
    const w = vw();
    const h = vh();
    for (const e of list.getEntries() as PerformanceShiftEntryLike[]) {
      const sources: unknown[] = [];
      const prevRects: ([number, number, number, number] | null)[] = [];
      for (const s of (e.sources || []).slice(0, 5)) {
        const c = ctx(s.node, s.currentRect);
        if (!c) continue;
        sources.push(c);
        const p = s.previousRect;
        prevRects.push(p && (p.width || p.height) ? [p.left / w, p.top / h, p.width / w, p.height / h] : null);
      }
      emit({ type: "shift", epoch: epochOf(e.startTime), value: Number(e.value), hadRecentInput: Boolean(e.hadRecentInput), sources, ...(prevRects.some(Boolean) ? { prevRects } : {}) });
    }
  });

  /** Every candidate so far, [when, how big]: a late one only slightly bigger, or an offer popping up, isn't the main content arriving. */
  const sizes: [number, number][] = [];
  observe("largest-contentful-paint", (list) => {
    if (!isTop) return;
    const es = list.getEntries() as PerformanceLcpEntryLike[];
    for (const e of es) sizes.push([e.startTime, e.size ?? 0]);
    const last = es[es.length - 1];
    if (last) emit({ type: "lcp", epoch: epochOf(Number(last.renderTime || last.loadTime || last.startTime)), element: ctx(last.element), sinceNavMs: Math.round(last.startTime), mainMs: Math.round(sizes.find((s) => s[1] * 3 >= (last.size ?? 0))![0]) });
  });

  observe("paint", (list) => {
    for (const e of list.getEntries()) if (e.name === "first-contentful-paint") emit({ type: "fcp", epoch: epochOf(e.startTime) });
  });

  observe(
    "event",
    (list) => {
      if (!isTop) return;
      for (const e of list.getEntries() as PerformanceEventEntryLike[]) {
        if (!e.interactionId || e.duration < 40) continue;
        const ps = Number(e.processingStart);
        const pe = Number(e.processingEnd);
        emit({ type: "event", epoch: epochOf(e.startTime), name: e.name, durationMs: e.duration, inputDelayMs: Math.max(0, ps - e.startTime), processingMs: Math.max(0, pe - ps), presentationDelayMs: Math.max(0, e.startTime + e.duration - pe), target: ctx(interactive(e.target ?? null)) });
      }
    },
    { durationThreshold: 16 },
  );

  if (isTop) {
    // The page's own word that it answered: its first change of content after an input. The recording says it
    // includes attributes (a class, aria-checked): without that, a change of style alone can't be told from
    // the pressed look of a button.
    const say = () => emit({ type: "env", epoch: Date.now(), attrs: true });
    say();
    onRearm(say);
    let armedAt = -Infinity;
    let obs = false;
    let dt: ReturnType<typeof setTimeout> | null = null;
    let control: Element | null = null;
    /** Between the press and the click: a menu can open on the press. */
    let pressing = false;
    let early = false;
    const disarm = () => {
      armedAt = -Infinity;
      if (dt) ct(dt);
      dt = null;
      if (obs) ((obs = false), mo.disconnect());
    };
    const hit = () => {
      disarm();
      if (pressing) early = true;
      else emit({ type: "dom", epoch: epochOf(ms()) });
    };
    const ours = (n: Node | null | undefined) => !!(n as Element | null)?.hasAttribute?.("data-autopsy-flash") || inkEl(n as EventTarget | null);
    /** A ripple or a pressed look drawn with empty elements inside the control isn't its answer. */
    /** Where every change of style counts: the control, and the web components it is in. */
    let inSight: Node[] = [];
    const plain = (n: Node) => n.nodeType === 1 && /^(SPAN|DIV|I)$/.test((n as Element).tagName) && !n.textContent && !(n as Element).querySelector("svg,img,canvas");
    /** The part of a style that says how something looks, not where it is: pages move things by style all the time. */
    const paint = (css: string | null) => (css?.match(/(?:^|;)\s*(?:background|color|fill|stroke|border|outline|filter|display|visibility|--)[^;]*/g) ?? []).join();
    const answers = (m: MutationRecord) => {
      const el = (m.target.nodeType === 1 ? m.target : m.target.parentElement) as Element | null;
      if (m.attributeName === "style" && el && !inSight.some((n) => n.contains(el)) && paint(m.oldValue) === paint(el.getAttribute("style"))) return false;
      if (ours(el) || ours(m.addedNodes[0]) || ours(m.removedNodes[0])) return false;
      const within = !!el && !!control?.contains(el);
      if (within && (pressing || (m.type === "childList" && [...m.addedNodes, ...m.removedNodes].every(plain)))) return false;
      // How the page notes the kind of input (a keyboard, a pointer) on its root, but its colors are set there too.
      return m.type !== "attributes" || m.attributeName === "style" || (el !== D.documentElement && el !== D.body);
    };
    const mo = new MutationObserver((list) => {
      if (ms() - armedAt > 10_000) return disarm();
      if (list.some(answers)) hit();
    });
    rt.reg().offs.push(disarm);
    const arm = (e: Event) => {
      if (!e.isTrusted) return;
      if (e.type === "click" && early) {
        early = pressing = false;
        return void emit({ type: "dom", epoch: epochOf(e.timeStamp) + 1 });
      }
      early = false;
      pressing = e.type === "pointerdown";
      if (pressing || e.type === "click") control = interactive(e.target);
      else control = e.target as Element | null;
      armedAt = ms();
      const what = { childList: true, subtree: true, characterData: true, attributes: true, attributeOldValue: true, attributeFilter: [...ANSWER_ATTRS, "style"] };
      obs = true;
      inSight = [];
      // A change of color alone can be as bright as before, and then the video's frames don't tell of it.
      mo.observe(D, what);
      // Inside the control all of its style counts; a web component's insides are out of the document's sight.
      if (control?.nodeType === 1 && control !== D.body && control !== D.documentElement) inSight.push(control);
      for (const n of e.composedPath()) if ((n as ShadowRoot).host) (mo.observe(n as ShadowRoot, what), inSight.push(n as ShadowRoot));
      if (dt) ct(dt);
      dt = st(disarm, 10_100);
    };
    for (const ev of ["pointerdown", "click", "keydown", "submit"] as const) listen(W, ev, arm, { capture: true, passive: true });
    // The page pressing for the person: a file picker, a download, another tab. The browser answers those, and
    // nothing of it is on the page (the link is often not even in it).
    wrap(HTMLElement.prototype, "click", (orig) =>
      function (this: HTMLElement) {
        if (rt.isEnabled() && armedAt > 0 && this.matches("input[type=file],a[download],a[target]")) hit();
        return orig.call(this);
      });
    // A sound is an answer nothing on the screen shows.
    const sounded = <A extends unknown[], R>(orig: (...a: A) => R) =>
      function (this: { muted?: boolean }, ...a: A): R {
        if (rt.isEnabled() && ms() - armedAt < 1000 && !this.muted) hit();
        return orig.apply(this, a);
      };
    wrap(HTMLMediaElement.prototype, "play", sounded);
    if (typeof AudioScheduledSourceNode === "function") {
      wrap(AudioScheduledSourceNode.prototype, "start", sounded);
      wrap(AudioBufferSourceNode.prototype, "start", sounded);
    }
    // The browser took over: a file picker, a print sheet, another tab, or an embedded page that was clicked.
    listen(W, "blur", (e) => void (e.target === W && ms() - armedAt < 1000 && hit()));
    const echo = (e: Event) => {
      if (!e.isTrusted) return;
      if (e.type === "focusin") {
        const el = e.target as HTMLElement | null;
        if (!el || el.nodeType !== 1 || (!el.isContentEditable && el.tagName !== "TEXTAREA" && !(el.tagName === "INPUT" && /^(text|search|email|url|tel|password|number|)$/.test((el as HTMLInputElement).type || "")))) return;
      }
      requestAnimationFrame(() => emit({ type: "dom", epoch: epochOf(ms()) }));
    };
    listen(W, "input", echo, { capture: true, passive: true });
    listen(W, "focusin", echo, { capture: true, passive: true });
  }
}
