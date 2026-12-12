/**
 * BrandShield agent loop. Emits structured events for live streaming and persists everything to SQLite.
 *  1. Baseline      POST /v1/scrapes (official page)            ~1 credit
 *  2. Plan          Gemini (fallback: rules)                    0 credits
 *  3. Hunt          POST /v1/searches x3 concurrent             ~45 credits
 *  4. Capture       POST /v1/scrapes x<=6 concurrent + SHA-256  ~6 credits
 *  5. Score         Gemini batch scoring (fallback: rules)      0 credits
 *  6. Verify        POST /v1/answers x<=2 (top risk, non-marketplace) ~40 credits
 */
import * as olo from "./olostep";
import { OlostepError, type SearchLink } from "./olostep";
import * as store from "./db";
import * as H from "./heuristics";
import { llmName, planQueries, scoreListings, type ListingForScoring } from "./llm";
import type { AgentEvent, Finding, Scan, ScanInput, TraceEvent } from "./types";

export const LIMITS = {
  MAX_SEARCH_QUERIES: 3,
  SEARCH_LIMIT: 10,
  MAX_SUSPECT_URLS: 6,
  MAX_ANSWER_CHECKS: 2,
  ANSWER_MIN_RISK: 60,
  HIGH_RISK: 60,
};

type Emit = (e: AgentEvent) => void;

