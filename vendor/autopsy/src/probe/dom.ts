/** Shared DOM helpers, selector/React-fiber inspection, scheduling, and overlay detection. */

import { fieldText, holdsTyped, isFilledIn, privateName, sensitiveAttrOf } from "../sensitive-field";

export const D = (typeof document < "u" ? document : undefined) as Document;
export const W = (typeof window < "u" ? window : undefined) as Window & typeof globalThis;
export const P = (typeof performance < "u" ? performance : undefined) as Performance;
export const ms = () => P.now();
export const gcs = (e: Element) => getComputedStyle(e);
export const rect = (e: Element) => e.getBoundingClientRect();
export const ga = (e: Element, k: string) => e.getAttribute(k);
export const sa = (e: Element, k: string, v: string) => e.setAttribute(k, v);
export const st = setTimeout;
export const ct = clearTimeout;

export const SKIP_TAG = /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|LINK|META|BR|WBR|TITLE|HEAD|OPTION|OPTGROUP|DATALIST|SOURCE|TRACK|PARAM|AREA|MAP)$/;
export const r4 = (n: number) => Math.round(n * 1e4) / 1e4;
export const r1 = (n: number) => Math.round(n * 10) / 10;
export const vw = () => W.innerWidth || 1;
export const vh = () => W.innerHeight || 1;
export const absUrl = (u: unknown): string => {
  try {
    return new URL(String(u), location.href).href;
  } catch {
    return String(u);
  }
};

/**
 * What the finder (screen-secrets.ts) knows. It's in a bundle of its own, so the
 * core hands it this object. `texts` are the texts and fields that are secrets by the words around them, however far
 * those are; `kindIn` answers for an element the finder may not have looked at yet; `hide` masks what was found in other text, `hiding` a long text a slice at a time (null until it's done); `settle` goes on reading the page for a few ms, and says whether all of it has been read.
 */
export const finder: { texts: Map<Node, string>; kindIn?: (el: Element) => string; hide?: (s: string) => string; hiding?: (s: string) => (until: number) => string | null; settle?: (ms: number) => boolean } = { texts: new Map() };
export const WORD_WITH_DIGIT = /^(?=\D*\d)\S{8,}$/;
/**
 * Reads an element's texts in order, each as a recording may keep it. Something that moves or is clicked as it appears
 * is described before the finder has looked: there, one unbroken word with a digit in it, among the three texts after a
 * short label like "Password", counts as what the label names (a price, a date, a path or "web-prod-2" under "Token"
 * does not).
 */
export const reader = () => {
  let labeled = 0;
  return (n: Node): string => {
    const text = n.nodeValue ?? "";
    const kind = finder.texts.get(n);
    if (kind) return ` [${kind}] `;
    const t = text.trim();
    if (labeled > 0 && WORD_WITH_DIGIT.test(t) && !/[-/]|^\W?\d/.test(t)) return " [secret] ";
    if (t) labeled = t.length < 41 && privateName(t) ? 3 : labeled - 1;
    return text;
  };
};

export type IdleSlot = { timeRemaining: () => number };
const SLOT: IdleSlot = { timeRemaining: () => 2 };
export const afterFrame = (f: () => void) => requestAnimationFrame(() => st(f, 0));
export const idleAfterFrame = (f: (d: IdleSlot) => void, timeout = 2000) => {
  const ric = W.requestIdleCallback as ((cb: () => void, o: { timeout: number }) => number) | undefined;
  const run = () => afterFrame(() => f(SLOT));
  if (ric) ric(run, { timeout });
  else st(run, 60);
};

const isHashy = (c: string) => /\d{3,}|^css-|^sc-|^_|^[a-z]{1,2}\d|__[a-zA-Z0-9]{5,}$/.test(c) || c.length > 32;
const clsOf = (el: Element, max: number) => {
  const out: string[] = [];
  for (const c of el.classList) if (!isHashy(c) && out.push(c) >= max) break;
  return out;
};

/** A name without the secrets found on the page, or a copy button's value ("Copy hunter2x", before anything was found). */
export const hidden = (s: string) => (finder.hide?.(s) ?? s).replace(/^(copy )(?:(?=\w*\d)(?=\w*[a-z])\w{8,}|\d{4,8})$/i, "$1[secret]");
export const selectorOf = (el: Element): string => hidden(rawSelector(el));
const rawSelector = (el: Element): string => {
  const sens = sensitiveAttrOf(el);
  const tid = ga(el, "data-testid") || ga(el, "data-test-id");
  if (tid) return `[data-testid="${tid}"]${sens}`;
  if (el.id && !/\d{4,}/.test(el.id)) return `#${el.id}${sens}`;
  const c = clsOf(el, 2);
  const own = el.tagName.toLowerCase() + (c.length ? `.${c.join(".")}` : "") + sens;
  const aria = hidden(ga(el, "aria-label") ?? "");
  // Some pages copy what's typed into the label: then it can't name the field.
  if (aria && !holdsTyped(el, aria)) return `${own}[aria-label="${aria.slice(0, 40)}"]`;
  const p = el.parentElement;
  if (p && p !== D.body) {
    const pc = clsOf(p, 1);
    const pid = p.id && !/\d{4,}/.test(p.id) ? `#${p.id}` : "";
    return `${p.tagName.toLowerCase()}${pid || (pc.length ? `.${pc[0]}` : "")} > ${own}`;
  }
  return own;
};

