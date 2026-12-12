/**
 * LLM layer (Gemini) behind three small functions, each with a deterministic fallback so a
 * scan never fails because of a rate limit or a missing key.
 */
import { GoogleGenAI } from "@google/genai";
import type { ViolationType } from "./types";
import { COUNTERFEIT_TERMS, RESELLER_TERMS, isLookalike, isMarketplace, termHit } from "./heuristics";

const MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";

let client: GoogleGenAI | null = null;
function gemini(): GoogleGenAI | null {
  if (!process.env.GEMINI_API_KEY) return null;
  if (!client) client = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  return client;
}

export const llmName = () => (gemini() ? MODEL : "rules");

async function generateJson<T>(prompt: string, timeoutMs = 25000): Promise<T | null> {
  const ai = gemini();
  if (!ai) return null;
  try {
    const res = await Promise.race([
      ai.models.generateContent({
        model: MODEL,
        contents: prompt,
        config: { responseMimeType: "application/json", temperature: 0.2 },
      }),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error("LLM timeout")), timeoutMs)),
    ]);
    const text = res.text ?? "";
    return JSON.parse(text.replace(/^```json\s*|```$/g, "")) as T;
  } catch (e) {
    console.warn("[llm] fallback:", (e as Error).message.slice(0, 200));
    return null;
  }
}

async function generateText(prompt: string, timeoutMs = 30000): Promise<string | null> {
  const ai = gemini();
  if (!ai) return null;
  try {
    const res = await Promise.race([
      ai.models.generateContent({ model: MODEL, contents: prompt, config: { temperature: 0.3 } }),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error("LLM timeout")), timeoutMs)),
    ]);
    return res.text ?? null;
  } catch (e) {
    console.warn("[llm] fallback:", (e as Error).message.slice(0, 200));
    return null;
  }
}

// ---------------------------------------------------------------- query planning
export async function planQueries(brand: string, product: string, officialDomain: string): Promise<{ queries: string[]; source: string }> {
  const fallback = [
    `${brand} ${product} master copy OR first copy OR replica price`,
    `${brand} ${product} dupe cheap sale buy online`,
    `${brand} ${product} wholesale unauthorized discount store`,
  ];
  const out = await generateJson<{ queries: string[] }>(
    `You are a brand-protection analyst. Write exactly 3 web search queries to find listings that may be counterfeit, replica, or unauthorized sellers of this product, or that undercut its price.
Brand: ${brand}
Product: ${product}
Official site: ${officialDomain}
Query 1: replica / first-copy / master-copy / dupe listings (use the words sellers actually use).
Query 2: deep-discount or unauthorized marketplace sellers (e.g. Daraz, Amazon third-party, Shopify stores).
Query 3: lookalike shops or gray-market resellers.
Each query under 12 words, plain keywords, no site: operators. Return JSON: {"queries": ["...","...","..."]}`,
  );
  const q = out?.queries?.filter((x) => typeof x === "string" && x.trim()).slice(0, 3);
  return q && q.length === 3 ? { queries: q, source: MODEL } : { queries: fallback, source: "rules" };
}

// ---------------------------------------------------------------- risk scoring
export interface ListingForScoring {
  idx: number;
  url: string;
  domain: string;
  title: string;
  excerpt: string;
  heuristicPrice: number | null;
  heuristicCurrency: string | null;
  quotes: string[];
}
export interface ScoredListing {
  idx: number;
  violation_type: ViolationType;
  risk_score: number;
  confidence: number;
  listed_price: number | null;
  currency: string | null;
  red_flags: string[];
  reasoning: string;
}

const VIOLATIONS: ViolationType[] = ["Counterfeit / Replica", "Price Undercutting", "Lookalike Domain", "Unauthorized Reseller", "Legitimate / Low Risk"];

