import { getFinding, getScan, update } from "@/lib/db";
import { draftTakedown } from "@/lib/llm";

/**
 * Human-in-the-loop enforcement. Nothing is ever sent automatically.
 *  { findingId, action: "draft" }                 -> generate a notice from the evidence record
 *  { findingId, action: "save", text }            -> save the user's edits
 *  { findingId, action: "approve", text }         -> lock the notice + evidence with an approval timestamp
 */
export async function POST(req: Request) {
  const { findingId, action, text } = (await req.json()) as { findingId: string; action: "draft" | "save" | "approve"; text?: string };
  const f = getFinding(findingId);
  if (!f) return Response.json({ error: "Finding not found" }, { status: 404 });
  const scan = getScan(f.scan_id)!;

  if (action === "draft") {
    if (f.takedown_draft && f.takedown_status !== "pending") return Response.json({ finding: f, source: "saved" });
    const { text: draft, source } = await draftTakedown({
      brand: scan.brand_name,
      product: scan.product_name,
      officialUrl: scan.official_url,
      officialPrice: scan.official_price,
      currency: scan.currency,
      suspectUrl: f.suspect_url,
      suspectDomain: f.suspect_domain,
      title: f.title,
      violationType: f.violation_type,
      listedPrice: f.listed_price,
      redFlags: JSON.parse(f.red_flags_json || "[]"),
      quotes: JSON.parse(f.evidence_quotes_json || "[]"),
      capturedAtUtc: f.captured_at_utc ?? "",
      scrapeId: f.olostep_scrape_id ?? "",
      sha256: f.evidence_sha256 ?? "",
      archiveUrl: f.markdown_hosted_url || f.html_hosted_url,
      authStatus:
        f.auth_check_status === "unverified"
          ? "No public evidence of authorization found (Olostep Answers)"
          : f.auth_check_status === "authorized"
            ? "Public sources indicate an authorized seller"
            : "Not checked",
    });
    update("findings", f.id, { takedown_draft: draft, takedown_status: "drafted" });
    return Response.json({ finding: getFinding(f.id), source });
  }

  if (action === "save") {
    if (f.takedown_status === "approved") return Response.json({ error: "Notice is approved and locked" }, { status: 409 });
    update("findings", f.id, { takedown_draft: text ?? f.takedown_draft, takedown_status: "drafted" });
    return Response.json({ finding: getFinding(f.id) });
  }

  if (action === "approve") {
    if (f.takedown_status === "approved") return Response.json({ finding: f });
    update("findings", f.id, {
      takedown_draft: text ?? f.takedown_draft,
      takedown_status: "approved",
      approved_at_utc: new Date().toISOString(),
    });
    return Response.json({ finding: getFinding(f.id) });
  }

  return Response.json({ error: "Unknown action" }, { status: 400 });
}
