/**
 * The server half of the package: one route on the app's own address. It serves the two scripts and passes recordings
 * on. It speaks the web's own Request and Response, so it fits any framework that does, and `node()` covers the rest.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { type WitnessConfig, isExcluded } from "../../recorder/src/config";

export type { WitnessConfig };
/** Put in at build time, so an app that bundles its server needs no files beside it. */
declare const LOADER_JS: string, RECORDER_JS: string;

export interface WitnessOptions extends WitnessConfig {
  /** Where recordings go: a collector's address and this project's key, or a function of your own. */
  store: { url: string; key: string } | ((batch: { body: Uint8Array; gzip: boolean }) => Promise<void>);
}
const MAX_BATCH = 2 << 20;
const FORWARD_MS = 5000;

export function witness({ store, ...config }: WitnessOptions) {
  const loader = `window.__witnessConfig=${JSON.stringify(config).replace(/</g, "\\u003c")};${LOADER_JS}`;
  const script = (body: string, seconds: number) => new Response(body, { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": `public, max-age=${seconds}`, "x-content-type-options": "nosniff" } });
  const no = (status: number) => new Response(null, { status });

  async function take(req: Request): Promise<Response> {
    // Only this site's own pages send here. The visitor's cookies and address are never passed on.
    const from = req.headers.get("sec-fetch-site");
    if (from && from !== "same-origin") return no(403);
    const type = req.headers.get("content-type") ?? "";
    const gzip = type === "application/gzip";
    if (!gzip && type !== "application/json") return no(415);
    if (Number(req.headers.get("content-length") ?? 0) > MAX_BATCH || !req.body) return no(413);
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const p of req.body as unknown as AsyncIterable<Uint8Array>) {
      if ((size += p.length) > MAX_BATCH) return no(413);
      parts.push(p);
    }
    const body = new Uint8Array(size);
    let at = 0;
    for (const p of parts) body.set(p, at), (at += p.length);
    try {
      if (typeof store === "function") await store({ body, gzip });
      else {
        const res = await fetch(`${store.url}/v1/ingest`, { method: "POST", body, headers: { "content-type": type, authorization: `Bearer ${store.key}` }, signal: AbortSignal.timeout(FORWARD_MS) });
        if (!res.ok) return no(res.status === 429 ? 429 : 502);
      }
      return no(204);
    } catch {
      return no(502);
    }
  }

  /** Answers a request for Witness, or null when it's the app's own. */
  async function handle(req: Request): Promise<Response | null> {
    const { pathname } = new URL(req.url);
    if (!pathname.startsWith(`${config.endpoint}/`)) return null;
    const file = pathname.slice(config.endpoint.length + 1);
    if (req.method === "GET" && file === "witness.js") return script(loader, 300);
    if (req.method === "GET" && file === "recorder.js") return script(RECORDER_JS, 3600);
    if (req.method === "POST" && file === "i") return take(req);
    return no(404);
  }

  /** The script line for a page, or nothing on a page where Witness must not be. */
  const tag = (path: string) => (isExcluded(config, path) ? "" : `<script defer src="${config.endpoint}/witness.js" referrerpolicy="no-referrer"></script>`);

  /** For Express and plain Node: `app.use(w.node)`. Put it before anything that reads request bodies. */
  async function node(req: IncomingMessage & { originalUrl?: string }, res: ServerResponse, next?: () => void): Promise<void> {
    const path = req.originalUrl ?? req.url ?? "/";
    if (!path.startsWith(`${config.endpoint}/`)) return next?.();
    const headers = new Headers();
    for (const k of ["content-type", "content-length", "sec-fetch-site"]) if (typeof req.headers[k] === "string") headers.set(k, req.headers[k]);
    const body = req.method === "POST" ? (req as unknown as BodyInit) : undefined;
    const out = (await handle(new Request(`http://app${path}`, { method: req.method, headers, body, duplex: "half" } as RequestInit)))!;
    res.writeHead(out.status, Object.fromEntries(out.headers));
    res.end(out.body ? Buffer.from(await out.arrayBuffer()) : undefined);
  }
  return { handle, node, tag };
}
