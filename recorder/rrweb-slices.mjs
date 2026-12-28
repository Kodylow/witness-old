/**
 * rrweb reads a whole page in one go: 200 ms or more on a mid-range phone. This patch to the pinned rrweb copies the
 * page natively at that moment, numbers its nodes, and lets the recorder serialize the copy a little at a time. The
 * serializer, the event format and everything after the first picture stay rrweb's. A big change to the page (a new
 * route, say) is taken as a new picture the same way, as its nodes would otherwise be read in one go too.
 */
const LATE = String.raw`
const BIG_CHANGE = 200;
function lateSnapshot(doc, o) {
  const real = o.mirror, blocked = new Set(document.querySelectorAll(o.blockSelector + "," + "." + o.blockClass));
  const ids = new Map(), lives = new Map(), more = new Map();
  const idOf = (l) => {
    let id = real.getId(l);
    if (id === -1) real.add(l, { id: (id = l.nodeType === 8 || l.nodeName === "SCRIPT" ? -2 : genId()) });
    return id;
  };
  const inert = document.implementation.createHTMLDocument("");
  const pair = (l, c) => {
    const el = l.nodeType === 1, name = el ? l.nodeName : "";
    if (name === "HEAD") {
      // Few nodes, and which of them count is for rrweb to say, so they get their numbers when read.
      ids.set(c, idOf(l));
      for (let a = l.firstChild, b = c.firstChild; a && b; a = a.nextSibling, b = b.nextSibling) lives.set(b, a);
      return;
    }
    const id = idOf(l);
    ids.set(c, id);
    if (id === -2 || !el) return;
    lives.set(c, l);
    if (blocked.has(l) || (o.shadow && _isBlockedElement(l, o.blockClass, o.blockSelector))) {
      more.set(c, { block: true });
      return;
    }
    if (name === "DIALOG" && l.open) more.set(c, { dialog: l.matches(":modal") ? "modal" : "non-modal" });
    const root = l.shadowRoot;
    if (root) {
      const kids = [];
      for (let a = root.firstChild; a; a = a.nextSibling) { const b = inert.importNode(a, true); kids.push(b); const was = o.shadow; o.shadow = true; pair(a, b); o.shadow = was; }
      more.set(c, { ...more.get(c), shadow: kids });
      o.onSerialize(l);
    }
    for (let a = l.firstChild, b = c.firstChild; a && b; a = a.nextSibling, b = b.nextSibling) pair(a, b);
  };
  const html = inert.importNode(doc.documentElement, true);
  const top = { type: 0, id: idOf(doc), childNodes: [], ...(doc.compatMode !== "CSS1Compat" && { compatMode: doc.compatMode }) };
  const doctype = doc.doctype && serializeNodeWithId(doc.doctype, { ...o, doc, skipChild: true, slimDOMOptions: o.slimDOM });
  if (doctype) top.childNodes.push(doctype);
  pair(doc.documentElement, html);
  const ghost = {
    hasNode: (n) => ids.has(n), getId: (n) => ids.get(n) ?? -1,
    add(n, sn) { const l = lives.get(n); ids.set(n, sn.id); if (l && real.getId(l) === -1) real.add(l, { id: sn.id }); },
  };
  const base = { ...o, doc, maskInputOptions: o.maskAllInputs, slimDOMOptions: o.slimDOM, skipChild: true };
  function* read(c, into, how) {
    if (ids.get(c) === -2) return;
    const live = lives.get(c), sheet = live && /^(?:STYLE|LINK|IFRAME)$/.test(live.nodeName);
    if (sheet) yield;
    const sn = serializeNodeWithId(sheet ? live : c, { ...base, mirror: sheet ? real : ghost, onSerialize: sheet ? o.onSerialize : undefined, ...how });
    if (!sn) return;
    yield;
    into.push(sn);
    const extra = more.get(c);
    // Sizes and scrolling are read here, not in the copy: asking for them there would lay the page out again.
    if (extra?.block) {
      const r = live.getBoundingClientRect();
      sn.attributes = { class: sn.attributes.class, rr_width: r.width + "px", rr_height: r.height + "px" };
    } else if (live) {
      if (live.scrollLeft) sn.attributes.rr_scrollLeft = live.scrollLeft;
      if (live.scrollTop) sn.attributes.rr_scrollTop = live.scrollTop;
    }
    if (extra?.dialog) sn.attributes.rr_open_mode = extra.dialog;
    if (how.shadow) sn.isShadow = true;
    if (extra?.block || c.nodeType !== 1 || c.nodeName === "TEXTAREA" || c.nodeName === "IFRAME") return;
    const next = { needsMask: how.needsMask, preserveWhiteSpace: c.nodeName !== "HEAD" && how.preserveWhiteSpace, cssCaptured: typeof sn.attributes._cssText === "string" };
    for (let k = c.firstChild; k; k = k.nextSibling) yield* read(k, sn.childNodes, next);
    if (extra?.shadow) { sn.isShadowHost = true; for (const k of extra.shadow) yield* read(k, sn.childNodes, { ...next, shadow: true }); }
  }
  Object.defineProperty(top, "late", { value: () => read(html, top.childNodes, { preserveWhiteSpace: true }) });
  return top;
}
function bigChange(buffer, mutations) {
  if (buffer.doc !== document || buffer.locked || buffer.frozen) return false;
  let n = 0;
  for (const m of mutations) for (const a of m.addedNodes) if (a.nodeType === 1 && a.isConnected) n += 1 + a.getElementsByTagName("*").length;
  if (n < BIG_CHANGE) return false;
  for (const m of mutations) for (const r of m.removedNodes) if (!r.isConnected) buffer.mirror.removeNodeFromMap(r);
  buffer.texts = []; buffer.attributes = []; buffer.attributeMap = new WeakMap(); buffer.removes = []; buffer.mapRemoves = [];
  buffer.addedSet = new Set(); buffer.movedSet = new Set(); buffer.droppedSet = new Set(); buffer.removesSubTreeCache = new Set(); buffer.movedMap = {};
  takeFullSnapshot(true);
  return true;
}
`;

/** Fails the build, rather than ship an unpatched recorder, when a new rrweb no longer matches. */
export function patchRrweb(source) {
  const swap = (from, to) => {
    if (source.split(from).length !== 2) throw new Error(`rrweb changed: "${from}" is no longer there exactly once`);
    source = source.replace(from, () => to);
  };
  swap("const node = snapshot(document, {", "const node = lateSnapshot(document, {");
  swap("processMutations = (mutations) => {", "processMutations = (mutations) => {\n\t\tif (bigChange(this, mutations)) return;");
  return source + LATE;
}
export const rrwebSlices = { name: "rrweb-slices", setup(b) { b.onLoad({ filter: /@rrweb\/record\/dist\/record\.js$/ }, async ({ path }) => ({ contents: patchRrweb(await (await import("node:fs/promises")).readFile(path, "utf8")), loader: "js" })); } };
