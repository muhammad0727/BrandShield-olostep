// Run one live BrandShield scan from the CLI and print the trace + findings.
// Usage: npx tsx --env-file=.env.local scripts/test-agent.ts <preset: stanley|sveston> [--preset]
import { runBrandShieldAgent } from "../lib/agent";
import { getFindings, getScan, update } from "../lib/db";
import { PRESETS } from "../lib/presets";

const name = (process.argv[2] || "stanley") as keyof typeof PRESETS;
const input = PRESETS[name];
if (!input) throw new Error(`Unknown preset ${name}`);

const id = await runBrandShieldAgent(input, (e) => {
  if (e.type === "trace") {
    const t = e.event;
    console.log(`[${t.step_name}] ${t.status.padEnd(7)} ${t.olostep_endpoint ?? ""} ${t.message}${t.credits ? ` (+${t.credits}cr)` : ""}${t.latency_ms ? ` ${t.latency_ms}ms` : ""}`);
  }
});
const scan = getScan(id)!;
if (process.argv.includes("--preset")) update("scans", id, { is_preset: 1 });
console.log(`\nSCAN ${id}: ${scan.status}, ${scan.total_credits} credits, ${scan.total_latency_ms}ms, price ${scan.currency} ${scan.official_price}`);
console.log("official image:", scan.official_image_url);
for (const f of getFindings(id)) {
  console.log(`\n${f.risk_score} ${f.violation_type} | ${f.suspect_domain} | ${f.listed_currency ?? ""} ${f.listed_price ?? "-"} (${f.price_delta_pct ?? "-"}% below)`);
  console.log("  ", f.title);
  console.log("   flags:", f.red_flags_json, "| auth:", f.auth_check_status);
  console.log("   quotes:", f.evidence_quotes_json.slice(0, 200));
  console.log("   image:", f.image_url, "| sha:", f.evidence_sha256?.slice(0, 16));
}
