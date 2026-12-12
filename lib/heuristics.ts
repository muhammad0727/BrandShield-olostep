import { createHash } from "node:crypto";
import type { SearchLink } from "./olostep";

export const SOCIAL_AND_NOISE_DOMAINS = [
  "youtube.com", "facebook.com", "instagram.com", "tiktok.com", "wikipedia.org", "reddit.com",
  "pinterest.com", "x.com", "twitter.com", "linkedin.com", "quora.com",
];

/** Editorial / news / deal-blog hosts: they talk about products but do not sell them. */
const EDITORIAL_HINTS = [
  "news", "blog", "huffpost", "mashable", "9to5", "forbes", "nytimes", "cnn", "bbc", "buzzfeed", "today.com",
  "goodhousekeeping", "people.com", "theverge", "wired", "cnet", "businessinsider", "insider.com", "usatoday",
  "dawn.com", "tribune", "geo.tv", "medium.com", "substack", "wikihow", "glamour", "vogue", "allure",
  "hashnode", "blogspot", "wordpress.com", "slickdeals", "dealnews", "rtings", "tomsguide", "techradar", "bgr.com", "nypost", "msn.com", "yahoo.com",
];

/** Known multi-seller marketplaces: risky listings, but the domain itself is not the infringer. */
export const MARKETPLACES = [
  "amazon.", "ebay.", "daraz.", "aliexpress.", "alibaba.", "temu.", "shein.", "walmart.", "etsy.", "dhgate.",
  "olx.", "mercadolibre.", "shopee.", "lazada.", "jumia.", "noon.", "flipkart.", "wish.com", "made-in-china.",
];

/** Wording that signals a counterfeit / replica. "copy" is matched as a whole word, excluding UI text. */
export const COUNTERFEIT_TERMS = [
  "master copy", "first copy", "1st copy", "replica", "dupe", "clone", "copy", "aaa quality", "aaa+", "7a quality",
  "mirror quality", "1:1", "inspired by", "high quality copy", "same as original", "imported copy",
  "lookalike", "knockoff", "knock-off", "fake",
];
/** Wording that signals gray-market / unauthorized resale (not counterfeit by itself). */
export const RESELLER_TERMS = ["wholesale", "factory direct", "oem", "unbranded", "bulk lot", "pallet", "liquidation", "overstock"];
export const RED_FLAG_TERMS = [...COUNTERFEIT_TERMS, ...RESELLER_TERMS];

const UI_COPY = /copy link|copy to clipboard|copyright|copied|copy url|copy code/i;
export function termHit(textLower: string, term: string): boolean {
  if (term === "copy") return /\bcopy\b/.test(textLower.replace(new RegExp(UI_COPY.source, "gi"), ""));
  return textLower.includes(term);
}

export function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

export function normalizeUrl(url: string): string {
  try {
    const u = new URL(url);
    u.hash = "";
    for (const p of [...u.searchParams.keys()]) if (/^(utm_|gclid|fbclid|ref|srsltid)/i.test(p)) u.searchParams.delete(p);
    return `${u.hostname.replace(/^www\./, "")}${u.pathname.replace(/\/$/, "")}${u.search}`.toLowerCase();
  } catch {
    return url.toLowerCase();
  }
}

export const isMarketplace = (d: string) => MARKETPLACES.some((m) => d.includes(m));
export const isEditorial = (d: string) => EDITORIAL_HINTS.some((m) => d.includes(m));

/** Lookalike domain: contains the brand token but is not the official domain. */
export function isLookalike(domain: string, brand: string, officialDomain: string): boolean {
  const token = brand.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!token || token.length < 4) return false;
  const bare = domain.replace(/[^a-z0-9]/g, "");
  return bare.includes(token) && !domain.endsWith(officialDomain);
}

