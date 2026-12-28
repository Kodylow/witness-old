/**
 * The one gate every rrweb event passes before it can be stored for sending. It keeps only what is on a list;
 * anything rrweb adds in a later version is dropped until somebody decides it's safe.
 */
import { type Masker, maskText, outText } from "./mask";

type Attrs = Record<string, unknown>;
interface SNode { type: number; id: number; rootId?: number; tagName?: string; attributes?: Attrs; childNodes?: SNode[]; textContent?: string; isStyle?: boolean; isSVG?: boolean; needBlock?: boolean; isShadow?: boolean; isShadowHost?: boolean; name?: string; compatMode?: string; isCustom?: boolean }

const NUM = /^[-+\d.eE,\s%]*(?:px|r?em|deg)?$/;
/** Attributes made of numbers only. */
const NUMBERS = new Set("width height x y x1 y1 x2 y2 cx cy r rx ry dx dy fx fy viewbox points offset opacity fill-opacity stroke-opacity stop-opacity stroke-width stroke-dasharray stroke-dashoffset stroke-miterlimit font-size letter-spacing rows cols colspan rowspan span size maxlength min max step rr_scrollleft rr_scrolltop pathlength stddeviation markerwidth markerheight refx refy textlength".split(" "));
/** Attributes with a fixed set of values. */
const WORDS: Record<string, RegExp> = {
  type: /^(?:text|email|tel|url|number|search|password|date|time|datetime-local|month|week|color|range|file|checkbox|radio|submit|button|reset|image|hidden|text\/css)$/i,
  dir: /^(?:ltr|rtl|auto)$/i,
  role: /^(?:alert|alertdialog|application|article|banner|button|cell|checkbox|columnheader|combobox|complementary|contentinfo|dialog|document|feed|figure|form|grid|gridcell|group|heading|img|link|list|listbox|listitem|log|main|menu|menubar|menuitem|menuitemcheckbox|menuitemradio|meter|navigation|none|note|option|presentation|progressbar|radio|radiogroup|region|row|rowgroup|rowheader|scrollbar|search|searchbox|separator|slider|spinbutton|status|switch|tab|table|tablist|tabpanel|term|textbox|timer|toolbar|tooltip|tree|treegrid|treeitem)$/,
  "text-anchor": /^(?:start|middle|end)$/,
  "dominant-baseline": /^(?:auto|alphabetic|baseline|central|hanging|ideographic|mathematical|middle|text-after-edge|text-before-edge|text-bottom|text-top)$/,
  "alignment-baseline": /^(?:auto|alphabetic|baseline|central|hanging|ideographic|mathematical|middle|text-after-edge|text-before-edge|text-bottom|text-top)$/,
  "stroke-linecap": /^(?:butt|round|square)$/,
  "stroke-linejoin": /^(?:miter|round|bevel)$/,
  "fill-rule": /^(?:nonzero|evenodd)$/,
  "clip-rule": /^(?:nonzero|evenodd)$/,
  preserveaspectratio: /^(?:none|x(?:Min|Mid|Max)Y(?:Min|Mid|Max))(?: (?:meet|slice))?$/,
  gradientunits: /^(?:userSpaceOnUse|objectBoundingBox)$/,
  patternunits: /^(?:userSpaceOnUse|objectBoundingBox)$/,
  clippathunits: /^(?:userSpaceOnUse|objectBoundingBox)$/,
  "vector-effect": /^(?:none|non-scaling-stroke)$/,
  "font-weight": /^(?:\d{3}|bold|normal)$/,
  "font-style": /^(?:italic|normal|oblique)$/,
  rr_width: /^[\d.]+px$/,
  rr_height: /^[\d.]+px$/,
  rr_open_mode: /^(?:modal|non-modal)$/,
  align: /^(?:left|right|center|justify)$/i,
  valign: /^(?:top|middle|bottom|baseline)$/i,
  wrap: /^(?:soft|hard|off)$/i,
};
const FLAGS = new Set(["hidden", "open", "disabled", "readonly", "required", "multiple", "inert", "novalidate"]);
const COLORS = new Set(["fill", "stroke", "stop-color", "color", "flood-color", "bgcolor"]);
const LINKS_IN = new Set(["clip-path", "mask", "filter", "marker-start", "marker-mid", "marker-end"]);
const TRANSFORM = /^(?:(?:translate|scale|rotate|matrix|skewX|skewY)\([-+\d.eE,\s]*\)[\s,]*)*$/;
const PATH = /^[\s\d.,eE+\-MmLlHhVvCcSsQqTtAaZz]*$/;
/** States a stylesheet draws from. Which option somebody picked (checked, selected, pressed) is an answer, so it's not here. */
const STATE = /^(?:data-(?:state|orientation|side|align|theme|size|variant)|aria-(?:expanded|hidden|busy|disabled|orientation|current|invalid))$/;
const STATE_VALUE = /^(?:true|false|open|closed|page|step|horizontal|vertical|top|bottom|left|right|start|end|center|light|dark|sm|md|lg|xl|default|primary|secondary|on|off|active|inactive|)$/;
/** Tags the browser knows. An unknown one is drawn as a plain box. */
const TAG = /^[a-z][a-z0-9-]*$/i;

