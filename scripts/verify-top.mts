// Run the authorized-seller check (/v1/answers, ~20 credits each) on a saved scan's
// high-risk findings that were not checked yet. Usage: npx tsx --env-file=.env.local scripts/verify-top.mts <scanId> [max=1]
import { verifySeller } from "../lib/agent";
import { getFindings, getScan, saveTrace, update } from "../lib/db";
import { isMarketplace } from "../lib/heuristics";

const scan = getScan(process.argv[2])!;
const max = Number(process.argv[3] || 1);
const todo = getFindings(scan.id).filter((f) => f.risk_score >= 60 && f.auth_check_status === "not_checked" && !isMarketplace(f.suspect_domain)).slice(0, max);
let credits = 0;
const trace = (step: string, status: "ok" | "running" | "error" | "info" | "retry" | "skip", message: string, meta?: { endpoint?: string; credits?: number; latencyMs?: number }) => {
  credits += meta?.credits ?? 0;
  saveTrace({ scan_id: scan.id, step_name: step, olostep_endpoint: meta?.endpoint ? `POST ${meta.endpoint}` : null, status, message, credits: meta?.credits ?? 0, latency_ms: meta?.latencyMs ?? 0, created_at: new Date().toISOString() });
  console.log(step, status, message);
};
for (const f of todo) await verifySeller(f, scan, trace, (e) => (e as { meta?: never }).meta, () => {});
update("scans", scan.id, { total_credits: scan.total_credits + credits });
