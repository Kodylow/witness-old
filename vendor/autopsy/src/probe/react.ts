/** Automatic React render capture (DevTools hook + deferred fiber tree scanning + visible box measurement). */
import { D, W, afterFrame, ms, r1, st } from "./dom";
import type { ProbeRuntime } from "./types";

interface Fib {
  tag: number;
  type: unknown;
  child: Fib | null;
  sibling: Fib | null;
  return: Fib | null;
  alternate: Fib | null;
  memoizedProps: unknown;
  memoizedState: unknown;
  stateNode: unknown;
  _debugSource?: { fileName: string; lineNumber: number } | null;
  _debugStack?: { stack?: string } | null;
  selfBaseDuration?: number;
}
interface Root {
  current: Fib;
}
interface Rec {
  p: unknown;
  s: unknown;
  /** Undefined: something below is still unread, so the next look must go in. */
  c: Fib | null | undefined;
  /** The scan that last finished this fiber and everything below it. */
  g: number;
}

const COMP = new Set([0, 1, 11, 15]);
const BUDGET = 2;

export function installReact(rt: ProbeRuntime): void {
  const { isTop, epochOf, emit, listen, watch, wrap, onRearm } = rt;
  const now = () => epochOf(ms());

  // An embedded frame only says whether React is in it (page-facts.ts).
  if (!isTop) return;
  try {
    const roots = new Set<Root>();
    const recs = new WeakMap<Fib, Rec>();
    const sources = new Map<unknown, string | null>();
    const resolved = new Map<string, string>();
    let baseline = true;
    let exactHook = false;
    let build: "development" | "production" | null = null;

    const nameOf = (f: Fib): string => {
      let t = f.type as { displayName?: string; name?: string; type?: unknown; render?: unknown } | null;
      if (t && typeof t === "object") t = (t.displayName ? t : ((t.type ?? t.render ?? t) as typeof t)) ?? null;
      return (t && (t.displayName || t.name)) || "Anonymous";
    };
    const parentOf = (f: Fib): string | null => {
      for (let p = f.return; p; p = p.return) if (COMP.has(p.tag)) return nameOf(p);
      return null;
    };

    const sourceOf = (f: Fib): string | null => {
      if (sources.has(f.type)) return sources.get(f.type)!;
      let src: string | null = null;
      if (f._debugSource) src = `${f._debugSource.fileName.replace(/^.*\/(src\/)/, "$1")}:${f._debugSource.lineNumber}`;
      else if (f._debugStack?.stack) {
        const line = f._debugStack.stack.split("\n").slice(1).find((l) => !/react|jsx-|node_modules/.test(l));
        const m = line && /(https?:[^\s)]+|\/[^\s)]+):(\d+):(\d+)/.exec(line);
        if (m) src = `${m[1]!.replace(/^https?:\/\/[^/]+\//, "").replace(/\?[^:]*$/, "")}:${m[2]}`;
      }
      sources.set(f.type, src);
      if (src) {
        const name = nameOf(f);
        if (resolved.size < 2000) resolved.set(name, src);
        emit({ type: "react-source", epoch: now(), name, source: src });
      }
      return src;
    };

    const whyOf = (prev: Rec, f: Fib): string => {
      if (prev.p === f.memoizedProps) return "own state or context";
      const a = (prev.p ?? {}) as Record<string, unknown>;
      const b = (f.memoizedProps ?? {}) as Record<string, unknown>;
      let first: string | null = null;
      for (const k of Object.keys(b)) {
        const av = a[k];
        const bv = b[k];
        if (Object.is(av, bv)) continue;
        let kind = "changed";
        if (typeof bv === "function") kind = typeof av === "function" ? "new function each render" : "changed";
        else if (av && bv && typeof av === "object" && typeof bv === "object") {
          const kb = Object.keys(bv as object);
          kind = Object.keys(av as object).length === kb.length && kb.every((x) => Object.is((av as Record<string, unknown>)[x], (bv as Record<string, unknown>)[x])) ? "new object, same contents" : "new object";
        }
        const r = `props.${k}: ${kind}`;
        if (kind !== "changed" && k !== "children") return r;
        first ??= r;
      }
      return first ?? "parent re-rendered, same props";
    };

    type Agg = { name: string; count: number; mounts: number; parent: string | null; why: Map<string, number>; source: string | null; selfMs: number };
    /** A scan that ran out of its slice. `path`: the next fiber to read, then its ancestors up to the root. */
    type Scan = { exact: boolean; t: number; agg: Map<unknown, Agg>; rerendered: Fib[]; total: number; ms: number; path: Fib[] };
    let partial: Scan | null = null;
    /** A commit that arrived while an earlier one was still being read. */
    let queued: { exact: boolean; t: number } | null = null;
    let gen = 0;
    let resumeTimer: ReturnType<typeof setTimeout> | null = null;
    const scanSoon = () => (resumeTimer ??= st(() => ((resumeTimer = null), scan(false)), 0));

    let scheduledExact = false;
    let scheduledT = 0;
    let scanPending = false;
    /** `looking`: only a look after input, which may find nothing; a commit that comes before it runs keeps its own time. */
    const scheduleScan = (exact: boolean, looking = false) => {
      if (!rt.isEnabled() || !roots.size) return;
      if (!looking) scheduledT ||= ms();
      scheduledExact ||= exact;
      if (scanPending) return;
      scanPending = true;
      afterFrame(() => {
        scanPending = false;
        const ex = scheduledExact;
        const t = scheduledT || ms();
        scheduledExact = false;
        scheduledT = 0;
        scan(ex, t);
      });
    };

    /** Finds the way back in the tree as it is now: commits since the last slice swap, move and detach fibers, so none kept from it is read. */
    const reopen = (path: Fib[]): Fib[] | null => {
      const is = (f: Fib, want: Fib) => f === want || f.alternate === want;
      const stack: Fib[] = [];
      let i = path.length - 1;
      let at: Fib | null = null;
      for (const { current } of roots) {
        if (is(current, path[i]!)) {
          at = current;
          break;
        }
        stack.push(current);
      }
      while (at && i-- > 0) {
        at = at.child;
        while (at && !is(at, path[i]!)) at = at.sibling;
        if (i && at?.sibling) stack.push(at.sibling);
      }
      return at && [...stack, at];
    };

    const scan = (exact: boolean, commitT?: number) => {
      if (!rt.isEnabled() || !roots.size) {
        partial = queued = null;
        return;
      }
      if (partial && !baseline && commitT != null) {
        queued = { exact: exact || !!queued?.exact, t: queued?.t ?? commitT };
        return;
      }
      const t0 = ms();
      if (!partial) gen++;
      const s: Scan = partial ?? { exact, t: commitT ?? t0, agg: new Map(), rerendered: [], total: 0, ms: 0, path: [] };
      partial = null;
      const { agg, rerendered } = s;
      let from = t0;
      let visited = 0;
      let outOfTime = false;
      // A first look (baseline) must miss nothing, or it would later pass for a mount: it always starts from the top and skips what it finished.
      const reopened = !baseline && s.path.length ? reopen(s.path) : null;
      const stack: Fib[] = reopened ?? [...roots].map((r) => r.current);
      // From the top, unchanged fibers are marked too, or walking past them again could use up every slice.
      const mark = baseline || (!reopened && s.path.length > 0);
      while (stack.length) {
        const f = stack.pop()!;
        const rec = recs.get(f) ?? (f.alternate ? recs.get(f.alternate) : undefined);
        if (rec && rec.g === gen) {
          if (f.sibling) stack.push(f.sibling);
          continue;
        }
        // Timed from the first unfinished fiber, so every slice gets further.
        if (!visited && s.path.length) from = ms();
        if ((++visited & 127) === 0 && (ms() - from > BUDGET || visited > 50_000)) {
          stack.push(f);
          outOfTime = true;
          break;
        }
        const same = rec && rec.p === f.memoizedProps && rec.s === f.memoizedState;
        if (rec && same && rec.c === f.child) {
          if (mark) rec.g = gen;
          if (f.sibling) stack.push(f.sibling);
          continue;
        }
        if (!build && COMP.has(f.tag)) {
          build = "_debugOwner" in f || "_debugStack" in f ? "development" : "production";
          emit({ type: "react-status", epoch: now(), status: "build", detail: build });
        }
        if (COMP.has(f.tag) && !baseline && !same) {
          s.total++;
          let a = agg.get(f.type);
          if (!a) agg.set(f.type, (a = { name: nameOf(f), count: 0, mounts: 0, parent: parentOf(f), why: new Map(), source: sourceOf(f), selfMs: 0 }));
          a.count++;
          if (typeof f.selfBaseDuration === "number") a.selfMs += f.selfBaseDuration;
          const why = rec ? whyOf(rec, f) : "mount";
          if (rec && rerendered.length < 2000) rerendered.push(f);
          if (!rec) a.mounts++;
          a.why.set(why, (a.why.get(why) ?? 0) + 1);
        }
        const r = rec ?? { p: null, s: null, c: null, g: 0 };
        r.p = f.memoizedProps;
        r.s = f.memoizedState;
        r.c = f.child;
        r.g = gen;
        recs.set(f, r);
        if (f.alternate) recs.set(f.alternate, r);
        if (f.sibling) stack.push(f.sibling);
        if (f.child) stack.push(f.child);
      }
      s.ms += ms() - t0;
      if (outOfTime) {
        s.path = [];
        for (let f: Fib | null = stack[stack.length - 1]!; f; f = f.return) {
          const r = s.path.push(f) > 1 && (recs.get(f) ?? (f.alternate ? recs.get(f.alternate) : undefined));
          if (r) ((r.c = undefined), (r.g = 0));
        }
        partial = s;
        scanSoon();
        return;
      }
      if (baseline) {
        baseline = false;
        return;
      }
      report(s);
      const q = queued;
      queued = null;
      if (q) st(() => scan(q.exact, q.t), 0);
    };

    const report = ({ exact, t, agg, rerendered, total, ms: dur }: Scan) => {
      if (!total) return;
      const epoch = epochOf(t);
      const components = [...agg.values()]
        .sort((x, y) => y.count - x.count)
        .slice(0, 12)
        .map((a) => ({ name: a.name, count: a.count, mounts: a.mounts, parent: a.parent, why: [...a.why.entries()].sort((x, y) => y[1] - x[1])[0]![0], source: a.source, ...(a.selfMs > 0 ? { selfMs: r1(a.selfMs) } : {}) }));
      emit({ type: "react", epoch, total, exact, components, scanMs: Math.round(dur * 100) / 100 });
      if (rerendered.length && typeof IntersectionObserver === "function") st(() => rt.isEnabled() && rt.outline(epoch, rerendered, nameOf), 0);
    };

    let moAttached = false;
    const ensureMo = () => {
      if (exactHook || moAttached) return;
      moAttached = true;
      watch(new MutationObserver(() => scheduleScan(false)), D, { childList: true, subtree: true, attributes: true, characterData: true });
      let late: ReturnType<typeof setTimeout> | null = null;
      const later = () => (scheduleScan(false, true), (late ??= st(() => ((late = null), scheduleScan(false, true)), 150)));
      for (const ev of ["pointerup", "keyup", "input", "change"] as const) listen(W, ev, later, { capture: true, passive: true });
    };

    /** Drops a scan in progress. What it didn't reach is still marked unread. */
    const dropScan = (send: boolean) => {
      if (send && partial) report(partial);
      partial = queued = null;
    };
    listen(W, "pagehide", () => partial && (dropScan(true), rt.flush()));

    const addRoot = (r: Root | null | undefined) => {
      if (!r?.current || roots.has(r)) return;
      roots.add(r);
      emit({ type: "react-status", epoch: now(), status: "found", detail: exactHook ? "devtools-hook" : "dom" });
      dropScan(true);
      baseline = true;
      ensureMo();
      scanSoon();
    };
    const fromNode = (el: unknown) => {
      for (let n = el as (Record<string, unknown> & { parentElement?: unknown }) | null; n; n = n.parentElement as typeof n) {
        for (const k of Object.keys(n)) {
          if (k.startsWith("__reactContainer$")) return addRoot((n[k] as { stateNode?: Root })?.stateNode);
          if (k === "_reactRootContainer") return addRoot((n[k] as { _internalRoot?: Root } & Root)?._internalRoot ?? (n[k] as Root));
          if (k.startsWith("__reactFiber$")) {
            let f = n[k] as Fib;
            while (f.return) f = f.return;
            return addRoot(f.stateNode as Root);
          }
        }
      }
    };
    const discover = () => {
      if (roots.size || !D.body) return;
      for (const el of Array.from(D.body.children).slice(0, 50)) {
        fromNode(el);
        if (roots.size) return;
        for (const c of Array.from(el.children).slice(0, 20)) if (!roots.size) fromNode(c);
      }
    };

    const hook = rt.w.__REACT_DEVTOOLS_GLOBAL_HOOK__ as { renderers?: Map<number, unknown>; getFiberRoots?: (id: number) => Set<Root>; onCommitFiberRoot?: (...a: unknown[]) => unknown } | undefined;
    if (hook && typeof hook.onCommitFiberRoot === "function") {
      exactHook = true;
      for (const id of hook.renderers?.keys() ?? []) for (const r of hook.getFiberRoots?.(id) ?? []) addRoot(r);
      let inCommit = false;
      wrap(hook, "onCommitFiberRoot", (orig) =>
        function (this: unknown, ...args: unknown[]) {
          if (rt.isEnabled() && !inCommit) {
            try {
              addRoot(args[1] as Root);
              scheduleScan(true);
            } catch {
              /* ignore */
            }
          }
          inCommit = true;
          try {
            return orig!.apply(this, args);
          } finally {
            inCommit = false;
          }
        },
      );
    }

    discover();
    let lastProbeAt = -Infinity;
    listen(W, "pointerdown", (e) => {
      if (roots.size || ms() - lastProbeAt < 1000) return;
      lastProbeAt = ms();
      const t = e.target;
      st(() => !roots.size && fromNode(t), 50);
    }, { capture: true, passive: true });
    D.addEventListener("DOMContentLoaded", discover);
    addEventListener("load", () => st(discover, 200), { once: true });
    onRearm(() => {
      if (!roots.size) return discover();
      const t = now();
      emit({ type: "react-status", epoch: t, status: "found", detail: exactHook ? "devtools-hook" : "dom" });
      if (build) emit({ type: "react-status", epoch: t, status: "build", detail: build });
      for (const [name, source] of resolved) emit({ type: "react-source", epoch: t, name, source });
      dropScan(false);
      baseline = true;
      scanSoon();
    });
  } catch {
    /* ignore */
  }
}