export class DomGate {
  constructor(private m: Masker) {}

  private attr(tag: string, name: string, v: unknown): unknown {
    const k = name.toLowerCase();
    if (v === null) return k in WORDS || k === "class" || k === "style" || k === "id" || NUMBERS.has(k) || FLAGS.has(k) || COLORS.has(k) || STATE.test(k) || k === "d" || k === "transform" || k === "placeholder" ? null : undefined;
    if (FLAGS.has(k)) return k === "hidden" && v === "until-found" ? v : "";
    if (typeof v === "number") return NUMBERS.has(k) ? v : undefined;
    if (v === true || typeof v !== "string") return undefined;
    if (k === "class") return this.m.className(v);
    if (k === "style") return this.m.style(v);
    if (k === "id" || k === "for") return this.m.id(v);
    if (k === "_csstext") return this.m.sheet(v);
    if (NUMBERS.has(k)) return NUM.test(v) ? v : undefined;
    if (k === "d") return PATH.test(v) ? v : undefined;
    if (k === "transform" || k === "gradienttransform" || k === "patterntransform") return TRANSFORM.test(v) ? v : undefined;
    if (COLORS.has(k) || LINKS_IN.has(k)) {
      const ref = /^url\(["']?#([^"')]+)["']?\)$/.exec(v);
      if (ref) return `url(#${this.m.id(ref[1]!)})`;
      return COLORS.has(k) && (v === "none" || v === "currentColor" || /^var\(--[\w-]+\)$/.test(v) || CSS.supports("color", v)) ? v : undefined;
    }
    if (WORDS[k]) return WORDS[k].test(v) ? v : undefined;
    if (STATE.test(k)) return STATE_VALUE.test(v) ? v : undefined;
    if (k === "font-family") return this.m.value(k, v) ?? undefined;
    if (k === "placeholder") return maskText(v);
    if (k === "href" || k === "xlink:href") return (tag === "use" || /gradient$/i.test(tag) || tag === "textpath") && v[0] === "#" ? `#${this.m.id(v.slice(1))}` : tag === "a" ? "#" : undefined;
    return undefined;
  }

  attrs(tag: string, a: Attrs): Attrs {
    const out: Attrs = {};
    for (const k in a) {
      const v = a[k];
      if (k === "style" && v && typeof v === "object") {
        const st: Attrs = {};
        for (const p in v as Attrs) {
          const x = (v as Record<string, string | false | [string, string]>)[p]!;
          if (!/^-{0,2}[\w-]+$/.test(p)) continue;
          if (x === false) st[p] = false;
          else {
            const val = this.m.value(p, typeof x === "string" ? x : x[0]);
            if (val !== null) st[p] = typeof x === "string" ? val : [val, "important"];
          }
        }
        out[k] = st;
        continue;
      }
      const kept = this.attr(tag, k, v);
      if (kept !== undefined) out[k] = kept;
    }
    return out;
  }