export async function runBrandShieldAgent(input: ScanInput, emit: Emit = () => {}): Promise<string> {
  const t0 = Date.now();
  const officialDomain = H.domainOf(input.officialUrl);
  const scan: Scan = {
    id: H.newId("scan"),
    brand_name: input.brandName.trim(),
    official_url: input.officialUrl.trim(),
    official_domain: officialDomain,
    product_name: input.productName.trim(),
    official_price: input.officialPrice ?? null,
    currency: (input.currency || "USD").toUpperCase(),
    official_title: null,
    official_image_url: null,
    official_scrape_id: null,
    official_sha256: null,
    queries_json: null,
    status: "running",
    total_credits: 0,
    total_latency_ms: 0,
    high_risk_count: 0,
    candidates_count: 0,
    created_at: new Date().toISOString(),
    is_preset: 0,
    llm_provider: llmName(),
  };
  store.saveScan(scan);
  emit({ type: "scan", scan });

  const trace = (step: string, status: TraceEvent["status"], message: string, meta?: Partial<olo.CallMeta>) => {
    const ev = store.saveTrace({
      scan_id: scan.id,
      step_name: step,
      olostep_endpoint: meta?.endpoint ? `${meta.endpoint === "/user/credits/info" ? "GET" : "POST"} ${meta.endpoint}` : null,
      status,
      message,
      credits: meta?.credits ?? 0,
      latency_ms: meta?.latencyMs ?? 0,
      created_at: new Date().toISOString(),
    });
    if (meta?.credits) scan.total_credits += meta.credits;
    emit({ type: "trace", event: ev });
  };
  const errMeta = (e: unknown) => (e instanceof OlostepError ? e.meta : undefined);

  try {
    // ---------------------------------------------------------------- 1. Baseline
    trace("Baseline", "running", `Capturing official product page on ${officialDomain}`);
    try {
      const { result, meta } = await olo.scrape(scan.official_url, { timeoutMs: 25000 });
      const capturedAt = new Date().toISOString();
      const content = result.html || result.markdown || "";
      scan.official_scrape_id = result.id;
      scan.official_title = H.extractTitle(result.html, result.markdown, scan.product_name);
      scan.official_image_url = H.extractImage(result.html, result.markdown, scan.official_url);
      scan.official_sha256 = H.sha256Evidence(scan.official_url, capturedAt, content);
      store.saveEvidence(scan.id, scan.official_url, result.html, result.markdown, capturedAt);
      if (!scan.official_price) {
        const p = H.extractPrice(result.markdown || "", input.currency);
        if (p) {
          scan.official_price = p.price;
          scan.currency = p.currency;
        }
      }
      trace(
        "Baseline",
        "ok",
        `Official page captured${scan.official_price ? ` · price ${scan.currency} ${scan.official_price.toLocaleString()}` : ""}`,
        meta,
      );
    } catch (e) {
      trace("Baseline", "skip", `Official page not captured (${(e as Error).message}). Continuing with supplied price.`, errMeta(e));
    }
    store.saveScan(scan);
    emit({ type: "baseline", scan: { ...scan } });

    // ---------------------------------------------------------------- 2. Plan
    trace("Plan", "running", "Planning threat-hunting queries");
    const plan = await planQueries(scan.brand_name, scan.product_name, officialDomain);
    const queries = plan.queries.slice(0, LIMITS.MAX_SEARCH_QUERIES);
    scan.queries_json = JSON.stringify(queries);
    trace("Plan", "ok", `${plan.source === "rules" ? "Rule-based" : plan.source} planned ${queries.length} queries: ${queries.map((q) => `"${q}"`).join(" · ")}`);

    // ---------------------------------------------------------------- 3. Hunt
    const exclude = [officialDomain, ...H.SOCIAL_AND_NOISE_DOMAINS];
    const searches = await Promise.allSettled(
      queries.map(async (q) => {
        trace("Hunt", "running", `Searching the live web: "${q}"`);
        const r = await olo.search(q, { limit: LIMITS.SEARCH_LIMIT, excludeDomains: exclude });
        trace("Hunt", "ok", `${r.links.length} results for "${q}"`, r.meta);
        return r.links;
      }),
    );
    const allLinks: SearchLink[] = [];
    searches.forEach((s, i) => {
      if (s.status === "fulfilled") allLinks.push(...s.value);
      else trace("Hunt", "error", `Search failed for "${queries[i]}": ${(s.reason as Error).message}`, errMeta(s.reason));
    });
    const seen = new Set<string>();
    const unique = allLinks.filter((l) => {
      const k = H.normalizeUrl(l.url);
      const d = H.domainOf(l.url);
      if (seen.has(k) || !d || d.endsWith(officialDomain)) return false;
      seen.add(k);
      return true;
    });
    scan.candidates_count = unique.length;
    const ranked = unique
      .map((l) => ({ l, s: H.suspicionScore(l, scan.brand_name, officialDomain) }))
      .sort((a, b) => b.s - a.s);
    // at most 2 URLs per domain so one shop cannot fill the shortlist
    const perDomain = new Map<string, number>();
    const shortlist = ranked
      .filter(({ l, s }) => {
        const d = H.domainOf(l.url);
        const n = perDomain.get(d) ?? 0;
        if (s < -10 || n >= 2) return false;
        perDomain.set(d, n + 1);
        return true;
      })
      .slice(0, LIMITS.MAX_SUSPECT_URLS)
      .map((x) => x.l);
    trace(
      "Triage",
      "ok",
      `${unique.length} unique pages found · ${unique.length - shortlist.length} filtered out (news, reviews, duplicates) · ${shortlist.length} shortlisted for evidence capture`,
    );

    // ---------------------------------------------------------------- 4. Capture
    const captured = await Promise.allSettled(shortlist.map((l) => captureEvidence(l, trace, errMeta)));
    const caps = captured.flatMap((c) => (c.status === "fulfilled" && c.value ? [c.value] : []));
    trace("Capture", "info", `${caps.length}/${shortlist.length} pages captured with SHA-256 fingerprints, archived for 90 days`);

    // ---------------------------------------------------------------- 5. Score
    trace("Score", "running", `Assessing ${caps.length} captured pages for infringement signals`);
    const items: ListingForScoring[] = caps.map((c, idx) => {
      const md = c.result.markdown || "";
      const price = H.extractPrice(md, scan.currency);
      return {
        idx,
        url: c.link.url,
        domain: H.domainOf(c.link.url),
        title: H.extractTitle(c.result.html, md, c.link.title || c.link.url),
        excerpt: md.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\]\([^)]*\)/g, "]").replace(/\s+/g, " ").slice(0, 3000),
        heuristicPrice: price?.price ?? null,
        heuristicCurrency: price?.currency ?? null,
        quotes: H.extractEvidenceQuotes(md),
      };
    });
    const { scored, source } = await scoreListings(
      { brand: scan.brand_name, product: scan.product_name, officialDomain, officialPrice: scan.official_price, currency: scan.currency },
      items,
    );
    trace("Score", "ok", `Risk scored by ${source === "rules" ? "rule engine" : source}`);

    const findings: Finding[] = scored.map((s) => {
      const it = items[s.idx];
      const cap = caps[s.idx];
      const sameCur = !s.currency || s.currency === scan.currency;
      const delta =
        s.listed_price && scan.official_price && sameCur ? Math.round(((scan.official_price - s.listed_price) / scan.official_price) * 1000) / 10 : null;
      const f: Finding = {
        id: H.newId("fnd"),
        scan_id: scan.id,
        suspect_url: it.url,
        suspect_domain: it.domain,
        title: it.title,
        image_url: H.extractImage(cap.result.html, cap.result.markdown, it.url),
        listed_price: s.listed_price,
        listed_currency: s.currency,
        price_delta_pct: delta,
        violation_type: s.violation_type,
        risk_score: s.risk_score,
        confidence: s.confidence,
        reasoning: s.reasoning,
        red_flags_json: JSON.stringify(s.red_flags),
        evidence_quotes_json: JSON.stringify(it.quotes),
        olostep_scrape_id: cap.result.id,
        html_hosted_url: cap.result.htmlHostedUrl,
        markdown_hosted_url: cap.result.markdownHostedUrl,
        evidence_sha256: cap.sha256,
        captured_at_utc: cap.capturedAt,
        auth_check_status: "not_checked",
        auth_check_json: null,
        auth_check_sources_json: null,
        takedown_status: "pending",
        takedown_draft: null,
        approved_at_utc: null,
      };
      store.saveFinding(f);
      store.saveEvidence(f.id, it.url, cap.result.html, cap.result.markdown, cap.capturedAt);
      emit({ type: "finding", finding: f });
      return f;
    });

    // ---------------------------------------------------------------- 6. Verify (zero-hallucination authorized-seller check)
    const toVerify = findings
      .filter((f) => f.risk_score >= LIMITS.ANSWER_MIN_RISK && !H.isMarketplace(f.suspect_domain))
      .sort((a, b) => b.risk_score - a.risk_score)
      .slice(0, LIMITS.MAX_ANSWER_CHECKS);
    if (toVerify.length) {
      await Promise.allSettled(toVerify.map((f) => verifySeller(f, scan, trace, errMeta, emit)));
    } else {
      trace("Verify", "info", "No high-risk independent storefronts needed an authorized-seller check");
    }

    scan.high_risk_count = findings.filter((f) => f.risk_score >= LIMITS.HIGH_RISK).length;
    scan.status = "complete";
    scan.total_latency_ms = Date.now() - t0;
    store.saveScan(scan);
    trace(
      "Done",
      "ok",
      `Scan complete in ${(scan.total_latency_ms / 1000).toFixed(1)}s · ${scan.high_risk_count} high-risk listings · ${scan.total_credits} Olostep credits`,
    );
    emit({ type: "baseline", scan: { ...scan } });
    emit({ type: "done", scanId: scan.id });
    return scan.id;
  } catch (e) {
    scan.status = "failed";
    scan.total_latency_ms = Date.now() - t0;
    store.saveScan(scan);
    trace("Error", "error", (e as Error).message);
    emit({ type: "error", message: (e as Error).message });
    return scan.id;
  }
}