export async function scoreListings(
  ctx: { brand: string; product: string; officialDomain: string; officialPrice: number | null; currency: string },
  items: ListingForScoring[],
): Promise<{ scored: ScoredListing[]; source: string }> {
  if (!items.length) return { scored: [], source: "rules" };
  const prompt = `You are a careful brand-protection analyst. Assess each captured web page for possible infringement against the official product. Be conservative: news articles, reviews, and the brand's own authorized retailers are "Legitimate / Low Risk". Only use evidence present in the excerpt.

Official brand: ${ctx.brand}
Official product: ${ctx.product}
Official domain: ${ctx.officialDomain}
Official price: ${ctx.officialPrice ?? "unknown"} ${ctx.currency}

For each listing return:
- idx (same as input)
- violation_type: one of ${JSON.stringify(VIOLATIONS)}
- risk_score: 0-100 (80+ = explicit replica/copy wording or clear counterfeit; 50-79 = strong undercutting or unauthorized seller; <30 = editorial/legit)
- confidence: 0-1
- listed_price: number or null (price for ONE unit of this product on the page, numbers only; for packs/pallets/bulk lots divide to a per-unit price)
- currency: ISO code or null
- red_flags: 1-4 short concrete flags (e.g. "Title says 'Master Copy'", "Priced 68% below MSRP", "Domain is not ${ctx.officialDomain}")
- reasoning: one or two sentences in plain business language

Listings:
${items
  .map(
    (i) => `---
idx: ${i.idx}
url: ${i.url}
title: ${i.title}
detected_price: ${i.heuristicPrice ?? "none"} ${i.heuristicCurrency ?? ""}
red_flag_quotes: ${JSON.stringify(i.quotes)}
excerpt: ${i.excerpt.slice(0, 2500)}`,
  )
  .join("\n")}

Return JSON: {"results": [ ... ]}`;
  const out = await generateJson<{ results: ScoredListing[] } | ScoredListing[]>(prompt, 40000);
  const results = Array.isArray(out) ? out : (out?.results ?? []);
  if (process.env.BRANDSHIELD_DEBUG) console.log("[llm] scoring raw:", JSON.stringify(out).slice(0, 1500));
  const byIdx = new Map(results.map((r) => [Number(r.idx), r]));
  const scored = items.map((i) => {
    const r = byIdx.get(i.idx);
    if (!r) return ruleScore(ctx, i);
    return {
      idx: i.idx,
      violation_type: VIOLATIONS.includes(r.violation_type) ? r.violation_type : "Unauthorized Reseller",
      risk_score: clamp(Math.round(Number(r.risk_score) || 0), 0, 100),
      confidence: clamp(Number(r.confidence) || 0.5, 0, 1),
      listed_price: typeof r.listed_price === "number" && r.listed_price > 0 ? r.listed_price : i.heuristicPrice,
      currency: r.currency || i.heuristicCurrency,
      red_flags: Array.isArray(r.red_flags) ? r.red_flags.slice(0, 4).map(String) : [],
      reasoning: String(r.reasoning || ""),
    } satisfies ScoredListing;
  });
  return { scored, source: out ? MODEL : "rules" };
}

function clamp(n: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, n));
}

export function ruleScore(
  ctx: { brand: string; officialDomain: string; officialPrice: number | null; currency: string },
  i: ListingForScoring,
): ScoredListing {
  const text = `${i.title} ${i.excerpt}`.toLowerCase();
  const flags: string[] = [];
  let score = 10;
  let type: ViolationType = "Legitimate / Low Risk";
  const hits = COUNTERFEIT_TERMS.filter((t) => termHit(text, t));
  const resale = RESELLER_TERMS.filter((t) => termHit(text, t));
  if (hits.length) {
    score += 50 + Math.min(20, hits.length * 7);
    type = "Counterfeit / Replica";
    flags.push(`Page uses "${hits[0]}" wording`);
  } else if (resale.length) {
    score += 30;
    type = "Unauthorized Reseller";
    flags.push(`Sold as "${resale[0]}" outside official channels`);
  }
  if (i.heuristicPrice && ctx.officialPrice && i.heuristicCurrency === ctx.currency) {
    const delta = ((ctx.officialPrice - i.heuristicPrice) / ctx.officialPrice) * 100;
    if (delta >= 30) {
      score += 20;
      flags.push(`Priced ${Math.round(delta)}% below official price`);
      if (type === "Legitimate / Low Risk") type = "Price Undercutting";
    }
  }
  if (isLookalike(i.domain, ctx.brand, ctx.officialDomain)) {
    score += 45;
    flags.push(`Domain uses the brand name but is not ${ctx.officialDomain}`);
    if (/\bofficial\b/.test(text)) {
      score += 15;
      flags.push(`Presents itself as "official"`);
    }
    if (type !== "Counterfeit / Replica") type = "Lookalike Domain";
  }
  if (type === "Legitimate / Low Risk" && isMarketplace(i.domain)) {
    score += 15;
    type = "Unauthorized Reseller";
    flags.push("Third-party marketplace listing");
  }
  return {
    idx: i.idx,
    violation_type: type,
    risk_score: clamp(score, 0, 100),
    confidence: hits.length ? 0.75 : 0.45,
    listed_price: i.heuristicPrice,
    currency: i.heuristicCurrency,
    red_flags: flags,
    reasoning: flags.length ? `Rule-based assessment: ${flags.join("; ")}.` : "No infringement signals found in the captured page.",
  };
}

