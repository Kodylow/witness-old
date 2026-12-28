# Collector API

The dashboard and the MCP server read Witness through this API. Everything is JSON over HTTPS, served by the collector.

- Times are RFC 3339 strings. `at_ms` is milliseconds from the start of a session.
- Errors are `{ "error": { "code": string, "message": string } }` with a matching HTTP status.
- **Every string that began in a browser is untrusted**: messages, selectors, routes, file names. Render them as text, never as HTML.

## Signing in

There is one owner and no accounts. The owner token is set when the collector starts.

| Request | Result |
|---|---|
| `POST /api/login` `{ "token": string }` | `204`, and an HttpOnly, SameSite=Strict cookie that lasts 30 days |
| `POST /api/logout` | `204` |
| `GET /api/me` | `200 { "ok": true }`, or `401` |

Scripts can send `Authorization: Bearer <owner token>` instead. The separate read-only agent token works on `/mcp` only.
Requests that change something must send `Content-Type: application/json` when they have a body, and are refused when they come from another origin.

## Projects

| Request | Result |
|---|---|
| `GET /api/projects` | `{ "projects": Project[] }` |
| `POST /api/projects` `{ "slug", "name" }` | `201 { "project": Project, "key": string }`. The key is shown once. |
| `PATCH /api/projects/:project` | Any of `name`, `slow_request_ms`, `retention_days`, `storage_cap_bytes`. Returns `Project`. |
| `POST /api/projects/:project/key` | `{ "key": string }`. Replaces the old key at once. |
| `GET /api/projects/:project/filters` | `Filters`: the values that exist, for filling menus |

`:project` is the slug.

## Problems

| Request | Result |
|---|---|
| `GET /api/projects/:project/problems` + filters | `{ "problems": Problem[], "totals": { "visitors", "sessions" }, "range": Range }`, worst first |
| `GET /api/projects/:project/problems/:id` + filters | `ProblemDetail` |
| `GET /api/projects/:project/problems/:id/prompt` | `text/plain`: the fix prompt |
| `GET /api/projects/:project/problems/:id/fix-check?release=` | `FixCheck`. Without `release`, checks the newest release. |

## Sessions

| Request | Result |
|---|---|
| `GET /api/projects/:project/sessions` + filters, `problem`, `limit` (50, at most 200), `cursor` | `{ "sessions": Session[], "next_cursor": string \| null }`, newest first |
| `GET /api/projects/:project/sessions/:id` | `SessionDetail` |
| `GET /api/projects/:project/sessions/:id/chunks/:n` | One stored batch, exactly as the recorder sent it |
| `DELETE /api/projects/:project/sessions/:id` | `204`. Hidden at once; its files are deleted within a minute. |

## Filters

All are optional query parameters and combine with AND:
`from`, `to` (RFC 3339; default is the last 7 days), `route`, `device` (`phone`, `tablet`, `desktop`), `source`, `signal` (a `SignalKind`), `release`.

## Types

```ts
type SignalKind =
  | "js_error" | "failed_request" | "slow_request"
  | "rage_click" | "dead_click" | "quick_back";

/** What a problem is grouped by. A rage or dead click that set off an error belongs to that error. */
type CauseKind = "js_error" | "failed_request" | "slow_request" | "unresponsive_click" | "quick_back";

interface Range { from: string; to: string }

interface Project {
  slug: string;
  name: string;
  created_at: string;
  slow_request_ms: number;
  retention_days: number;      // 1 to 30
  storage_cap_bytes: number;
  storage_used_bytes: number;
  last_seen_at: string | null; // the last batch received
}

interface Filters {
  routes: string[];
  devices: string[];
  sources: string[];
  releases: { id: string; first_seen_at: string }[]; // newest first
  signals: SignalKind[];
}

interface Problem {
  id: string;
  cause: CauseKind;
  title: string;                                // "TypeError in checkout-*.js"
  signals: Partial<Record<SignalKind, number>>; // how it showed up
  visitors: number;
  sessions: number;
  routes: string[];                             // most affected first, at most 5
  first_seen_at: string;
  last_seen_at: string;
  trend: {
    direction: "new" | "rising" | "steady" | "falling";
    previous_visitors: number;                  // the same length of time just before the range
  };
}

interface ProblemDetail {
  problem: Problem;
  evidence: Evidence[];                         // the distinct forms seen, most common first, at most 10
  examples: SessionAt[];                        // the clearest sessions to watch, at most 5
  devices: Record<string, number>;              // sessions per device
  releases: { id: string; sessions: number }[]; // newest first
}

interface Evidence {
  count: number;
  route: string;
  release: string | null;
  error?: { type: string; message: string; file: string | null; line: number | null; column: number | null };
  request?: { method: string; route: string; status: number | null; duration_ms: number | null };
  target?: string; // masked selector
}

interface SessionAt { session: Session; at_ms: number } // open the replay here

interface Session {
  id: string;
  started_at: string;
  duration_ms: number;
  entry_route: string;
  device: string;
  source: string | null;
  release: string | null;
  signals: Partial<Record<SignalKind, number>>;
}

interface SessionDetail {
  session: Session;
  pages: { route: string; at_ms: number }[];
  signals: Signal[];                            // in time order: the replay's key moments
  chunks: { n: number; bytes: number }[];       // in playback order
  complete: boolean;                            // false when a batch is missing
}

interface Signal {
  kind: SignalKind;
  at_ms: number;
  route: string;
  problem_id: string;
  evidence: Evidence;
}

interface FixCheck {
  verdict: "stopped" | "continued" | "too_little_traffic";
  reason: string;                               // one plain sentence
  release: string | null;
  before: { affected: number; sessions: number };
  after: { affected: number; sessions: number };
  sessions_needed: number | null;               // clean sessions still needed before "stopped"
  examples: SessionAt[];                        // when it continued
}
```

A session counts in `before` and `after` only if it reached a page where the problem has been seen, so quiet pages can't make a bug look fixed.
