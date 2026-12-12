import { getScan, listMonitors, saveMonitor, update } from "@/lib/db";
import { newId, SOCIAL_AND_NOISE_DOMAINS } from "@/lib/heuristics";
import * as olo from "@/lib/olostep";
import type { Monitor } from "@/lib/types";

/** List saved monitors (optionally for one scan), refreshing status from Olostep. */
export async function GET(req: Request) {
  const scanId = new URL(req.url).searchParams.get("scanId") ?? undefined;
  const monitors = listMonitors(scanId);
  await Promise.allSettled(
    monitors
      .filter((m) => m.olostep_monitor_id && m.status !== "deleted")
      .map(async (m) => {
        const { data } = await olo.getMonitor(m.olostep_monitor_id!);
        const sched = (data.schedule ?? {}) as Record<string, string>;
        m.status = String(data.status ?? m.status);
        m.next_run_at = sched.next_run_at ?? m.next_run_at;
        update("monitors", m.id, { status: m.status, next_run_at: m.next_run_at });
      }),
  );
  return Response.json({ monitors });
}

/**
 * { scanId, frequency? }            -> create a live Olostep monitor for this brand/product
 * { monitorId, action: "pause" }    -> pause it
 * { monitorId, action: "delete" }   -> delete it
 */
export async function POST(req: Request) {
  const body = (await req.json()) as { scanId?: string; frequency?: string; monitorId?: string; action?: "pause" | "delete" };

  if (body.monitorId && body.action) {
    const m = listMonitors().find((x) => x.id === body.monitorId);
    if (!m?.olostep_monitor_id) return Response.json({ error: "Monitor not found" }, { status: 404 });
    try {
      if (body.action === "pause") await olo.pauseMonitor(m.olostep_monitor_id);
      else await olo.deleteMonitor(m.olostep_monitor_id);
      update("monitors", m.id, { status: body.action === "pause" ? "paused" : "deleted" });
      return Response.json({ ok: true });
    } catch (e) {
      return Response.json({ error: (e as Error).message }, { status: 502 });
    }
  }

  const scan = body.scanId ? getScan(body.scanId) : null;
  if (!scan) return Response.json({ error: "scanId required" }, { status: 400 });
  // one live monitor per scan: monitors run on a schedule and spend credits on every run
  const existing = listMonitors(scan.id).find((m) => m.status !== "deleted" && m.status !== "failed");
  if (existing) return Response.json({ monitor: existing, existing: true });
  const priceClause = scan.official_price ? ` or priced below ${scan.currency} ${Math.round(scan.official_price * 0.7)}` : "";
  const query = `Alert when new listings appear selling replica, first-copy, dupe or counterfeit "${scan.brand_name} ${scan.product_name}"${priceClause}, or when a new website impersonates ${scan.official_domain}.`;
  const frequency = body.frequency || "every 24 hours";
  try {
    const { data, meta } = await olo.createMonitor({
      query,
      frequency,
      source_policy: { exclude_domains: [scan.official_domain, ...SOCIAL_AND_NOISE_DOMAINS] },
    });
    const sched = (data.schedule ?? {}) as Record<string, string>;
    const m: Monitor = {
      id: newId("mon"),
      scan_id: scan.id,
      olostep_monitor_id: String(data.id ?? ""),
      brand_name: scan.brand_name,
      query,
      frequency,
      status: String(data.status ?? "provisioning"),
      next_run_at: sched.next_run_at ?? null,
      created_at: new Date().toISOString(),
      raw_json: JSON.stringify(data),
    };
    saveMonitor(m);
    return Response.json({ monitor: m, latencyMs: meta.latencyMs });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502 });
  }
}
