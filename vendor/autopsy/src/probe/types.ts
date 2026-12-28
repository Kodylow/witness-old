import type { HostFiber } from "./react-boxes";
import type { Lent } from "./from-core";
import type { AuditRule, HorizontalOverflow, SecretSpot, SkeletonRow } from "../types";

export const PROBE_BINDING = "__autopsyEmit";
/** Size of the sync flash square in CSS px (top-left corner). */
export const FLASH_CSS_PX = 48;
export const FLASH_COLOR = "#ff00ff";

export type ProbeMessage =
  /** `top`: sent from the top-level page, not an iframe (only its size is the recording's viewport). */
  | { type: "hello"; epoch: number; url: string; top?: boolean; viewport: { width: number; height: number; devicePixelRatio: number } }
  | { type: "input"; epoch: number; input: { type: "click" | "keydown" | "submit" | "scroll"; key?: string; target: ProbeElement | null; point?: [number, number]; alreadySelected?: boolean; by?: "page" } }
  | {
      type: "loaf";
      epoch: number;
      durationMs: number;
      blockingMs: number;
      renderStartEpoch: number | null;
      scripts: {
        sourceURL: string;
        functionName: string;
        invokerType: string;
        invoker: string;
        durationMs: number;
        charPosition: number;
        /** Style and layout this script forced (read sizes or positions right after changing the page); only when > 0. */
        forcedLayoutMs?: number;
      }[];
    }
  /** The top page runs on a development server (its dev client or hot reload is there): times run high. */
  | { type: "env"; epoch: number; devBuild: string }
  /** "dom" messages include changes of attributes. */
  | { type: "env"; epoch: number; attrs: true }
  /** The top page was hidden (another tab, minimized) or shown again: nothing painted while hidden is measurable. */
  | { type: "vis"; epoch: number; hidden: boolean }
  /** `prevRects[i]`: where `sources[i]` was before the shift ([x, y, w, h] viewport fractions; null when it wasn't on screen). */
  | { type: "shift"; epoch: number; value: number; hadRecentInput: boolean; sources: ProbeElement[]; prevRects?: ([number, number, number, number] | null)[] }
  | { type: "lcp"; epoch: number; element: ProbeElement | null; sinceNavMs?: number; mainMs?: number }
  | { type: "fcp"; epoch: number }
  | {
      type: "event";
      epoch: number;
      name: string;
      durationMs: number;
      inputDelayMs: number;
      processingMs: number;
      presentationDelayMs: number;
      target: ProbeElement | null;
    }
  | { type: "nav"; epoch: number; url: string; kind: "spa" | "load" | "reload" }
  /** Pointer position as fractions of the viewport; x/y null when the pointer left the page. */
  | { type: "cursor"; epoch: number; x: number | null; y: number | null }
  | { type: "viewport"; epoch: number; width: number; height: number }
  /** React components that rendered in one commit (or a merged burst): counts and why, never values. */
  | { type: "react"; epoch: number; total: number; exact: boolean; components: ReactRenders[]; scanMs?: number }
  /** A component's source line, resolved in idle time (formatting React's debug stack is slow). */
  | { type: "react-source"; epoch: number; name: string; source: string }
  /** Where re-rendered components were visible for the commit at `epoch` (measured at `at`): [x, y, w, h, component] in viewport fractions. */
  | { type: "react-boxes"; epoch: number; at?: number; boxes: [number, number, number, number, string][] }
  | { type: "react-status"; epoch: number; status: "found" | "paused" | "build" | "frame"; detail?: string }
  /** The page's DOM changed after an input (first text/element change only; a fallback when the change is too small to see). */
  | { type: "dom"; epoch: number }
  | {
      type: "req";
      id: string;
      url: string;
      method: string;
      resourceType: string;
      startEpoch: number;
      endEpoch: number | null;
      status: number | null;
      failed: boolean;
      errorText: string | null;
      size: number | null;
      ttfb: number | null;
      body?: string;
      /** Allowlisted headers (the assembler filters them again through net-signals.ts). */
      headers?: { request?: Record<string, string>; response?: Record<string, string> };
      /** WebSocket / EventSource rows: the connection's life (page epochs); its traffic comes in "live" messages. */
      live?: { openEpoch: number | null; adopted?: boolean; close: { epoch: number; code: number | null; reason: string; clean: boolean; by: "page" | "server" | "error" } | null; errors?: number };
    }
  /** A live connection's traffic for one bucket starting at `epoch`: s = [messages, bytes] sent, r = received. */
  | { type: "live"; id: string; epoch: number; s: [number, number]; r: [number, number] }
  | { type: "console"; epoch: number; level: "error" | "warning" | "log" | "info"; text: string; location: string | null; isException: boolean }
  | { type: "flash"; id: string; epoch: number }
  /**
   * The top page's HTML with its computed styles written in (see `PageSnapshotInfo` in types.ts), at an
   * uncaught error or at stop: `html` itself, or `parts` "page-part" messages under `id` sent before it.
   * `epoch`: the error, or the stop flash. `skipped`: errors since the last snapshot that weren't saved
   * (rate limit, page too big, another snapshot in progress).
   */
  | { type: "page"; epoch: number; reason: "error" | "stop"; url: string; html?: string; parts?: number; id?: string; viewport: [number, number]; scroll: [number, number]; elements: number; styled: number; ms: number; slice?: number; cut?: { why: "size" | "time"; elements: number }; changed?: number; error?: string; skipped?: number }
  /** One part of a page snapshot's HTML (`i` from 0), sent before its "page" message (which says how many there are). */
  | { type: "page-part"; id: string; i: number; html: string }
  /** Sent with the stop flash's report when the stop's page snapshot is on its way (the save waits for it a moment). */
  | { type: "page-pending"; epoch: number }
  /** The secrets on screen changed: their kinds and places, and when the last word on them was last seen to hold. */
  | { type: "shown"; epoch: number; since: number; spots: SecretSpot[] }
  /**
   * Element boxes on screen: [selector, tag, text, x, y, w, h] in viewport fractions. Settled-screen
   * snapshots also carry the layout skeleton (rows as in `LayoutSnapshot.skeleton`), the viewport in
   * CSS px, and what sticks out sideways; the one taken at stop has the element map only. `ms`: probe time spent.
   */
  | { type: "layout"; epoch: number; boxes: [string, string, string, number, number, number, number][]; skeleton?: SkeletonRow[]; viewport?: [number, number]; overflow?: HorizontalOverflow; cut?: boolean; ms?: number }
  /** Readability problems still on screen at stop (sent once, just before the stop flash). */
  /** Readability problems on screen in one page (`page` = its timeOrigin); sent at stop and when the page is left. Empty = checked, none found. */
  | { type: "audit"; page: number; hits: { epoch: number; rule: AuditRule; el: ProbeElement | null; detail: string; value: number }[] }
  /**
   * A live mark from the extension's ink layer (top page; sent by the layer itself, not the probe):
   * once when it's finished, again when it leaves the screen (same id). `box`: what the ink covers,
   * padded, as [x0, y0, x1, y1] viewport fractions. "undo": taken back (kept only to mask its pixels).
   */
  | { type: "mark"; id: string; kind: "pen" | "pin"; n: number; pts: number[]; box: [number, number, number, number]; epoch: number; endEpoch: number; goneEpoch?: number; gone?: "fade" | "clear" | "scroll" | "nav" | "resize" | "undo" }
  /** The element under a live mark, named by the probe (it sees the page's React tree; the layer can't). */
  | { type: "mark-el"; id: string; el: ProbeElement | null }
  /** Ink on screen that isn't a mark (the one-time hint): paint detection ignores `box` from `epoch` to `endEpoch`. */
  | { type: "ink-mask"; epoch: number; endEpoch: number; box: [number, number, number, number] }
  /**
   * Inspect redrew part of its overlay while on during a repro (sent by Inspect): a hover outline or chip
   * moved, the pinned box changed, its bar or note changed, or it turned on or off (the whole viewport).
   * A frame whose whole change lies inside one of `boxes` ([x0, y0, x1, y1] viewport fractions) from
   * `epoch` to `endEpoch` isn't the page painting. Each box is one redraw (the old and new place together).
   */
  | { type: "inspect-mask"; epoch: number; endEpoch: number; boxes: [number, number, number, number][] }
  /**
   * An Inspect screenshot attached to the repro while it recorded (sent by the service worker, which keeps
   * the picture for the recorder): its facts, taken at `epoch` (screenshots.ts; `t` is set from `epoch`).
   */
  | { type: "shot"; epoch: number; shot: Omit<import("../screenshots").Screenshot, "t"> }
  /**
   * Lightweight interactive regions visible on screen (code blocks, terminal commands, links,
   * buttons, URLs) for selectable text and clickable deep-links in shared videos.
   */
  | { type: "interactive"; epoch: number; url?: string; regions: import("../interactive").InteractiveRegion[] };

