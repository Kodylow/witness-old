/** The gate for what Autopsy's probe reports: rebuilt field by field, so a body, header, label or typed key has no way through. */
import type { ProbeElement, ProbeMessage } from "../../vendor/autopsy/src/probe/types";
import { type WitnessConfig, isStaticFile } from "./config";
import type { Masker } from "./mask";

const ERRORS = /^(?:Uncaught (?:\(in promise\) )?)?((?:Eval|Range|Reference|Syntax|Type|URI|Aggregate|Internal)?Error|AbortError|NotFoundError|NotAllowedError|SecurityError|NetworkError|QuotaExceededError|TimeoutError|InvalidStateError|DataCloneError|ChunkLoadError|InvariantError|ZodError)\b/;
/** What browsers themselves say, with the part that comes from the page left out. */
const SAYS: [RegExp, string][] = [
  [/Cannot read propert(?:y|ies) .*?of (undefined|null)/, "Cannot read a property of $1"],
  [/Cannot set propert(?:y|ies) .*?of (undefined|null)/, "Cannot set a property of $1"],
  [/is not a function/, "Something called is not a function"],
  [/is not iterable/, "Something looped over is not iterable"],
  [/is not defined/, "A name used is not defined"],
  [/before initialization/, "A name was used before it was set up"],
  [/Assignment to constant/, "Assignment to constant variable"],
  [/Maximum call stack/, "Maximum call stack size exceeded"],
  [/Failed to fetch dynamically imported module|error loading dynamically|Loading (?:CSS )?chunk/i, "A page's code failed to load"],
  [/Failed to fetch|NetworkError when attempting|Load failed/, "Failed to fetch"],
  [/JSON/, "Invalid JSON"],
  [/ResizeObserver loop/, "ResizeObserver loop"],
  [/Minified React error #(\d+)/, "React error #$1"],
  [/Hydration|hydrat/, "React hydration mismatch"],
  [/Invalid (array length|time value|date)/i, "Invalid $1"],
  [/Script error/, "Script error"],
  [/aborted/i, "Aborted"],
];
/** Why a component rendered, without the property's name: an object's keys can be people. */
const WHY = /(?:own state or context|parent re-rendered, same props|mount|changed|new function each render|new object(?:, same contents)?)$/;
const KEYS = /^(?:Enter|Tab|Escape|Backspace|Delete|Arrow(?:Up|Down|Left|Right)|Page(?:Up|Down)|Home|End|Space|Shift|Control|Alt|Meta|a character)$/;

/** Where an element sits, by tag and place: tells two buttons apart without a word of the page. A row in a list has no number, so every row's button is the same one. */
function pathOf(el: Element): string {
  const out: string[] = [];
  for (let e: Element | null = el; e && e.localName !== "body" && out.length < 6; e = e.parentElement) {
    const tag = /^[a-z][a-z0-9]*$/.test(e.localName) ? e.localName : "div";
    const same = e.parentElement ? [...e.parentElement.children].filter((c) => c.localName === e!.localName) : [];
    out.unshift(same.length > 1 && same.length <= 8 && !/^(?:li|tr)$/.test(tag) ? `${tag}:nth-of-type(${same.indexOf(e) + 1})` : tag);
  }
  return out.join(" > ");
}

/** What a click carries beyond Autopsy's fields. */
export interface ClickedAt { path: string; name?: string }

export class ProbeGate {
  private clicks: (ClickedAt & { epoch: number })[] = [];
  constructor(private cfg: WitnessConfig, private m: Masker) {}

  /** The probe tells of the same click a moment later, by its time. */
  clicked(epoch: number, el: Element): void {
    const name = el.closest("[data-witness-name]")?.getAttribute("data-witness-name")?.slice(0, 60);
    this.clicks.push({ epoch, path: pathOf(el), ...(name ? { name } : {}) });
    if (this.clicks.length > 50) this.clicks.shift();
  }
  private at(epoch: number): ClickedAt | undefined {
    const c = this.clicks.find((x) => Math.abs(x.epoch - epoch) < 2);
    return c && { path: c.path, ...(c.name ? { name: c.name } : {}) };
  }

  /** `page.js:12:34`, only for a file the app built. */
  private file(url: string): string | null {
    const m = /^(.*?)((?::\d+){0,2})$/.exec(url)!;
    try {
      const u = new URL(m[1]!, location.href);
      return isStaticFile(this.cfg, u) ? `${u.origin}${u.pathname}${m[2]}` : null;
    } catch {
      return null;
    }
  }
  private ident = (s: unknown): string => (typeof s === "string" && /^[A-Za-z_$][\w$.<>]{0,60}$/.test(s) ? s : "");

  element(el: ProbeElement | null | undefined): ProbeElement | null {
    if (!el) return null;
    // The words, test ids, labels and numbered ids go. Tags, and names the stylesheet knows, stay.
    const selector = el.selector
      .replace(/\[[^\]]*\]/g, "")
      .split(/\s*>\s*|\s+/)
      .map((s) => {
        const tag = /^[a-z][a-z0-9]*/i.exec(s)?.[0] ?? "";
        const id = /#((?:\\.|[^.#:[\s])+)/.exec(s)?.[1];
        const cls = [...s.matchAll(/\.((?:\\.|[^.#:[\s])+)/g)].map((c) => c[1]!.replace(/\\/g, "")).filter((c) => this.m.css.classes.has(c));
        return `${tag}${id && this.m.css.ids.has(id) ? `#${id}` : ""}${cls.map((c) => `.${c}`).join("")}`;
      })
      .filter(Boolean)
      .join(" > ");
    return {
      selector: selector || (/^[a-z][a-z0-9]*$/.test(el.tag) ? el.tag : "div"),
      tag: /^[a-z][a-z0-9]*$/.test(el.tag) ? el.tag : "div",
      text: "",
      components: (el.components ?? []).map(this.ident).filter(Boolean),
      source: el.source ? this.file(el.source) : null,
      rect: el.rect,
    };
  }

  error(text: string): string {
    const type = ERRORS.exec(text)?.[1] ?? "Error";
    // The message ends where the first frame starts; only the browser's own wording is read from it.
    const lines = text.split("\n");
    const first = lines.findIndex((l) => /^\s*at |@https?:/.test(l));
    const said = lines.slice(0, first < 0 ? undefined : first).join(" ");
    let message = "message hidden";
    for (const [re, out] of SAYS) {
      const m = re.exec(said);
      if (m) {
        message = out.replace("$1", m[1] ?? "");
        break;
      }
    }
    const frames: string[] = [];
    for (const l of first < 0 ? [] : lines.slice(first)) {
      const f = /^\s*at (?:(?:async )?(.*?) \()?(https?:\/\/[^\s)]+)\)?$/.exec(l) ?? /^(.*?)@(https?:\/\/\S+)$/.exec(l);
      const at = f && this.file(f[2]!);
      if (at) frames.push(`    at ${this.ident(f[1]) || "<anonymous>"} (${at})`);
      if (frames.length === 12) break;
    }
    return [`${type}: ${message}`, ...frames].join("\n");
  }

  message(m: ProbeMessage): ProbeMessage | null {
    switch (m.type) {
      case "hello":
        return m.top ? { type: "hello", epoch: m.epoch, url: this.page(m.url), top: true, viewport: m.viewport } : null;
      case "nav":
        return { type: "nav", epoch: m.epoch, url: this.page(m.url), kind: m.kind };
      case "input": {
        const i = m.input;
        return { type: "input", epoch: m.epoch, input: { type: i.type, ...(i.key ? { key: KEYS.test(i.key) ? i.key : "a character" } : {}), target: this.element(i.target), ...(i.point ? { point: i.point } : {}), ...(i.by ? { by: i.by } : {}) }, ...(i.type === "click" ? this.at(m.epoch) : {}) } as ProbeMessage;
      }
      case "cursor":
      case "viewport":
      case "fcp":
      case "dom":
      case "vis":
        return m;
      case "loaf":
        return {
          type: "loaf", epoch: m.epoch, durationMs: m.durationMs, blockingMs: m.blockingMs, renderStartEpoch: m.renderStartEpoch,
          scripts: m.scripts.map((s) => ({ sourceURL: this.file(s.sourceURL) ?? "", functionName: this.ident(s.functionName), invokerType: this.ident(s.invokerType.replace(/-/g, "_")).replace(/_/g, "-"), invoker: /^[A-Z]+(?=[#.[]|$)/.exec(s.invoker)?.[0] ?? "", durationMs: s.durationMs, charPosition: s.charPosition, ...(s.forcedLayoutMs ? { forcedLayoutMs: s.forcedLayoutMs } : {}) })),
        };
      case "shift":
        return { type: "shift", epoch: m.epoch, value: m.value, hadRecentInput: m.hadRecentInput, sources: m.sources.map((s) => this.element(s)!), ...(m.prevRects ? { prevRects: m.prevRects } : {}) };
      case "lcp":
        return { type: "lcp", epoch: m.epoch, element: this.element(m.element), ...(m.sinceNavMs !== undefined ? { sinceNavMs: m.sinceNavMs } : {}), ...(m.mainMs !== undefined ? { mainMs: m.mainMs } : {}) };
      case "event":
        return { type: "event", epoch: m.epoch, name: /^[a-z]+$/.test(m.name) ? m.name : "event", durationMs: m.durationMs, inputDelayMs: m.inputDelayMs, processingMs: m.processingMs, presentationDelayMs: m.presentationDelayMs, target: this.element(m.target) };
      case "react":
        return { type: "react", epoch: m.epoch, total: m.total, exact: m.exact, components: m.components.map((c) => ({ name: this.ident(c.name) || "Component", count: c.count, mounts: c.mounts, parent: this.ident(c.parent) || null, why: WHY.exec(c.why)?.[0] ?? "", source: c.source ? this.file(c.source) : null, ...(c.selfMs ? { selfMs: c.selfMs } : {}) })) };
      case "req": {
        if (new URL(m.url, location.href).pathname.startsWith(this.cfg.endpoint)) return null;
        return {
          type: "req", id: m.id, url: this.request(m.url), method: /^[A-Z]{3,8}$/.test(m.method) ? m.method : "GET", resourceType: this.ident(m.resourceType), startEpoch: m.startEpoch, endEpoch: m.endEpoch, status: m.status, failed: m.failed,
          errorText: m.errorText ? (/^net::ERR_[A-Z_]+/.exec(m.errorText)?.[0] ?? "failed") : null, size: m.size, ttfb: m.ttfb,
        };
      }
      case "console":
        // console.log and console.info say whatever a developer wanted; nothing marks what's private in them.
        return m.level === "error" || (m.level === "warning" && m.isException) ? { type: "console", epoch: m.epoch, level: "error", text: this.error(m.text), location: m.location ? this.file(m.location) : null, isException: m.isException } : null;
      // Page snapshots, on-screen words, interactive regions, marks: made of the page's text.
      default:
        return null;
    }
  }
  private page = (u: string) => `${location.origin}${this.m.url(u)}`;
  private request(u: string): string {
    const r = this.m.url(u);
    return r[0] === "/" ? `${location.origin}${r}` : r;
  }
}
