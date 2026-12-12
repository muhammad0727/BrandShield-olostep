"use client";
import { BadgeCheck, ExternalLink, Eye, FileWarning, Fingerprint, Gavel, Radar, ShieldQuestion, Quote } from "lucide-react";
import type { Finding, Scan } from "@/lib/types";
import { CopyButton, Pill, RiskRing, SafeImg, money, riskTone } from "./ui";

const VIOLATION_STYLE: Record<string, string> = {
  "Counterfeit / Replica": "text-rose-300 bg-rose-500/10 ring-rose-500/30",
  "Lookalike Domain": "text-fuchsia-300 bg-fuchsia-500/10 ring-fuchsia-500/30",
  "Price Undercutting": "text-amber-300 bg-amber-500/10 ring-amber-500/30",
  "Unauthorized Reseller": "text-orange-300 bg-orange-500/10 ring-orange-500/30",
  "Legitimate / Low Risk": "text-emerald-300 bg-emerald-500/10 ring-emerald-500/30",
};

export function AuthBadge({ f }: { f: Finding }) {
  if (f.auth_check_status === "not_checked") return null;
  const j = f.auth_check_json ? (JSON.parse(f.auth_check_json) as Record<string, string>) : {};
  const sources: string[] = f.auth_check_sources_json ? JSON.parse(f.auth_check_sources_json) : [];
  if (f.auth_check_status === "authorized")
    return (
      <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-2.5 text-xs">
        <div className="flex items-center gap-1.5 font-semibold text-emerald-300">
          <BadgeCheck className="h-4 w-4" /> Authorized seller per public sources
        </div>
        <p className="mt-1 text-slate-400">{j.evidence_summary}</p>
      </div>
    );
  if (f.auth_check_status === "error")
    return <div className="rounded-lg border border-slate-700 p-2.5 text-xs text-slate-400">Authorized-seller check could not complete.</div>;
  return (
    <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-2.5 text-xs">
      <div className="flex items-center gap-1.5 font-semibold text-amber-300">
        <ShieldQuestion className="h-4 w-4" /> Unverified: no public authorization found
        <span className="ml-auto rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] font-normal text-slate-400">Olostep /v1/answers</span>
      </div>
      <p className="mt-1 text-slate-400">{j.evidence_summary && j.evidence_summary !== "NOT_FOUND" ? j.evidence_summary : "The agent searched public sources and found nothing linking this seller to the brand. It reports this as NOT FOUND instead of guessing."}</p>
      {sources.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
          {sources.slice(0, 3).map((s) => (
            <a key={s} href={s} target="_blank" rel="noreferrer" className="truncate text-[11px] text-sky-400 hover:underline">
              {new URL(s).hostname}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

export function EvidenceCard({
  f,
  scan,
  onTakedown,
  onViewEvidence,
  onMonitor,
}: {
  f: Finding;
  scan: Scan;
  onTakedown: (f: Finding) => void;
  onViewEvidence: (f: Finding) => void;
  onMonitor: () => void;
}) {
  const flags: string[] = JSON.parse(f.red_flags_json || "[]");
  const quotes: string[] = JSON.parse(f.evidence_quotes_json || "[]");
  const tone = riskTone(f.risk_score);
  const undercut = f.price_delta_pct;

  return (
    <div className={`animate-slide-in overflow-hidden rounded-2xl border bg-slate-900/70 ring-1 ring-inset ${tone.ring} border-slate-800`}>
      {/* header */}
      <div className="flex items-start gap-4 border-b border-slate-800 p-4">
        <RiskRing score={f.risk_score} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <Pill className={VIOLATION_STYLE[f.violation_type] ?? "ring-slate-600"}>
              {f.violation_type === "Legitimate / Low Risk" ? "Likely legitimate" : `Possible ${f.violation_type.toLowerCase()}`}
            </Pill>
            <Pill className={`${tone.text} ${tone.bg} ${tone.ring}`}>{tone.label} risk</Pill>
            {f.takedown_status === "approved" && <Pill className="bg-emerald-500/15 text-emerald-300 ring-emerald-500/40">Takedown approved</Pill>}
            <span className="text-[11px] text-slate-500">confidence {Math.round(f.confidence * 100)}%</span>
          </div>
          <div className="mt-1 truncate font-semibold text-slate-100" title={f.title}>
            {f.title}
          </div>
          <a href={f.suspect_url} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1 truncate text-xs text-sky-400 hover:underline">
            {f.suspect_domain}
            <ExternalLink className="h-3 w-3 shrink-0" />
          </a>
        </div>
      </div>

      {/* side by side */}
      <div className="grid grid-cols-2 gap-px bg-slate-800">
        <div className="bg-slate-900 p-3">
          <div className="mb-2 flex items-center justify-between text-[11px] uppercase tracking-wider text-emerald-400">
            <span className="flex items-center gap-1">
              <BadgeCheck className="h-3.5 w-3.5" /> Official
            </span>
            <span className="normal-case tracking-normal text-slate-500">{scan.official_domain}</span>
          </div>
          <SafeImg src={scan.official_image_url} alt="Official product" className="h-40 w-full rounded-lg" />
          <div className="mt-2 text-xl font-bold text-slate-100">{money(scan.official_price, scan.currency)}</div>
          <div className="text-[11px] text-slate-500">Official price</div>
        </div>
        <div className="bg-slate-900 p-3">
          <div className="mb-2 flex items-center justify-between text-[11px] uppercase tracking-wider text-rose-400">
            <span className="flex items-center gap-1">
              <FileWarning className="h-3.5 w-3.5" /> Suspect listing
            </span>
            <button onClick={() => onViewEvidence(f)} className="flex items-center gap-1 normal-case tracking-normal text-sky-400 hover:underline">
              <Eye className="h-3.5 w-3.5" /> archived capture
            </button>
          </div>
          <button onClick={() => onViewEvidence(f)} className="block w-full">
            <SafeImg src={f.image_url} alt="Suspect listing" className="h-40 w-full rounded-lg" />
          </button>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-xl font-bold text-slate-100">{money(f.listed_price, f.listed_currency || scan.currency)}</span>
            {undercut != null && undercut > 0 && <Pill className="bg-rose-500/15 text-rose-300 ring-rose-500/40">{Math.round(undercut)}% below official</Pill>}
            {undercut != null && undercut <= 0 && <Pill className="bg-slate-800 text-slate-400 ring-slate-700">at or above official</Pill>}
          </div>
          <div className="text-[11px] text-slate-500">Listed price</div>
        </div>
      </div>

      {/* reasoning */}
      <div className="space-y-3 p-4">
        <p className="text-sm text-slate-300">{f.reasoning}</p>
        {flags.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {flags.map((fl) => (
              <span key={fl} className="rounded-md border border-rose-500/20 bg-rose-500/5 px-2 py-1 text-xs text-rose-200">
                ⚑ {fl}
              </span>
            ))}
          </div>
        )}
        {quotes.length > 0 && (
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-2.5">
            <div className="mb-1 flex items-center gap-1 text-[11px] uppercase tracking-wider text-slate-500">
              <Quote className="h-3 w-3" /> Verbatim from the captured page
            </div>
            {quotes.slice(0, 3).map((q) => (
              <div key={q} className="truncate text-xs italic text-amber-200/90" title={q}>
                “{q}”
              </div>
            ))}
          </div>
        )}
        <AuthBadge f={f} />

        {/* chain of custody */}
        <div className="grid grid-cols-1 gap-1 rounded-lg border border-slate-800 bg-slate-950/60 p-2.5 font-mono text-[11px] text-slate-400 sm:grid-cols-[auto_1fr]">
          <span className="flex items-center gap-1 text-slate-500">
            <Fingerprint className="h-3.5 w-3.5" /> SHA-256
          </span>
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate text-emerald-300" title={f.evidence_sha256 ?? ""}>
              {f.evidence_sha256}
            </span>
            {f.evidence_sha256 && <CopyButton text={f.evidence_sha256} />}
          </span>
          <span className="text-slate-500">Captured</span>
          <span>{f.captured_at_utc?.replace("T", " ").replace(/\.\d+Z$/, " UTC")}</span>
          <span className="text-slate-500">Capture ID</span>
          <span className="flex items-center gap-2">
            {f.olostep_scrape_id}
            {f.html_hosted_url && (
              <a href={f.html_hosted_url} target="_blank" rel="noreferrer" className="font-sans text-sky-400 hover:underline">
                90-day Olostep archive ↗
              </a>
            )}
          </span>
        </div>

        <div className="flex flex-wrap gap-2 pt-1">
          {f.risk_score >= 35 ? (
            <button
              onClick={() => onTakedown(f)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-2 text-sm font-semibold text-white shadow-lg shadow-rose-900/30 hover:bg-rose-500"
            >
              <Gavel className="h-4 w-4" /> {f.takedown_status === "approved" ? "View approved notice" : "Review & approve takedown"}
            </button>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 px-3 py-2 text-sm text-emerald-300">
              <BadgeCheck className="h-4 w-4" /> Low risk: no action needed
            </span>
          )}
          <button onClick={() => onViewEvidence(f)} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-200 hover:bg-slate-800">
            <Eye className="h-4 w-4" /> View evidence
          </button>
          <button onClick={onMonitor} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-200 hover:bg-slate-800">
            <Radar className="h-4 w-4" /> Watch 24/7
          </button>
        </div>
      </div>
    </div>
  );
}