export interface ReactRenders {
  name: string;
  count: number;
  mounts: number;
  /** The nearest component above it (who rendered it). */
  parent: string | null;
  /** Most common reason, e.g. "props.onSelect: new function each render". */
  why: string;
  /** JSX call site in development builds ("src/Row.tsx:12" or a bundled URL:line:col). */
  source: string | null;
  /** Total time spent rendering this component itself (development builds only). */
  selfMs?: number;
}

export interface ProbeElement {
  selector: string;
  tag: string;
  text: string;
  href?: string;
  components: string[];
  source: string | null;
  rect: [number, number, number, number] | null;
}

declare global {
  interface Window {
    __autopsy?: { flash: (id: string) => void; installed: boolean; use?: (id: string, install: (rt: ProbeRuntime) => void) => void };
  }
}


export interface IdleDeadlineLike {
  timeRemaining: () => number;
}

export interface ReactDevToolsHookLike {
  renderers?: Map<number, unknown>;
  getFiberRoots?: (id: number) => Set<unknown>;
  onCommitFiberRoot?: (...args: unknown[]) => unknown;
}

export interface AutopsyWindow extends Window {
  __autopsyLight?: boolean;
  __autopsyProbeInit?: (bindingName: string, flashPx: number, flashColor: string, transport?: "binding" | "event") => void;
  __vite_plugin_react_preamble_installed__?: unknown;
  __NEXT_DATA__?: { buildId?: string };
  __REACT_DEVTOOLS_GLOBAL_HOOK__?: ReactDevToolsHookLike;
}

