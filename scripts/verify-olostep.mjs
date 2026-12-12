// Smoke test: one call per core Olostep endpoint, raw JSON saved for reference.
// Run: node --env-file=.env.local scripts/verify-olostep.mjs <outDir>
// Cost: ~1 search (15) + 1 scrape (1) + 1 answer (20) = ~36 credits.
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const API_KEY = process.env.OLOSTEP_API_KEY;
const BASE = "https://api.olostep.com/v1";
const OUT = process.argv[2] || "./tmp-olostep";
mkdirSync(OUT, { recursive: true });

async function call(path, body) {
  const t0 = Date.now();
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  console.log(`${path} -> ${res.status} in ${Date.now() - t0}ms`);
  writeFileSync(join(OUT, `${path.slice(1)}.json`), text);
  if (!res.ok) throw new Error(`${path} failed (${res.status}): ${text.slice(0, 500)}`);
  return JSON.parse(text);
}

const search = await call("/searches", {
  query: "Stanley Quencher 40oz replica cheap",
  limit: 5,
  exclude_domains: ["stanley1913.com", "youtube.com", "reddit.com"],
});
console.log("search credits:", search.credits_consumed);
for (const l of search.result?.links ?? []) console.log(" -", l.url, "|", l.title);

const target = search.result?.links?.[0]?.url;
const scrape = await call("/scrapes", {
  url_to_scrape: target,
  formats: ["markdown", "html", "screenshot"],
  screenshot: { full_page: false },
  storage: { expires_in: "90d" },
});
const r = scrape.result ?? {};
console.log("scrape credits:", scrape.credits_consumed, "id:", scrape.id);
console.log("screenshot:", r.screenshot_hosted_url);
console.log("html_hosted:", r.html_hosted_url);
console.log("markdown len:", r.markdown_content?.length, "html len:", r.html_content?.length);
console.log("page_metadata:", JSON.stringify(r.page_metadata));

const answer = await call("/answers", {
  task: `Is ${new URL(target).hostname} an official authorized retailer of Stanley (stanley1913.com) drinkware?`,
  json_format: { is_authorized_seller: "", official_relationship: "", seller_entity_name: "", evidence_summary: "" },
});
console.log("answer credits:", answer.credits_consumed);
console.log("answer json_content:", answer.result?.json_content);
console.log("answer sources:", answer.result?.sources?.slice(0, 3));
