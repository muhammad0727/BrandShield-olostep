# BrandShield

**An autonomous agent that finds counterfeit, lookalike and unauthorized listings of your product on the live web, with tamper-evident proof and a takedown notice ready for your approval.**

Built for the Olostep *Agents at Work* hackathon. Live web data comes from the [Olostep](https://www.olostep.com) API, and reasoning from Gemini.

## The business problem

A brand owner learns about knockoffs from customer complaints, weeks too late. Finding them by hand means searching marketplaces, screenshotting pages, checking whether a seller is authorized and writing complaint letters, one listing at a time.

BrandShield does that in under a minute per product:

1. **Baseline**: captures the official product page and price.
2. **Hunt**: plans search queries the way counterfeiters word their listings ("master copy", "dupe", "first copy", wholesale pallets), then searches the live web.
3. **Triage**: drops news articles, reviews, duplicates and the brand's own site before spending credits.
4. **Capture**: archives each suspect page. Every capture gets a SHA-256 fingerprint (URL + UTC timestamp + captured HTML), and Olostep keeps the copy for 90 days.
5. **Score**: rates each listing 0–100 (possible counterfeit, lookalike domain, unauthorized reseller, price undercutting) with concrete red flags and sentences quoted word for word from the page.
6. **Verify**: for the riskiest independent stores, asks public sources whether the seller is authorized. When there is no evidence, it says *NOT FOUND* instead of guessing.
7. **Enforce (human in the loop)**: drafts a takedown notice that cites the evidence record. Nothing is sent automatically: you edit it, approve it (which locks it with a timestamp), then download the notice and a JSON evidence dossier.
8. **Keep watching**: one click hands the product to an always-on Olostep Monitor. Another click re-captures every flagged URL as an async batch.

## How it uses Olostep

| Step | Endpoint | Cost (credits) |
|---|---|---|
| Official baseline, evidence capture | `POST /v1/scrapes` (`markdown` + `html`, `storage.expires_in: "90d"`) | 1 per page |
| Threat hunt (3 concurrent queries) | `POST /v1/searches` with `exclude_domains` | 15 per query |
| Authorized-seller check | `POST /v1/answers` with `json_format` (NOT_FOUND aware) | 20 per check |
| 24/7 watch | `POST /v1/monitors` (+ GET, DELETE) | creation: 0 |
| Evidence refresh | `POST /v1/batches` | ~1 per URL |
| Live balance in the header | `GET /user/credits/info` | 0 |

A full scan costs **about 70–95 credits** and takes **about 45–90 seconds**. Every call is logged in the live agent trace with its endpoint, latency and credits.

## Run it

Requires **Node.js 22.13+**, since it uses the built-in `node:sqlite`, so there is no native build step.

```bash
cd brandshield
npm install
cp .env.example .env.local   # then fill in your keys
npm run dev                  # http://localhost:3000
```

`.env.local`:

```
OLOSTEP_API_KEY=...          # https://www.olostep.com
GEMINI_API_KEY=...           # https://aistudio.google.com (free tier is enough)
GEMINI_MODEL=gemini-2.5-flash  # optional
```

Without a Gemini key, the agent still runs, using its rule-based planner, scorer and notice template.

### Useful scripts

```bash
npx tsx --env-file=.env.local scripts/test-agent.mts stanley            # one live scan from the CLI
npx tsx --env-file=.env.local scripts/rescore.mts latest                # re-score stored evidence, 0 Olostep credits
npx tsx --env-file=.env.local scripts/verify-top.mts <scanId> 1         # authorized-seller check on a saved scan
node --env-file=.env.local scripts/verify-olostep.mjs ./tmp-olostep     # API smoke test, saves raw JSON
```

## Architecture

- **Next.js 16 (App Router) + Tailwind**, with a single page dashboard and route handlers.
- **`lib/agent.ts`**: the agent loop. It's plain TypeScript with no agent framework, and it emits structured events that are streamed to the browser as Server-Sent Events (`app/api/scans/stream`).
- **`lib/olostep.ts`**: a typed REST client with per-call timeouts, retry rules and credit/latency telemetry.
- **`lib/llm.ts`**: Gemini for query planning, batch risk scoring and notice drafting. Each has a deterministic fallback.
- **`lib/heuristics.ts`**: candidate ranking, price/image/quote extraction, SHA-256 evidence fingerprints.
- **SQLite** (`data/brandshield.db`, git-ignored) stores scans, findings, the full trace and archived page HTML, which powers the side-by-side archive viewer and *instant replay*.

## Honest limits

- Scores are leads for a human to review, not legal conclusions. The labels say "Possible …" for that reason.
- The SHA-256 fingerprint makes a capture **tamper-evident**: any later change to the stored record is detectable. It does not prove who published the page.
- The "revenue at risk" figure is an estimate with a stated assumption (25 diverted sales per high-risk listing per month at the official price).
- The Olostep `screenshot` format returned no image on our account during the hackathon, so visual proof uses the archived page itself, shown side by side with the official page, plus product images.