async function captureEvidence(
  link: SearchLink,
  trace: (s: string, st: TraceEvent["status"], m: string, meta?: Partial<olo.CallMeta>) => void,
  errMeta: (e: unknown) => olo.CallMeta | undefined,
) {
  const d = H.domainOf(link.url);
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const { result, meta } = await olo.scrape(link.url, attempt === 1 ? { timeoutMs: 20000 } : { timeoutMs: 20000, waitMs: 2000 });
      const content = result.html || result.markdown || "";
      if (!content || content.length < 200) throw new Error("Empty page");
      if (H.isDeadPage(result.statusCode, H.extractTitle(result.html, result.markdown, ""), result.markdown)) {
        trace("Capture", "skip", `${d}: listing is offline or blocked (${result.statusCode ?? "error page"}) · skipped`, meta);
        return null;
      }
      const capturedAt = new Date().toISOString();
      const sha256 = H.sha256Evidence(link.url, capturedAt, content);
      trace("Capture", "ok", `${d} captured · sha256 ${sha256.slice(0, 12)}…`, meta);
      return { link, result, capturedAt, sha256 };
    } catch (e) {
      const status = e instanceof OlostepError ? e.status : 0;
      const timedOut = e instanceof OlostepError && e.code === "timeout";
      // retry transient failures once; a slow site that already timed out is skipped to keep scans fast
      const retryable = attempt === 1 && !timedOut && (status === 0 || status >= 500);
      trace("Capture", retryable ? "retry" : "skip", `${d}: ${(e as Error).message}${retryable ? " · retrying with 2s render wait" : " · skipped"}`, errMeta(e));
      if (!retryable) return null;
    }
  }
  return null;
}

export async function verifySeller(
  f: Finding,
  scan: Scan,
  trace: (s: string, st: TraceEvent["status"], m: string, meta?: Partial<olo.CallMeta>) => void,
  errMeta: (e: unknown) => olo.CallMeta | undefined,
  emit: Emit,
) {
  trace("Verify", "running", `Checking public sources: is ${f.suspect_domain} an authorized ${scan.brand_name} seller?`);
  try {
    const r = await olo.answer(
      `Is ${f.suspect_domain} an official authorized retailer, distributor, or stockist of ${scan.brand_name} (official site ${scan.official_domain})? Only answer from evidence such as the brand's official store locator or dealer list.`,
      { is_authorized_seller: "", official_relationship: "", seller_entity_name: "", evidence_summary: "" },
    );
    const v = String(r.json.is_authorized_seller ?? "NOT_FOUND").toLowerCase();
    const authorized = v === "true" || v === "yes";
    f.auth_check_status = authorized ? "authorized" : "unverified";
    f.auth_check_json = JSON.stringify(r.json);
    f.auth_check_sources_json = JSON.stringify(r.sources);
    if (authorized) {
      f.risk_score = Math.min(f.risk_score, 25);
      f.violation_type = "Legitimate / Low Risk";
    }
    store.saveFinding(f);
    emit({ type: "finding", finding: { ...f } });
    trace(
      "Verify",
      "ok",
      authorized
        ? `${f.suspect_domain}: listed as authorized per public sources. Risk lowered.`
        : `${f.suspect_domain}: no public evidence of authorization (${r.sources.length} sources checked)`,
      r.meta,
    );
  } catch (e) {
    f.auth_check_status = "error";
    store.saveFinding(f);
    trace("Verify", "error", `${f.suspect_domain}: check failed (${(e as Error).message})`, errMeta(e));
  }
}
