/** What an app tells Witness about itself. Nothing app-specific lives anywhere else. */
export interface WitnessConfig {
  /** Where batches go: a path on the app's own domain. */
  endpoint: string;
  project: string;
  /** Which deploy this page came from. Fix checks compare releases. */
  release: string;
  /** Known page and API routes, such as "/towns/:slug". A path that matches none is masked piece by piece. */
  routes: string[];
  /** Routes, and everything under them, where nothing may load, run or be sent. ":any" stands for one piece. */
  exclude: string[];
  /** Folders of built files, whose names hold no visitor data ("/assets/"). */
  staticPaths: string[];
  /** Extra elements to replace with an empty box. */
  block?: string;
  /** True: wait for `witness.consent(true)` before recording anything. */
  requireConsent?: boolean;
}

const parts = (path: string) => path.split("/").filter(Boolean);

export function isExcluded(cfg: WitnessConfig, path: string): boolean {
  let p: string;
  try {
    p = decodeURIComponent(path);
  } catch {
    return true;
  }
  // Compared the way a forgiving router would: any case, repeated and trailing slashes ignored.
  p = `/${parts(p.toLowerCase()).join("/")}`;
  const segs = parts(p);
  return cfg.exclude.map(parts).some((e) => e.length <= segs.length && e.every((s, i) => s[0] === ":" || s === segs[i]));
}

/** A URL reduced to a route: no host unless it's another site's, no query, no fragment, no value from the path. */
export function routeOf(cfg: WitnessConfig, raw: string): string {
  let u: URL;
  try {
    u = new URL(raw, location.href);
  } catch {
    return "/:unknown";
  }
  if (!/^(https?|wss?):$/.test(u.protocol)) return `${u.protocol}:hidden`;
  const own = u.host === location.host;
  if (!own) return "https://:other-site/";
  if (isStaticFile(cfg, u)) return u.pathname;
  const segs = parts(u.pathname);
  const fits = cfg.routes.map(parts).find((r) => r.length === segs.length && r.every((s, i) => s[0] === ":" || s === segs[i]));
  if (fits) return `/${fits.join("/")}`;
  const words = new Set(cfg.routes.flatMap(parts).filter((s) => s[0] !== ":"));
  return `/${segs.map((s) => (words.has(s) ? s : ":hidden")).join("/")}`;
}

/** A built file: in a folder the app names, and one the page's own code loaded. */
export function isStaticFile(cfg: WitnessConfig, u: URL): boolean {
  return u.host === location.host && /^[\w./-]+\.(?:m?js|css|woff2?)$/.test(u.pathname) && cfg.staticPaths.some((p) => u.pathname.startsWith(p));
}
