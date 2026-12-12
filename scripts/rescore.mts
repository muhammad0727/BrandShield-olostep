// Re-run extraction + scoring on a saved scan's stored evidence. Spends 0 Olostep credits.
// Usage: npx tsx --env-file=.env.local scripts/rescore.mts <scanId|latest> [--drop-dead]
import { db, getEvidence, getFindings, getScan, listScans, saveFinding, saveTrace, update } from "../lib/db";
import * as H from "../lib/heuristics";
import { scoreListings, type ListingForScoring } from "../lib/llm";

const arg = process.argv[2] || "latest";
const scan = arg === "latest" ? listScans(1)[0] : getScan(arg);
if (!scan) throw new Error("scan not found");
const findings = getFindings(scan.id);
const items: (ListingForScoring & { fid: string })[] = [];
for (const f of findings) {
  const ev = getEvidence(f.id);
  const md = ev?.markdown || "";
  const title = H.extractTitle(ev?.html ?? null, md, f.title);
  if (H.isDeadPage(null, title, md)) {
    console.log("dead page, removing:", f.suspect_url);
    db().prepare("DELETE FROM findings WHERE id = ?").run(f.id);
    continue;
  }
  const price = H.extractPrice(md, scan.currency);
  f.image_url = H.extractImage(ev?.html ?? null, md, f.suspect_url);
  f.title = title;
  f.evidence_quotes_json = JSON.stringify(H.extractEvidenceQuotes(md));
  items.push({
    fid: f.id, idx: items.length, url: f.suspect_url, domain: f.suspect_domain, title,
    excerpt: md.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\]\([^)]*\)/g, "]").replace(/\s+/g, " ").slice(0, 3000),
    heuristicPrice: price?.price ?? null, heuristicCurrency: price?.currency ?? null,
    quotes: JSON.parse(f.evidence_quotes_json),
  });
}
const { scored, source } = await scoreListings(
  { brand: scan.brand_name, product: scan.product_name, officialDomain: scan.official_domain, officialPrice: scan.official_price, currency: scan.currency },
  items,
);
console.log("scored by", source);
for (const s of scored) {
  const it = items[s.idx];
  const f = findings.find((x) => x.id === it.fid)!;
  const sameCur = !s.currency || s.currency === scan.currency;
  Object.assign(f, {
    violation_type: f.auth_check_status === "authorized" ? "Legitimate / Low Risk" : s.violation_type,
    risk_score: f.auth_check_status === "authorized" ? Math.min(25, s.risk_score) : s.risk_score,
    confidence: s.confidence,
    listed_price: s.listed_price,
    listed_currency: s.currency,
    price_delta_pct: s.listed_price && scan.official_price && sameCur ? Math.round(((scan.official_price - s.listed_price) / scan.official_price) * 1000) / 10 : null,
    red_flags_json: JSON.stringify(s.red_flags),
    reasoning: s.reasoning,
  });
  saveFinding(f);
  console.log(`${f.risk_score} ${f.violation_type} | ${f.suspect_domain} | ${f.listed_currency ?? ""} ${f.listed_price ?? "-"} (${f.price_delta_pct ?? "-"}%) | ${f.red_flags_json}`);
  console.log("    quotes:", f.evidence_quotes_json.slice(0, 160), "| img:", f.image_url?.slice(0, 90));
}
const after = getFindings(scan.id);
const high = after.filter((f) => f.risk_score >= 60).length;
update("scans", scan.id, { high_risk_count: high, llm_provider: source === "rules" ? "rules" : source });
saveTrace({
  scan_id: scan.id, step_name: "Re-assess", olostep_endpoint: null, status: "ok",
  message: `Stored evidence re-assessed by ${source === "rules" ? "rule engine" : source} (0 Olostep credits) · ${after.length} listings · ${high} high-risk`,
  credits: 0, latency_ms: 0, created_at: new Date().toISOString(),
});