export const ctx = (raw: unknown, rectOverride?: DOMRectReadOnly): unknown => {
  let el = raw as Element | null;
  if (el?.nodeType !== 1) el = (raw as Node | null)?.parentElement ?? null;
  if (!el) return null;
  try {
    const r = rectOverride ?? (el.isConnected ? rect(el) : null);
    const w = vw();
    const h = vh();
    let text = "";
    const field = isFilledIn(el);
    if (!field && el !== D.documentElement && el !== D.body && (!r || (r.width * r.height) / (w * h) < 0.5)) {
      const tw = D.createTreeWalker(el, 4, {
        acceptNode: (n) => (n.parentElement?.isContentEditable || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|TEXTAREA)$/.test(n.parentElement?.tagName ?? "") ? 2 : 1),
      });
      const say = reader();
      while (text.length < 160 && tw.nextNode()) text += say(tw.currentNode);
      // What a few words are can depend on what's around them.
      const kind = finder.kindIn?.(el);
      if (kind) text = `[${kind}]`;
      else if (!finder.kindIn && WORD_WITH_DIGIT.test(text.trim())) text = "";
    }
    // A field's text is its label: what someone typed into it is never kept.
    const textSrc = field ? fieldText(el) : ga(el, "aria-label") || text.trim() || (el.tagName === "INPUT" && (el as HTMLInputElement).value) || ga(el, "placeholder") || ga(el, "alt") || "";
    let node: Element | null = el;
    let f: Record<string, unknown> | null = null;
    for (let i = 0; node && i < 6 && !f; i++, node = node.parentElement) {
      const k = Object.keys(node).find((x) => x.startsWith("__reactFiber$") || x.startsWith("__reactInternalInstance$"));
      if (k) f = (node as unknown as Record<string, Record<string, unknown> | undefined>)[k] ?? null;
    }
    const components: string[] = [];
    let source: string | null = null;
    for (let i = 0; f && i < 60 && components.length < 6; i++, f = (f["return"] as Record<string, unknown> | null) ?? null) {
      const t = f["type"] as { displayName?: string; name?: string; render?: { displayName?: string; name?: string }; type?: { displayName?: string; name?: string } } | null;
      // A plain tag's name ("div") has none of these.
      const name = t && (t.displayName || t.name || t.render?.displayName || t.render?.name || t.type?.displayName || t.type?.name);
      if (name && name.length > 2 && components[components.length - 1] !== name) {
        components.push(name);
        const ds = f["_debugSource"] as { fileName?: string; lineNumber?: number } | undefined;
        if (!source && ds?.fileName) source = `${ds.fileName.replace(/^.*?\/(src|app|components|pages)\//, "$1/")}:${ds.lineNumber ?? 0}`;
      }
    }
    const a = (el.tagName === "A" ? el : el.closest?.("a[href]")) as HTMLAnchorElement | null;
    const href = a?.href && /^https?:\/\//i.test(a.href) ? a.href.slice(0, 500) : undefined;
    return {
      selector: selectorOf(el),
      tag: el.tagName.toLowerCase(),
      text: hidden(String(textSrc)).replace(/\s+/g, " ").trim().slice(0, 80),
      ...(href ? { href } : {}),
      components,
      source,
      rect: r && (r.width || r.height) ? [r.left / w, r.top / h, r.width / w, r.height / h] : null,
    };
  } catch {
    return null;
  }
};

export const inkEl = (t: unknown): boolean => {
  const tag = (t as Element | null)?.tagName;
  if (typeof tag !== "string") return false;
  const low = tag.slice(0, 15).toLowerCase();
  return low.startsWith("autopsy-ink") || low === "autopsy-inspect";
};

export const inspecting = (): boolean => {
  for (let c = D.documentElement?.lastElementChild ?? null; c; c = c.previousElementSibling) {
    if (c.tagName.slice(0, 15).toLowerCase() === "autopsy-inspect") return true;
  }
  return false;
};

export const interactive = (t: EventTarget | null): Element | null => {
  const el = t as Element | null;
  return el?.closest ? el.closest("button,a,[role=button],[role=menuitem],[role=tab],input,select,textarea,label,summary,[onclick]") || el : null;
};
