/**
 * Typed Olostep v1 REST client with credit + latency telemetry.
 * Schemas verified against live API on this account:
 *  - POST /v1/searches  {query, limit, exclude_domains} -> result.links[{url,title,description}], credits_consumed (15)
 *  - POST /v1/scrapes   {url_to_scrape, formats, storage} -> result.{markdown_content, html_content, *_hosted_url}, credits_consumed (1)
 *  - POST /v1/answers   {task, json_format} -> result.{json_content (string), sources[]} (20 credits, not echoed)
 *  - POST /v1/maps, /v1/monitors, /v1/batches per docs.olostep.com
 * Note: the `screenshot` format returned null + ~45s latency on this account, so we do not request it.
 */

const BASE = "https://api.olostep.com";

export interface CallMeta {
  endpoint: string;
  status: number;
  latencyMs: number;
  credits: number;
}

export class OlostepError extends Error {
  constructor(
    message: string,
    public status: number,
    public code: string | null,
    public meta: CallMeta,
  ) {
    super(message);
  }
}

/** Documented credit costs, used when the response does not echo credits_consumed. */
const KNOWN_COST: Record<string, number> = {
  "/v1/searches": 15,
  "/v1/scrapes": 1,
  "/v1/answers": 20,
  "/v1/maps": 1,
};

function key() {
  const k = process.env.OLOSTEP_API_KEY;
  if (!k) throw new Error("OLOSTEP_API_KEY is not set in .env.local");
  return k;
}

async function request<T>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown, timeoutMs = 30000): Promise<{ data: T; meta: CallMeta }> {
  const t0 = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      headers: { Authorization: `Bearer ${key()}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
      cache: "no-store",
    });
  } catch (e) {
    const meta = { endpoint: path, status: 0, latencyMs: Date.now() - t0, credits: 0 };
    const aborted = (e as Error).name === "AbortError";
    throw new OlostepError(aborted ? `Timed out after ${timeoutMs / 1000}s` : `Network error: ${(e as Error).message}`, 0, aborted ? "timeout" : "network", meta);
  } finally {
    clearTimeout(timer);
  }
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON body */
  }
  const basePath = path.split("?")[0].replace(/\/[a-z]+_[a-z0-9]+.*$/i, "");
  const credits = res.ok
    ? typeof json.credits_consumed === "number"
      ? (json.credits_consumed as number)
      : method === "POST"
        ? (KNOWN_COST[basePath] ?? 0)
        : 0
    : 0;
  const meta: CallMeta = { endpoint: path.split("?")[0], status: res.status, latencyMs: Date.now() - t0, credits };
  if (!res.ok) {
    const detail = (json.detail as string) || (json.title as string) || text.slice(0, 200);
    throw new OlostepError(detail, res.status, (json.code as string) ?? null, meta);
  }
  return { data: json as T, meta };
}

// ---------- Searches ----------
export interface SearchLink {
  url: string;
  title: string;
  description: string;
}
export async function search(query: string, opts: { limit?: number; excludeDomains?: string[] } = {}) {
  const { data, meta } = await request<{ id: string; result?: { links?: Record<string, string>[] } }>("POST", "/v1/searches", {
    query,
    limit: opts.limit ?? 5,
    exclude_domains: opts.excludeDomains ?? [],
  });
  const links: SearchLink[] = (data.result?.links ?? [])
    .map((l) => ({ url: l.url || l.link || "", title: l.title || "", description: l.description || l.snippet || "" }))
    .filter((l) => l.url);
  return { id: data.id, links, meta };
}

// ---------- Scrapes ----------
export interface ScrapeResult {
  id: string;
  url: string;
  markdown: string | null;
  html: string | null;
  htmlHostedUrl: string | null;
  markdownHostedUrl: string | null;
  statusCode: number | null;
}
export async function scrape(url: string, opts: { formats?: string[]; waitMs?: number; timeoutMs?: number; retention?: string } = {}) {
  const body: Record<string, unknown> = {
    url_to_scrape: url,
    formats: opts.formats ?? ["markdown", "html"],
    storage: { expires_in: opts.retention ?? "90d" },
  };
  if (opts.waitMs) body.wait_before_scraping = opts.waitMs;
  const { data, meta } = await request<{ id: string; result?: Record<string, unknown> }>("POST", "/v1/scrapes", body, opts.timeoutMs ?? 25000);
  const r = data.result ?? {};
  const result: ScrapeResult = {
    id: data.id,
    url,
    markdown: (r.markdown_content as string) ?? null,
    html: (r.html_content as string) ?? null,
    htmlHostedUrl: (r.html_hosted_url as string) ?? null,
    markdownHostedUrl: (r.markdown_hosted_url as string) ?? null,
    statusCode: ((r.page_metadata as Record<string, number>)?.status_code as number) ?? null,
  };
  return { result, meta };
}

// ---------- Answers ----------
export async function answer<T extends Record<string, string>>(task: string, jsonFormat: T) {
  const { data, meta } = await request<{ id: string; result?: { json_content?: string | object; sources?: string[] } }>(
    "POST",
    "/v1/answers",
    { task, json_format: jsonFormat },
    60000,
  );
  let parsed: Record<string, unknown> = {};
  const jc = data.result?.json_content;
  if (typeof jc === "string") {
    try {
      parsed = JSON.parse(jc);
    } catch {
      parsed = { raw: jc };
    }
  } else if (jc && typeof jc === "object") parsed = jc as Record<string, unknown>;
  return { id: data.id, json: parsed, sources: data.result?.sources ?? [], meta };
}

// ---------- Maps ----------
export async function map(url: string, opts: { searchQuery?: string; topN?: number } = {}) {
  const { data, meta } = await request<{ id: string; urls?: string[]; urls_count?: number }>("POST", "/v1/maps", {
    url,
    ...(opts.searchQuery ? { search_query: opts.searchQuery } : {}),
    ...(opts.topN ? { top_n: opts.topN } : {}),
  }, 60000);
  return { id: data.id, urls: data.urls ?? [], count: data.urls_count ?? 0, meta };
}

// ---------- Monitors ----------
export async function createMonitor(body: { query: string; frequency: string; source_policy?: Record<string, string[]> }) {
  return request<Record<string, unknown>>("POST", "/v1/monitors", body, 30000);
}
export async function getMonitor(id: string) {
  return request<Record<string, unknown>>("GET", `/v1/monitors/${id}`);
}
export async function pauseMonitor(id: string) {
  return request<Record<string, unknown>>("POST", `/v1/monitors/${id}/pause`);
}
export async function deleteMonitor(id: string) {
  return request<Record<string, unknown>>("DELETE", `/v1/monitors/${id}`);
}

// ---------- Batches ----------
export async function createBatch(items: { custom_id: string; url: string }[]) {
  return request<{ id: string; status: string; total_urls: number }>("POST", "/v1/batches", { items }, 30000);
}
export async function getBatch(id: string) {
  return request<Record<string, unknown>>("GET", `/v1/batches/${id}`);
}

// ---------- Account ----------
export async function creditBalance(): Promise<number | null> {
  try {
    const { data } = await request<{ credits?: number }>("GET", "/user/credits/info", undefined, 10000);
    return typeof data.credits === "number" ? data.credits : null;
  } catch {
    return null;
  }
}