export interface PerformanceLoafScriptLike {
  sourceURL?: string;
  name?: string;
  invokerType?: string;
  invoker?: string;
  duration?: number;
  sourceCharPosition?: number;
  forcedStyleAndLayoutDuration?: number;
}

export interface PerformanceLoafEntryLike extends PerformanceEntry {
  blockingDuration?: number;
  renderStart?: number;
  scripts?: PerformanceLoafScriptLike[];
}

export interface PerformanceShiftEntryLike extends PerformanceEntry {
  value?: number;
  hadRecentInput?: boolean;
  sources?: { node?: Node | null; previousRect?: DOMRectReadOnly; currentRect?: DOMRectReadOnly }[];
}

export interface PerformanceLcpEntryLike extends PerformanceEntry {
  renderTime?: number;
  loadTime?: number;
  element?: Element | null;
  size?: number;
}

export interface PerformanceEventEntryLike extends PerformanceEntry {
  interactionId?: number;
  processingStart?: number;
  processingEnd?: number;
  target?: EventTarget | null;
}


export interface ProbeReg {
  ons: (() => void)[];
  /** Its listeners: also added again after a page writes itself over (`document.open()`), which removes every one. */
  ears: (() => void)[];
  offs: (() => void)[];
}

export interface ProbeRuntime {
  w: AutopsyWindow;
  isTop: boolean;
  bindingName: string;
  flashPx: number;
  flashColor: string;
  transport: "binding" | "event";
  origin: number;
  epochOf: (perfMs: number) => number;
  emit: (msg: unknown, json?: string) => void;
  flush: () => void;
  clearFlushTimer: () => void;
  isEnabled: () => boolean;
  isLight: () => boolean;
  heavyState: () => "none" | "on" | "off";
  reg: () => ProbeReg;
  onRearm: (f: () => void) => void;
  listen: <K extends keyof WindowEventMap>(t: EventTarget, type: K, fn: (e: WindowEventMap[K]) => void, opts?: AddEventListenerOptions | boolean) => void;
  watch: (mo: MutationObserver, target: Node, init: MutationObserverInit) => void;
  wrap: <T extends object, K extends keyof T>(obj: T, key: K, make: (prev: T[K]) => T[K]) => void;
  observe: (type: string, cb: (list: PerformanceObserverEntryList) => void, extra?: Record<string, unknown>) => boolean;
  /** Fields a person changed while the recording ran: a saved page shows dots for what's in them. */
  typed: WeakSet<EventTarget>;
  /** What's known to be secret by the words around it; the audit fills it, everything that keeps the page's text reads it. */
  finder: { texts: Map<Node, string>; kindIn?: (el: Element) => string; hide?: (s: string) => string; hiding?: (s: string) => (until: number) => string | null; settle?: (ms: number) => boolean };
  /** What the audit uses of this half of the probe (from-core.ts). */
  lent: Lent;
  lastMoveAt: number;
  inspectTook: boolean;
  /** Measures where a commit's re-rendered components are and sends their boxes. Until the audit plugin, which holds the code, is here, the last few commits wait in `unoutlined`. */
  outline: (epoch: number, fibers: HostFiber[], nameOf: (f: any) => string) => void;
  unoutlined: Parameters<ProbeRuntime["outline"]>[];
  /** Says which page this is, once. */
  sendNav: () => void;
  interactiveAtStop: (() => void) | null;
  screenAtStop: (() => void) | null;
  pageAtStop: ((epoch: number) => void) | null;
}
