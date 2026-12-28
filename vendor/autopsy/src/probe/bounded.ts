/** Bounded reads: the start of a value's JSON or of a response's text, without building the rest. */
import { ct, st } from "./dom";

type Open = { v: object; arr: boolean; n: number };
/** One replacer call: the holder, the key, the value (after toJSON). */
type Step = [holder: unknown, k: string, v: unknown];

const isNone = (v: unknown) => v === undefined || typeof v === "function" || typeof v === "symbol";

/** The text JSON.stringify had written after these replacer calls (enough of long strings to fill `max`). */
const textOf = (steps: Step[], max: number): string => {
  let out = "";
  const open: Open[] = [];
  const quote = (s: string) => JSON.stringify(s.slice(0, max));
  for (const [holder, k, v] of steps) {
    while (open.length && open[open.length - 1]!.v !== holder) {
      const o = open.pop()!;
      if (o.n) out += o.arr ? "]" : "}";
      else if (o.arr) out += "[]";
      else out += o.v instanceof Number || o.v instanceof String || o.v instanceof Boolean ? JSON.stringify(o.v.valueOf()) : "{}";
    }
    const top = open[open.length - 1];
    if (isNone(v) && !top?.arr) continue;
    if (top) out += (top.n++ ? "," : top.arr ? "[" : "{") + (top.arr ? "" : `${quote(k)}:`);
    if (typeof v === "object" && v) open.push({ v, arr: Array.isArray(v), n: 0 });
    else out += isNone(v) ? "null" : typeof v === "string" ? quote(v) : JSON.stringify(v);
  }
  return out.slice(0, max);
};

/**
 * `JSON.stringify(root).slice(0, max)`, stopping once `max` characters are certain. The page's own
 * JSON.stringify does the walking (getters, toJSON, proxies and key order are the platform's, and run
 * at most as often as without a limit); the replacer counts the least each value can take and throws
 * to stop it. Text that fits is what JSON.stringify returned. Throws where it would within the limit.
 */
export const jsonHead = (root: unknown, max: number): string => {
  const steps: Step[] = [];
  let least = 0;
  let full = false;
  try {
    return JSON.stringify(root, function (this: unknown, k: string, v: unknown) {
      // A bracket or comma, the key, and the value (an object's own brackets count with its members).
      const arr = Array.isArray(this);
      if (arr || !isNone(v)) least += (steps.length ? (arr ? 1 : k.length + 4) : 0) + (typeof v === "string" ? v.length + 2 : typeof v === "object" && v ? 0 : 1);
      steps.push([this, k, v]);
      if (least >= max) {
        full = true;
        throw 0;
      }
      return v;
    }).slice(0, max);
  } catch (e) {
    if (full) return textOf(steps, max);
    throw e;
  }
};

/** Leading whitespace read past before giving up on finding `max` characters of text. */
const BLANK_MAX = 65_536;

/**
 * The start of a response's text, from a copy: at least `max` characters after leading whitespace, or
 * all of it. The copy is then let go, so the page alone decides how much of the body is read. A page
 * that cancels its own copy can't be seen from here, so a body still short after `wait` ms is let go too.
 */
export const bodyHead = async (res: Response, max: number, wait = 30_000): Promise<string> => {
  const rd = res.clone().body?.getReader();
  if (!rd) return "";
  const stop = () => void rd.cancel().catch(() => undefined);
  const timer = st(stop, wait);
  const td = new TextDecoder();
  let t = "";
  try {
    for (;;) {
      const { done, value } = await rd.read();
      if (done) return t + td.decode();
      for (let o = 0; o < value.length; o += 8192) {
        t += td.decode(value.subarray(o, o + 8192), { stream: true });
        if (t.length >= BLANK_MAX || t.trimStart().length >= max) return t;
      }
    }
  } finally {
    ct(timer);
    stop();
  }
};
