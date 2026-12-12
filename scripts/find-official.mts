// Find official product URLs on a brand site via POST /v1/maps (1 credit).
// Usage: npx tsx --env-file=.env.local scripts/find-official.ts <siteUrl> "<search query>"
import { map } from "../lib/olostep";

const [site, q] = process.argv.slice(2);
const r = await map(site, { searchQuery: q, topN: 10 });
console.log(`${r.count} urls (${r.meta.credits} credits, ${r.meta.latencyMs}ms)`);
for (const u of r.urls.slice(0, 10)) console.log(" ", u);
