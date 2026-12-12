import { getFindings, getScan, getTrace, listBatches, listMonitors } from "@/lib/db";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const scan = getScan(id);
  if (!scan) return Response.json({ error: "Scan not found" }, { status: 404 });
  return Response.json({
    scan,
    findings: getFindings(id),
    trace: getTrace(id),
    monitors: listMonitors(id),
    batches: listBatches(id),
  });
}