  /** One node, without its children. */
  private one(n: SNode): SNode | null {
    const base = { id: n.id, ...(n.rootId ? { rootId: n.rootId } : {}), ...(n.isShadow ? { isShadow: true } : {}), ...(n.isShadowHost ? { isShadowHost: true } : {}) };
    switch (n.type) {
      case 0:
        return { type: 0, ...base, childNodes: [], ...(n.compatMode === "BackCompat" ? { compatMode: "BackCompat" } : {}) };
      case 1:
        return { type: 1, ...base, name: "html", publicId: "", systemId: "" } as SNode;
      case 2: {
        const tag = TAG.test(n.tagName ?? "") ? n.tagName!.toLowerCase() : "div";
        // Names nobody but the app's author can have made up, or none.
        const known = tag.includes("-") ? "div" : tag;
        const sheet = tag === "style" || (tag === "link" && typeof n.attributes?.["_cssText"] === "string");
        const attributes = this.attrs(tag, n.attributes ?? {});
        if (n.needBlock || n.attributes?.["rr_width"]) attributes["data-witness-box"] = /^(?:img|picture|video|audio|canvas|iframe)$/.test(tag) ? tag : "box";
        // A picture inside a drawing is measured in the drawing's own units, so it becomes a plain rectangle there.
        if (tag === "image") attributes["fill"] = "#c9ced6";
        return { type: 2, ...base, tagName: tag === "image" ? "rect" : sheet && tag === "link" ? "link" : n.isSVG ? n.tagName! : known, attributes, childNodes: [], ...(n.isSVG ? { isSVG: true } : {}), ...(n.needBlock ? { needBlock: true } : {}) };
      }
      case 3:
        return { type: 3, ...base, textContent: n.isStyle ? this.m.sheet(n.textContent ?? "") : outText(n.textContent) };
      default:
        // Comments and CDATA keep their place in the tree and lose their words.
        return { type: 5, ...base, textContent: "" };
    }
  }

  /** Copies a tree, handing back control every so often so a big page never holds the main thread. */
  *tree(root: SNode): Generator<void, SNode | null> {
    this.learn(root);
    yield;
    const top = this.one(root);
    if (!top) return null;
    const stack: [SNode, SNode][] = [[root, top]];
    let n = 0;
    while (stack.length) {
      const [from, to] = stack.pop()!;
      for (const c of from.childNodes ?? []) {
        // A script's or template's words, and a style's (its text is in _cssText).
        if (from.tagName === "script" || from.tagName === "noscript") continue;
        const k = this.one(c.type === 3 && from.tagName === "style" ? { ...c, isStyle: true } : c);
        if (!k) continue;
        to.childNodes!.push(k);
        if (c.childNodes?.length) stack.push([c, k]);
        if (++n % 60 === 0) yield;
      }
    }
    return top;
  }
  /** Reads every stylesheet in a tree first, so a class can be told from a name whichever comes first. */
  learn(root: SNode): void {
    const stack = [root];
    while (stack.length) {
      const n = stack.pop()!;
      const css = n.attributes?.["_cssText"];
      if (typeof css === "string") this.m.css.learn(css);
      if (n.tagName === "style") for (const c of n.childNodes ?? []) if (c.textContent) this.m.css.learn(c.textContent);
      if (n.childNodes && n.tagName !== "svg") for (const c of n.childNodes) if (c.type === 2 || c.type === 0) stack.push(c);
    }
  }

