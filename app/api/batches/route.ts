import { getFindings, getScan, listBatches, saveBatch, update } from "@/lib/db";
import { newId } from "@/lib/heuristics";
import * as olo from "@/lib/olostep";

/**
 * { scanId } -> dispatch an async Olostep /v1/batches re-capture of every flagged URL
 * (scheduled evidence refresh, ~1 credit per URL). Never used inside the live scan.
 */
export async function POST(req: Request) {
  const { scanId } = (await req.json()) as { scanId: string };
  const scan = getScan(scanId);
  if (!scan) return Response.json({ error: "Scan not found" }, { status: 404 });
  const items = getFindings(scanId)
    .filter((f) => f.risk_score >= 30)
    .map((f, i) => ({ custom_id: `${f.id}-${i}`, url: f.suspect_url }));
  if (!items.length) return Response.json({ error: "No flagged URLs to sweep" }, { status: 400 });
  try {
    const { data } = await olo.createBatch(items);
    const b = {
      id: newId("bat"),
      scan_id: scanId,
      olostep_batch_id: data.id,
      status: data.status,
      total_urls: data.total_urls ?? items.length,
      created_at: new Date().toISOString(),
      raw_json: JSON.stringify(data),
    };
    saveBatch(b);
    return Response.json({ batch: b });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502 });
  }
}

/** ?scanId= -> list batches for a scan with refreshed status */
export async function GET(req: Request) {
  const scanId = new URL(req.url).searchParams.get("scanId");
  if (!scanId) return Response.json({ batches: [] });
  const batches = listBatches(scanId);
  await Promise.allSettled(
    batches.map(async (b) => {
      const { data } = await olo.getBatch(String(b.olostep_batch_id));
      b.status = data.status;
      b.completed_urls = data.completed_urls;
      update("batches", String(b.id), { status: String(data.status) });
    }),
  );
  return Response.json({ batches });
}