/** Pre-rank search hits before spending scrape credits. Higher = more suspicious & more likely a storefront. */
export function suspicionScore(link: SearchLink, brand: string, officialDomain: string): number {
  const d = domainOf(link.url);
  const text = `${link.title} ${link.description} ${link.url}`.toLowerCase();
  let s = 0;
  for (const t of COUNTERFEIT_TERMS) if (termHit(text, t)) s += t === "copy" ? 8 : 20;
  for (const t of RESELLER_TERMS) if (termHit(text, t)) s += 8;
  if (/(price|rs\.?|pkr|\$|£|€|sale|buy|order|cash on delivery|cod|add to cart|shop|store|product)/i.test(text)) s += 10;
  if (/\/(product|products|item|p|dp|listing|shop)\//i.test(link.url)) s += 12;
  if (isMarketplace(d)) s += 8;
  if (isLookalike(d, brand, officialDomain)) s += 25;
  if (isEditorial(d)) s -= 40;
  return s;
}

const CURRENCY_PATTERNS: { cur: string; re: RegExp }[] = [
  { cur: "PKR", re: /(?:rs\.?|pkr|₨)\s*([0-9][0-9,]{2,}(?:\.[0-9]{1,2})?)/gi },
  { cur: "USD", re: /(?:us\$|\$|usd)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/gi },
  { cur: "GBP", re: /(?:£|gbp)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/gi },
  { cur: "EUR", re: /(?:€|eur)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/gi },
  { cur: "INR", re: /(?:₹|inr)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/gi },
  { cur: "AED", re: /(?:aed)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/gi },
];

/**
 * Best-effort product price: the most frequent price in the page (product prices repeat in title,
 * buy box and structured data; coupons and "$10 off" appear once). Ties go to the earliest.
 */
export function extractPrice(text: string, preferCurrency?: string | null): { price: number; currency: string } | null {
  const slice = text.slice(0, 30000);
  const order = preferCurrency ? [...CURRENCY_PATTERNS].sort((a) => (a.cur === preferCurrency ? -1 : 1)) : CURRENCY_PATTERNS;
  for (const { cur, re } of order) {
    re.lastIndex = 0;
    const counts = new Map<number, { n: number; first: number }>();
    let m;
    while ((m = re.exec(slice))) {
      const after = slice.slice(m.index + m[0].length, m.index + m[0].length + 14).toLowerCase();
      const before = slice.slice(Math.max(0, m.index - 14), m.index).toLowerCase();
      if (/^\s*(off|discount|coupon|shipping|delivery|\+)/.test(after) || /(save|off|coupon|over|under|shipping)\s*$/.test(before)) continue;
      const n = parseFloat(m[1].replace(/,/g, ""));
      if (!(n > 0.5 && n < 10_000_000)) continue;
      const c = counts.get(n);
      if (c) c.n++;
      else counts.set(n, { n: 1, first: m.index });
    }
    if (counts.size) {
      const best = [...counts.entries()].sort((a, b) => b[1].n - a[1].n || a[1].first - b[1].first)[0];
      return { price: best[0], currency: cur };
    }
  }
  return null;
}

/** Page looks like an error / not-found page. */
export function isDeadPage(statusCode: number | null, title: string, markdown: string | null): boolean {
  if (statusCode && statusCode >= 400) return true;
  if (/\b(404|page not found|not found|access denied|forbidden)\b/i.test(title)) return true;
  return !!markdown && markdown.length < 600 && /(404|not found|captcha|robot check)/i.test(markdown);
}

/** Product image: og:image first, then first markdown image that is not a logo/icon. */
export function extractImage(html: string | null, markdown: string | null, pageUrl: string): string | null {
  const og = html?.match(/<meta[^>]+property=["']og:image(?::secure_url)?["'][^>]+content=["']([^"']+)["']/i)
    ?? html?.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
  const candidates: string[] = [];
  if (og?.[1]) candidates.push(og[1]);
  if (markdown) {
    const re = /!\[[^\]]*\]\(([^)\s]+)/g;
    let m;
    while ((m = re.exec(markdown)) && candidates.length < 12) {
      if (!/(logo|icon|sprite|badge|payment|flag|avatar|placeholder|\.svg)/i.test(m[1])) candidates.push(m[1]);
    }
  }
  for (const c of candidates) {
    try {
      const abs = new URL(c.replace(/&amp;/g, "&"), pageUrl).toString();
      const looksLikeImage = /\.(jpe?g|png|webp|avif|gif)(\?|$)/i.test(abs) || /\/(images?|img|media|cdn|uploads|products?)\//i.test(abs);
      const isTracker = /(uedata|pixel|beacon|\/batch\/|1x1|spacer|transparent|fls-na)/i.test(abs);
      if (abs.startsWith("http") && looksLikeImage && !isTracker) return abs;
    } catch {
      /* skip */
    }
  }
  return null;
}

export function extractTitle(html: string | null, markdown: string | null, fallback: string): string {
  const og = html?.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1];
  const t = html?.match(/<title[^>]*>([^<]{3,200})<\/title>/i)?.[1];
  const h1 = markdown?.match(/^#\s+(.{3,160})$/m)?.[1];
  return decodeEntities((og || h1 || t || fallback).trim()).slice(0, 180);
}

function decodeEntities(s: string) {
  return s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&#039;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
}

/** Verbatim sentences from the captured page that contain red-flag terms (the human-readable proof). */
export function extractEvidenceQuotes(markdown: string | null, max = 4): string[] {
  if (!markdown) return [];
  const clean = markdown.replace(/!\[[^\]]*\]\([^)]*\)/g, " ").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
  const lines = clean.split(/\n+|(?<=[.!?])\s+/).map((l) => l.replace(/[#*_>|`]/g, "").trim()).filter((l) => l.length > 6 && l.length < 260);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const l of lines) {
    const low = l.toLowerCase();
    if (/skip to content|cookie|newsletter|sign in|log in/i.test(l)) continue;
    if (RED_FLAG_TERMS.some((t) => termHit(low, t))) {
      const k = low.slice(0, 60);
      if (!seen.has(k)) {
        seen.add(k);
        out.push(l);
      }
    }
    if (out.length >= max) break;
  }
  return out;
}

export function sha256Evidence(canonicalUrl: string, capturedAtUtc: string, content: string): string {
  return createHash("sha256").update(`${canonicalUrl}\n${capturedAtUtc}\n${content}`).digest("hex");
}

export function newId(prefix: string) {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}