// ---------------------------------------------------------------- takedown drafting
export interface TakedownContext {
  brand: string;
  product: string;
  officialUrl: string;
  officialPrice: number | null;
  currency: string;
  suspectUrl: string;
  suspectDomain: string;
  title: string;
  violationType: string;
  listedPrice: number | null;
  redFlags: string[];
  quotes: string[];
  capturedAtUtc: string;
  scrapeId: string;
  sha256: string;
  archiveUrl: string | null;
  authStatus: string;
}

export async function draftTakedown(c: TakedownContext): Promise<{ text: string; source: string }> {
  const evidenceBlock = `EVIDENCE RECORD (chain of custody)
- Listing URL: ${c.suspectUrl}
- Captured (UTC): ${c.capturedAtUtc}
- Capture ID (Olostep scrape): ${c.scrapeId}
- Archived copy (retained 90 days): ${c.archiveUrl ?? "n/a"}
- SHA-256 (url + timestamp + captured content): ${c.sha256}
- Authorized-seller check: ${c.authStatus}`;

  const text = await generateText(
    `Draft a formal, professional notice of suspected intellectual-property infringement that a brand owner can send to a marketplace or hosting provider's IP/abuse team. Use measured language ("appears to", "we believe in good faith") and do not make claims beyond the evidence. Output Markdown only, no preamble.

Brand owner: ${c.brand}
Genuine product: ${c.product} (official page: ${c.officialUrl}${c.officialPrice ? `, official price ${c.officialPrice} ${c.currency}` : ""})
Reported listing: "${c.title}" at ${c.suspectUrl} (${c.suspectDomain})
Suspected issue: ${c.violationType}
Listed price: ${c.listedPrice ?? "not detected"}
Observed red flags: ${c.redFlags.join("; ") || "none"}
Verbatim text captured from the listing: ${c.quotes.map((q) => `"${q}"`).join(" ") || "none"}

Structure: Subject line; To: IP / Abuse team of ${c.suspectDomain}; identification of the rights holder; identification of the reported material; description of the suspected infringement; requested action (removal or disabling of the listing); good-faith statement; accuracy statement; signature placeholders [Name], [Title], [Email], [Date]. Leave placeholders in square brackets.
End with this exact block verbatim:

${evidenceBlock}`,
  );
  if (text && text.includes("SHA-256")) return { text: text.trim(), source: MODEL };
  const fallback = `**Subject:** Notice of Suspected Intellectual Property Infringement: ${c.title}

**To:** IP / Abuse Team, ${c.suspectDomain}

We represent **${c.brand}**, the owner of the trademarks and product designs for **${c.product}** (official page: ${c.officialUrl}).

**Reported material:** "${c.title}", available at ${c.suspectUrl}

**Description:** The listing appears to involve **${c.violationType.toLowerCase()}**. Observed indicators: ${c.redFlags.join("; ") || "see evidence record"}.${c.quotes.length ? `\n\nText captured from the listing:\n${c.quotes.map((q) => `> "${q}"`).join("\n")}` : ""}

**Requested action:** We request that you remove or disable access to the listing identified above.

We have a good-faith belief that the use of the material described above is not authorized by the rights owner, its agent, or the law. The information in this notice is accurate to the best of our knowledge, and we are authorized to act on behalf of the rights owner.

[Name], [Title], ${c.brand}
[Email] · [Date]

---
${evidenceBlock}`;
  return { text: fallback, source: "template" };
}
