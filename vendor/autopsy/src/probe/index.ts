/** In-page probe coordinator: transport, light/heavy lifecycle, plugin attachment, and re-arming. */
import { epochOf } from "../clock";
import { installBase } from "./base";
import { fieldText, holdsPrivate, holdsTyped, isFilledIn, looksSecret, privateName } from "../sensitive-field";
import { D, P, W, ct, ctx, finder, reader, selectorOf, st } from "./dom";
import { installNetwork } from "./network";
import { installPerf } from "./perf";
import { installReact } from "./react";
import type { AutopsyWindow, ProbeReg, ProbeRuntime } from "./types";

export { FLASH_COLOR, FLASH_CSS_PX, PROBE_BINDING } from "./types";
export type { ProbeElement, ProbeMessage, ReactRenders } from "./types";

const LIGHT_TYPES = new Set("hello cursor viewport input nav flash mark-el interactive".split(" "));

export function autopsyProbe(bindingName: string, flashPx: number, flashColor: string, transport: "binding" | "event" = "binding"): void {
  const w: AutopsyWindow = W;
  if (w.__autopsy?.installed) return;
  const isTop = w === w.top;
  const isEv = transport === "event";

  let queue: string[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  const clearFlushTimer = () => (ct(timer!), (timer = null));
  const flush = () => {
    timer = null;
    if (!queue.length) return;
    const fn = isEv ? (detail: string) => D.dispatchEvent(new CustomEvent(bindingName, { detail })) : ((w as unknown as Record<string, unknown>)[bindingName] as ((s: string) => void) | undefined);
    if (!fn) {
      queue = queue.slice(-5000);
      timer = st(flush, 250);
      return;
    }
    const b = queue;
    queue = [];
    fn(`[${b.join(",")}]`);
  };

  let enabled = true;
  let light = isEv && w.__autopsyLight === true;
  const reg = (): ProbeReg => ({ ons: [], ears: [], offs: [] });
  const base = reg();
  const heavy = reg();
  const run = (fs: (() => void)[]) => fs.forEach((f) => f());
  let activeReg = base;
  let heavyState: "none" | "on" | "off" = "none";
  const rearms: (() => void)[] = [];
  const plugins = new Set<string>();
  let navSent = false;
  const pendingPlugins: ((rt: ProbeRuntime) => void)[] = [];

  const listen: ProbeRuntime["listen"] = (t, type, fn, opts) => {
    const hear = () => t.addEventListener(type, fn as EventListener, opts);
    hear();
    activeReg.ears.push(hear);
    activeReg.offs.push(() => t.removeEventListener(type, fn as EventListener, opts));
  };
  const watch: ProbeRuntime["watch"] = (mo, target, init) => {
    const on = () => mo.observe(target, init);
    on();
    activeReg.ons.push(on);
    activeReg.offs.push(() => mo.disconnect());
  };
  const wrap: ProbeRuntime["wrap"] = (obj, key, make) => {
    let prev = obj[key];
    let mine = make(prev);
    obj[key] = mine;
    if (!isEv) return;
    activeReg.offs.push(() => obj[key] === mine && (obj[key] = prev));
    activeReg.ons.push(() => {
      if (obj[key] === mine) return;
      prev = obj[key];
      obj[key] = mine = make(prev);
    });
  };
  const observe: ProbeRuntime["observe"] = (type, cb, extra) => {
    try {
      const po = new PerformanceObserver(cb);
      po.observe({ type, buffered: true, ...extra } as PerformanceObserverInit);
      if (isEv) {
        activeReg.ons.push(() => po.observe({ type, ...extra } as PerformanceObserverInit));
        activeReg.offs.push(() => po.disconnect());
      }
      return true;
    } catch {
      return false;
    }
  };

  const emit = (msg: unknown, json?: string) => {
    if (!enabled) return;
    const m = msg as { type?: string; input?: { type?: string } };
    if (light && !LIGHT_TYPES.has(m.type ?? "")) return;
    queue.push(json ?? JSON.stringify(msg));
    if (queue.length >= 100 || (m.type === "input" && m.input?.type !== "scroll")) {
      clearFlushTimer();
      flush();
    } else timer ??= st(flush, 100);
  };

  const origin = P.timeOrigin;
  const rt: ProbeRuntime = {
    w,
    isTop,
    bindingName,
    flashPx,
    flashColor,
    transport,
    origin,
    epochOf,
    emit,
    flush,
    clearFlushTimer,
    isEnabled: () => enabled,
    isLight: () => light,
    heavyState: () => heavyState,
    reg: () => activeReg,
    onRearm: (f) => isEv && rearms.push(f),
    listen,
    watch,
    wrap,
    observe,
    lastMoveAt: -Infinity,
    typed: new WeakSet(),
    finder,
    lent: [fieldText, holdsPrivate, holdsTyped, isFilledIn, looksSecret, privateName, reader, selectorOf, ctx],
    inspectTook: false,
    unoutlined: [],
    outline: (...commit) => void (rt.unoutlined.push(commit) > 20 && rt.unoutlined.shift()),
    sendNav: () => {
      if (!isTop || navSent) return;
      navSent = true;
      const nt = P.getEntriesByType("navigation")[0] as (PerformanceNavigationTiming & { activationStart?: number }) | undefined;
      // One that was loaded ahead of the click takes the screen when it's activated.
      emit({ type: "nav", epoch: epochOf(nt?.activationStart || 0), url: location.href, kind: nt?.type === "reload" ? "reload" : "load" });
    },
    interactiveAtStop: null,
    screenAtStop: null,
    pageAtStop: null,
  };

  const runPlugin = (fn: (rt: ProbeRuntime) => void) => {
    const prev = activeReg;
    activeReg = heavy;
    try {
      fn(rt);
    } finally {
      activeReg = prev;
    }
  };
  const flushPlugins = () => {
    while (pendingPlugins.length) runPlugin(pendingPlugins.shift()!);
  };
  const use = (id: string, fn: (rt: ProbeRuntime) => void) => {
    if (plugins.has(id)) return;
    plugins.add(id);
    if (heavyState === "on") runPlugin(fn);
    else pendingPlugins.push(fn);
  };

  const heavyOn = () => {
    if (heavyState === "none") {
      heavyState = "on";
      runPlugin(() => {
        installPerf(rt);
        installNetwork(rt);
        installReact(rt);
      });
      flushPlugins();
    } else if (heavyState === "off") {
      heavyState = "on";
      run(heavy.ons);
      run(heavy.ears);
      flushPlugins();
    }
  };
  const heavyOff = () => {
    if (heavyState !== "on") return;
    heavyState = "off";
    rt.unoutlined.length = 0;
    run(heavy.offs);
  };

  if (isEv) {
    const onOn = (e: Event) => {
      if (!enabled) {
        enabled = true;
        run(base.ons);
        run(base.ears);
      }
      light = (e as CustomEvent).detail === "light";
      if (light) return heavyOff();
      const fresh = heavyState === "none";
      heavyOn();
      if (!fresh) run(rearms);
    };
    const onOff = () => {
      if (!enabled) return;
      enabled = false;
      queue = [];
      clearFlushTimer();
      run(base.offs);
      heavyOff();
    };
    const arm = () => {
      D.addEventListener(`${bindingName}:on`, onOn);
      D.addEventListener(`${bindingName}:off`, onOff);
    };
    arm();
    base.ears.push(arm);
  }
  // A page that writes itself over (`document.open()`) drops every listener there is, on the window too.
  new MutationObserver(() => {
    run(base.ears);
    if (heavyState === "on") run(heavy.ears);
  }).observe(D, { childList: true });

  listen(w, "pagehide", flush);
  listen(w, "input", (e) => rt.typed.add(e.composedPath()[0]!), { capture: true, passive: true });
  const flash = installBase(rt);
  if (!light) heavyOn();
  else rt.sendNav();
  w.__autopsy = { flash, installed: true, use };
}