  *event(e: { type: number; data: any; timestamp: number }, tagOf: (id: number) => string): Generator<void, object | null> {
    const at = { type: e.type, timestamp: e.timestamp };
    const d = e.data;
    if (e.type === 4) return { ...at, data: { href: `${location.origin}${this.m.url(d.href)}`, width: d.width, height: d.height } };
    if (e.type === 2) return { ...at, data: { node: yield* this.tree(d.node), initialOffset: d.initialOffset } };
    if (e.type === 0 || e.type === 1) return { ...at, data: {} };
    if (e.type !== 3) return null;
    switch (d.source) {
      case 0: {
        const adds = [];
        for (const a of d.adds) {
          const css = a.node?.textContent;
          const inStyle = tagOf(a.parentId) === "style";
          if (inStyle && css) this.m.css.learn(css);
          const node = yield* this.tree(inStyle ? { ...a.node, isStyle: true } : a.node);
          if (node) adds.push({ parentId: a.parentId, nextId: a.nextId, ...(a.previousId !== undefined ? { previousId: a.previousId } : {}), node });
        }
        yield;
        const texts = d.texts.map((t: { id: number; value: string | null }) => ({ id: t.id, value: t.value === null ? null : outText(t.value) }));
        const attributes = d.attributes.map((a: { id: number; attributes: Attrs }) => ({ id: a.id, attributes: this.attrs(tagOf(a.id), a.attributes) })).filter((a: { attributes: Attrs }) => Object.keys(a.attributes).length);
        const removes = d.removes.map((r: { parentId: number; id: number; isShadow?: boolean }) => ({ parentId: r.parentId, id: r.id, ...(r.isShadow ? { isShadow: true } : {}) }));
        if (!adds.length && !texts.length && !attributes.length && !removes.length) return null;
        return { ...at, data: { source: 0, adds, texts, attributes, removes, ...(d.isAttachIframe ? { isAttachIframe: true } : {}) } };
      }
      case 1:
      case 6:
      case 12:
        return { ...at, data: { source: d.source, positions: d.positions.map((p: { x: number; y: number; id: number; timeOffset: number }) => ({ x: p.x, y: p.y, id: p.id, timeOffset: p.timeOffset })) } };
      case 2:
        return { ...at, data: { source: 2, type: d.type, id: d.id, x: d.x, y: d.y, ...(d.pointerType !== undefined ? { pointerType: d.pointerType } : {}) } };
      case 3:
        return { ...at, data: { source: 3, id: d.id, x: d.x, y: d.y } };
      case 4:
        return { ...at, data: { source: 4, width: d.width, height: d.height } };
      case 8: {
        const rule = (r: { rule: string; index?: unknown }) => (this.m.css.learn(r.rule), { rule: this.m.sheet(r.rule), ...(r.index !== undefined ? { index: r.index } : {}) });
        return { ...at, data: { source: 8, ...(d.id ? { id: d.id } : {}), ...(d.styleId ? { styleId: d.styleId } : {}), ...(d.adds ? { adds: d.adds.map(rule) } : {}), ...(d.removes ? { removes: d.removes.map((r: { index: unknown }) => ({ index: r.index })) } : {}), ...(typeof d.replace === "string" ? { replace: this.m.sheet(d.replace) } : {}), ...(typeof d.replaceSync === "string" ? { replaceSync: this.m.sheet(d.replaceSync) } : {}) } };
      }
      case 15:
        return { ...at, data: { source: 15, id: d.id, styleIds: d.styleIds, ...(d.styles ? { styles: d.styles.map((s: { styleId: number; rules: { rule: string; index?: number }[] }) => ({ styleId: s.styleId, rules: s.rules.map((r) => (this.m.css.learn(r.rule), { rule: this.m.sheet(r.rule), ...(r.index !== undefined ? { index: r.index } : {}) })) })) } : {}) } };
      case 13: {
        const set = d.set && this.m.value(String(d.set.property), String(d.set.value ?? ""));
        return d.set && set === null ? null : { ...at, data: { source: 13, ...(d.id ? { id: d.id } : {}), ...(d.styleId ? { styleId: d.styleId } : {}), index: d.index, ...(d.set ? { set: { property: d.set.property, value: set, priority: d.set.priority ? "important" : undefined } } : {}), ...(d.remove ? { remove: { property: d.remove.property } } : {}) } };
      }
      // Input values (5), selections, media, fonts, canvas, logs and anything new: never leaves.
      default:
        return null;
    }
  }
}
