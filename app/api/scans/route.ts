import { listScans } from "@/lib/db";
import { creditBalance } from "@/lib/olostep";
import { PRESETS } from "@/lib/presets";
import { llmName } from "@/lib/llm";

/** Recent scans (for instant replay), demo presets, live Olostep credit balance. */
export async function GET() {
  const [credits] = await Promise.all([creditBalance()]);
  return Response.json({ scans: listScans(30), presets: PRESETS, credits, llm: llmName() });
}
