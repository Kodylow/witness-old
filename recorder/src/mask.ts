import { type WitnessConfig, isStaticFile, routeOf } from "./config";

/** Marks text an element opted in to showing, on its way from rrweb's hook to the sanitizer. Never sent. */
export const SHOWN = `\uE0F1${Math.random().toString(36).slice(2)}\uE0F1`;
/** Same length, so lines still wrap where they did. Spaces stay. A narrow letter in every nine brings the width near real words'. */
export const maskText = (s: string) => {
  let n = 0;
  return s.replace(/\S/gu, () => (++n % 9 === 5 ? "i" : "x"));
};
const isMasked = (s: string) => /^[\sxi]*$/.test(s) && maskText(s) === s;
export const outText = (s: unknown): string => {
  if (typeof s !== "string") return "";
  if (s.startsWith(SHOWN)) return s.slice(SHOWN.length);
  return isMasked(s) ? s : maskText(s);
};

/** Names a stylesheet mentions: written by the app's author, so safe to keep on an element. */
export class CssNames {
  readonly classes = new Set<string>();
  readonly ids = new Set<string>();
  readonly fonts = new Set<string>();
  learn(css: string): void {
    // Strings and addresses can hold anything, so names inside them don't count.
    const bare = css.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|url\([^)]*\)/g, " ");
    for (const m of bare.matchAll(/([.#])(-?(?:[_a-zA-Z\u0080-\uffff]|\\[^\n])(?:[\w\u0080-\uffff-]|\\[0-9a-fA-F]{1,6} ?|\\[^\n])*)/g)) (m[1] === "." ? this.classes : this.ids).add(unescapeCss(m[2]!));
    for (const m of css.matchAll(/@font-face\s*\{[^}]*?font-family:\s*["']?([^;"'}]+)/g)) this.fonts.add(m[1]!.trim().toLowerCase());
  }
}
const unescapeCss = (s: string) => s.replace(/\\([0-9a-fA-F]{1,6}) ?|\\(.)/g, (_, hex: string, ch: string) => (hex ? String.fromCodePoint(parseInt(hex, 16)) : ch));

const GENERIC_FONT = /^(?:serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-[a-z-]+|-apple-system|inherit|initial|arial|helvetica|georgia|times new roman|courier new|menlo|segoe ui|roboto)$/;
/** Properties whose value is a name somebody made up. */
const NAMING = /^(?:animation|animation-name|grid-area|grid-(?:row|column)(?:-start|-end)?|grid-template(?:-areas)?|view-transition-name|view-timeline.*|scroll-timeline.*|timeline-scope|container(?:-name)?|counter-.*|anchor-name|position-anchor|will-change|content|quotes|page|font-feature-settings|font-variation-settings)$/;
const NUMERIC = /^(?:[-+\d.,%()/*\s]|px|r?em|r?ex|ch|lh|[sdl]?v(?:h|w|min|max|b|i)|deg|turn|m?s|fr|calc|min|max|clamp|minmax|repeat|auto|auto-fi[tl]l?|min-content|max-content|fit-content|none|var\(--[\w-]+\)|#[\da-fA-F]{3,8}\b|rgba?|hsla?|oklch|oklab)*$/;

export class Masker {
  readonly css = new CssNames();
  private ids = new Map<string, string>();
  private styles = new Map<string, string>();
  private scratch: CSSStyleDeclaration;
  constructor(private cfg: WitnessConfig) {
    this.scratch = document.implementation.createHTMLDocument("").createElement("i").style;
  }

  className(v: string): string {
    return v.split(/\s+/).filter((c) => this.css.classes.has(c)).join(" ");
  }
  /** An id the stylesheet doesn't name becomes a number: links between elements still work, its words are gone. */
  id(v: string): string {
    if (this.css.ids.has(v)) return v;
    let n = this.ids.get(v);
    if (!n) this.ids.set(v, (n = `w${this.ids.size + 1}`));
    return n;
  }

  value(prop: string, v: string): string | null {
    if (NAMING.test(prop)) return null;
    if (/["'\\]|url\(/i.test(v) && prop !== "font-family") {
      const local = /^url\(["']?#([^"')]+)["']?\)$/.exec(v.trim());
      return local ? `url(#${this.id(local[1]!)})` : null;
    }
    if (prop === "font-family") return v.split(",").every((f) => ((f = f.trim().replace(/^["']|["']$/g, "").toLowerCase()), GENERIC_FONT.test(f) || this.css.fonts.has(f))) ? v : null;
    if (prop.startsWith("--")) return NUMERIC.test(v) || CSS.supports("color", v) ? v : null;
    return v;
  }
  style(v: string): string {
    const had = this.styles.get(v);
    if (had !== undefined) return had;
    // The browser's own parser throws away anything that isn't a real declaration.
    this.scratch.cssText = v;
    let out = "";
    for (let i = 0; i < this.scratch.length; i++) {
      const p = this.scratch[i]!;
      const val = this.value(p, this.scratch.getPropertyValue(p));
      if (val !== null && (!p.startsWith("--") || /^--[\w-]+$/.test(p))) out += `${p}:${val}${this.scratch.getPropertyPriority(p) ? "!important" : ""};`;
    }
    if (this.styles.size > 2000) this.styles.clear();
    this.styles.set(v, out);
    return out;
  }

  /** Stylesheet text: strings masked, every address removed except the app's own font files. */
  sheet(css: string): string {
    return css
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/@import[^;]*;/g, "")
      .replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/g, (_, a?: string, b?: string, c?: string) => {
        const raw = (a ?? b ?? c ?? "").trim();
        if (raw[0] === "#") return `url(#${this.id(raw.slice(1))})`;
        try {
          const u = new URL(raw, location.href);
          if (/\.woff2?$/.test(u.pathname) && isStaticFile(this.cfg, u)) return `url("${u.pathname}")`;
        } catch {
          /* not an address */
        }
        return 'url("")';
      })
      .replace(/(content\s*:\s*)([^;}]*)/g, (_, k: string, v: string) => k + v.replace(/"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'/g, (_s, a?: string, b?: string) => `"${(a ?? b ?? "").replace(/\\[0-9a-fA-F]{1,6} ?|[A-Za-z0-9]/g, (t) => (t[0] === "\\" ? t : "x"))}"`))
      .replace(/(\[[\w-]+[~|^$*]?=)("[^"]*"|'[^']*'|[^\]]*)/g, (m, k: string, v: string) => (/^["']?(?:[a-z-]{1,24})["']?(?:\s+i)?$/.test(v) ? m : `${k}"x"`));
  }

  url(raw: string): string {
    return routeOf(this.cfg, raw);
  }
}
