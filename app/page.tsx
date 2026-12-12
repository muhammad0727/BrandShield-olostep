"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Activity, ChevronRight, Clock, Coins, Fingerprint, History, Layers, Loader2, PanelRightClose, PanelRightOpen, Play, Radar, ShieldAlert, ShieldCheck, TrendingDown, Zap } from "lucide-react";
import type { AgentEvent, Finding, Monitor, Scan, ScanInput, TraceEvent } from "@/lib/types";
import { AgentTrace } from "@/components/AgentTrace";
import { EvidenceCard } from "@/components/EvidenceCard";
import { EvidenceModal, TakedownModal } from "@/components/Modals";
import { SafeImg, money } from "@/components/ui";

type Presets = Record<string, ScanInput>;
const DIVERTED_SALES_PER_LISTING = 25; // monthly, stated assumption for revenue-at-risk estimate
const PRESET_LABEL: Record<string, string> = { stanley: "Stanley Quencher 40oz" };

export default function Home() {
  const [form, setForm] = useState<ScanInput>({ brandName: "", officialUrl: "", productName: "", officialPrice: null, currency: "USD" });
  const [presets, setPresets] = useState<Presets>({});
  const [history, setHistory] = useState<Scan[]>([]);
  const [credits, setCredits] = useState<number | null>(null);
  const [llm, setLlm] = useState("");
  const [scan, setScan] = useState<Scan | null>(null);
  const [findings, setFindings] = useState<Finding[]>([]);
  const [trace, setTrace] = useState<TraceEvent[]>([]);
  const [monitors, setMonitors] = useState<Monitor[]>([]);
  const [batches, setBatches] = useState<Record<string, unknown>[]>([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const [railOpen, setRailOpen] = useState(true);
  const [takedown, setTakedown] = useState<Finding | null>(null);
  const [evidence, setEvidence] = useState<Finding | null>(null);
  const [busy, setBusy] = useState("");
  const replayTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refreshMeta = useCallback(
    () =>
      fetch("/api/scans")
        .then((r) => r.json())
        .then((d) => {
          setPresets(d.presets);
          setHistory(d.scans);
          setCredits(d.credits);
          setLlm(d.llm);
        }),
    [],
  );
  useEffect(() => {
    void refreshMeta();
  }, [refreshMeta]);

  const upsertFinding = (f: Finding) =>
    setFindings((prev) => {
      const i = prev.findIndex((x) => x.id === f.id);
      const next = i >= 0 ? prev.map((x) => (x.id === f.id ? f : x)) : [...prev, f];
      return next.sort((a, b) => b.risk_score - a.risk_score);
    });

  const runScan = async () => {
    if (replayTimer.current) clearTimeout(replayTimer.current);
    setError("");
    setRunning(true);
    setScan(null);
    setFindings([]);
    setTrace([]);
    setMonitors([]);
    setBatches([]);
    try {
      const res = await fetch("/api/scans/stream", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
      if (!res.ok || !res.body) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || `Scan failed (${res.status})`);
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const parts = buf.split("\n\n");
        buf = parts.pop() ?? "";
        for (const p of parts) {
          const line = p.split("\n").find((l) => l.startsWith("data: "));
          if (!line) continue;
          const e = JSON.parse(line.slice(6)) as AgentEvent;
          if (e.type === "scan" || e.type === "baseline") setScan(e.scan);
          else if (e.type === "trace") setTrace((t) => [...t, e.event]);
          else if (e.type === "finding") upsertFinding(e.finding);
          else if (e.type === "error") setError(e.message);
        }
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRunning(false);
      refreshMeta();
    }
  };

  const loadScan = async (id: string, animate: boolean) => {
    if (replayTimer.current) clearTimeout(replayTimer.current);
    const d = await fetch(`/api/scans/${id}`).then((r) => r.json());
    if (!d.scan) return;
    const s = d.scan as Scan;
    setForm({ brandName: s.brand_name, officialUrl: s.official_url, productName: s.product_name, officialPrice: s.official_price, currency: s.currency });
    setMonitors(d.monitors);
    setBatches(d.batches);
    setError("");
    if (!animate) {
      setScan(s);
      setFindings(d.findings);
      setTrace(d.trace);
      return;
    }
    // compressed replay of the recorded run
    setScan({ ...s, status: "running" });
    setFindings([]);
    setTrace([]);
    setRunning(true);
    const events = d.trace as TraceEvent[];
    let i = 0;
    const step = () => {
      if (i < events.length) {
        const ev = events[i++];
        setTrace((t) => [...t, ev]);
        if (ev.step_name === "Score" && ev.status === "ok") setFindings(d.findings);
        replayTimer.current = setTimeout(step, ev.status === "running" ? 260 : 180);
      } else {
        setFindings(d.findings);
        setScan(s);
        setRunning(false);
      }
    };
    step();
  };

  const createMonitor = async () => {
    if (!scan) return;
    setBusy("monitor");
    const d = await fetch("/api/monitors", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ scanId: scan.id }) }).then((r) => r.json());
    setBusy("");
    if (d.monitor) setMonitors((m) => (m.some((x) => x.id === d.monitor.id) ? m : [d.monitor, ...m]));
    else setError(d.error || "Monitor creation failed");
  };
  const monitorAction = async (m: Monitor, action: "pause" | "delete") => {
    await fetch("/api/monitors", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ monitorId: m.id, action }) });
    setMonitors((ms) => ms.map((x) => (x.id === m.id ? { ...x, status: action === "pause" ? "paused" : "deleted" } : x)));
  };
  const createBatch = async () => {
    if (!scan) return;
    setBusy("batch");
    const d = await fetch("/api/batches", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ scanId: scan.id }) }).then((r) => r.json());
    setBusy("");
    if (d.batch) setBatches((b) => [d.batch, ...b]);
    else setError(d.error || "Batch failed");
  };

  // ---- business metrics
  const m = useMemo(() => {
    const high = findings.filter((f) => f.risk_score >= 60);
    const undercuts = findings
      .filter((f) => f.risk_score >= 35)
      .map((f) => f.price_delta_pct)
      .filter((x): x is number => x != null && x > 0);
    const revenue = scan?.official_price ? high.length * scan.official_price * DIVERTED_SALES_PER_LISTING : null;
    const credits = trace.reduce((a, e) => a + (e.credits || 0), 0);
    const t0 = trace[0] ? new Date(trace[0].created_at).getTime() : 0;
    const t1 = trace.length ? new Date(trace[trace.length - 1].created_at).getTime() : 0;
    return {
      high: high.length,
      revenue,
      avgUndercut: undercuts.length ? Math.round(undercuts.reduce((a, b) => a + b, 0) / undercuts.length) : null,
      hashes: findings.filter((f) => f.evidence_sha256).length,
      credits,
      seconds: scan?.status === "complete" && scan.total_latency_ms ? scan.total_latency_ms / 1000 : t0 ? (t1 - t0) / 1000 : 0,
    };
  }, [findings, trace, scan]);

  const canRun = form.brandName && form.officialUrl && form.productName && !running;
  const presetScans = history.filter((h) => h.status === "complete");

  return (
    <div className="mx-auto flex min-h-screen max-w-[1600px] flex-col px-5 pb-10">
      {/* header */}
      <header className="flex flex-wrap items-center gap-3 py-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-sky-500 shadow-lg shadow-emerald-900/40">
            <ShieldCheck className="h-5 w-5 text-slate-950" />
          </div>
          <div>
            <div className="text-lg font-bold leading-tight tracking-tight">BrandShield</div>
            <div className="text-[11px] leading-tight text-slate-400">Autonomous agent for counterfeit and unauthorized listings</div>
          </div>
        </div>
        <span className="ml-1 rounded-full border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-300">
          Powered by <span className="font-semibold text-white">Olostep</span> live web data
        </span>
        <div className="ml-auto flex items-center gap-2 text-[11px]">
          {llm && <span className="rounded-full border border-slate-800 px-2.5 py-1 text-slate-400">reasoning: {llm}</span>}
          <span className="flex items-center gap-1 rounded-full border border-slate-800 px-2.5 py-1 text-slate-400">
            <Coins className="h-3.5 w-3.5 text-amber-400" /> {credits?.toLocaleString() ?? "—"} credits left
          </span>
          <button onClick={() => setRailOpen((o) => !o)} className="rounded-lg border border-slate-800 p-1.5 text-slate-400 hover:text-white" title="Toggle agent trace">
            {railOpen ? <PanelRightClose className="h-4 w-4" /> : <PanelRightOpen className="h-4 w-4" />}
          </button>
        </div>
      </header>

      {/* scan bar */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="grid grid-cols-1 gap-2 md:grid-cols-[1fr_2fr_1.6fr_0.7fr_0.6fr_auto]">
          <Field label="Brand" value={form.brandName} onChange={(v) => setForm({ ...form, brandName: v })} placeholder="Stanley" />
          <Field label="Official product URL" value={form.officialUrl} onChange={(v) => setForm({ ...form, officialUrl: v })} placeholder="https://brand.com/products/..." />
          <Field label="Product" value={form.productName} onChange={(v) => setForm({ ...form, productName: v })} placeholder="Quencher 40 oz" />
          <Field label="Official price" value={form.officialPrice?.toString() ?? ""} onChange={(v) => setForm({ ...form, officialPrice: v ? Number(v) : null })} placeholder="auto" />
          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-slate-500">Currency</span>
            <select value={form.currency ?? "USD"} onChange={(e) => setForm({ ...form, currency: e.target.value })} className="h-10 rounded-lg border border-slate-800 bg-slate-950 px-2 text-sm outline-none focus:border-sky-600">
              {["USD", "PKR", "GBP", "EUR", "INR", "AED"].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          <button
            disabled={!canRun}
            onClick={runScan}
            className="mt-auto flex h-10 items-center justify-center gap-2 rounded-lg bg-emerald-500 px-5 text-sm font-semibold text-slate-950 shadow-lg shadow-emerald-900/40 hover:bg-emerald-400 disabled:opacity-40"
          >
            {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Zap className="h-4 w-4" />}
            {running ? "Agent running…" : "Run live scan"}
          </button>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-500">Demo presets:</span>
          {Object.entries(presets).map(([k, p]) => (
            <button key={k} onClick={() => setForm(p)} className="rounded-full border border-slate-700 px-3 py-1 text-slate-300 hover:border-emerald-500 hover:text-emerald-300">
              Load {PRESET_LABEL[k] ?? p.brandName}
            </button>
          ))}
          {presetScans.length > 0 && (
            <div className="ml-auto flex items-center gap-2">
              <History className="h-3.5 w-3.5 text-slate-500" />
              <span className="text-slate-500">Instant replay:</span>
              <select
                defaultValue=""
                onChange={(e) => e.target.value && loadScan(e.target.value, true)}
                className="max-w-72 rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 text-slate-300 outline-none"
              >
                <option value="">Choose a saved scan…</option>
                {presetScans.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.is_preset ? "★ " : ""}
                    {s.brand_name} · {s.product_name} · {s.high_risk_count} high-risk · {new Date(s.created_at).toLocaleString()}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </section>

      {/* metrics */}
      <section className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Metric icon={<TrendingDown className="h-4 w-4 text-rose-400" />} label="Est. revenue at risk / mo" value={m.revenue != null ? money(m.revenue, scan?.currency) : "—"} hint={`High-risk listings × official price × ${DIVERTED_SALES_PER_LISTING} diverted sales/month (assumption)`} accent />
        <Metric icon={<ShieldAlert className="h-4 w-4 text-orange-400" />} label="High-risk listings" value={String(m.high)} hint="Risk score ≥ 60" />
        <Metric icon={<Activity className="h-4 w-4 text-amber-400" />} label="Avg. price undercut" value={m.avgUndercut != null ? `${m.avgUndercut}%` : "—"} hint="Flagged listings vs. official price" />
        <Metric icon={<Fingerprint className="h-4 w-4 text-emerald-400" />} label="Tamper-evident captures" value={String(m.hashes)} hint="SHA-256 + UTC timestamp + 90-day archive" />
        <Metric icon={<Coins className="h-4 w-4 text-sky-400" />} label="Olostep credits used" value={String(m.credits)} hint="This scan" />
        <Metric icon={<Clock className="h-4 w-4 text-violet-400" />} label="Time to evidence" value={m.seconds ? `${m.seconds.toFixed(1)}s` : "—"} hint="Search → capture → verify" />
      </section>

      {error && <div className="mt-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">{error}</div>}

      {/* workspace */}
      <section className={`mt-4 grid min-h-0 flex-1 gap-4 ${railOpen ? "lg:grid-cols-[minmax(0,68fr)_minmax(0,32fr)]" : ""}`}>
        <div className="min-w-0 space-y-4">
          {scan ? (
            <div className="flex items-center gap-4 rounded-2xl border border-emerald-500/20 bg-emerald-500/5 p-3">
              <SafeImg src={scan.official_image_url} alt="official" className="h-16 w-16 rounded-lg" />
              <div className="min-w-0 flex-1">
                <div className="text-[11px] uppercase tracking-wider text-emerald-400">Official baseline</div>
                <div className="truncate font-semibold">
                  {scan.brand_name} · {scan.product_name}
                </div>
                <div className="truncate text-xs text-slate-400">
                  {scan.official_domain} · {money(scan.official_price, scan.currency)}
                  {scan.official_sha256 && <span className="ml-2 font-mono text-[10px] text-slate-500">sha256 {scan.official_sha256.slice(0, 16)}…</span>}
                </div>
              </div>
              <div className="text-right text-xs text-slate-400">
                <div className="font-semibold text-slate-200">{findings.length} listings assessed</div>
                <div>{scan.candidates_count || "…"} pages found on the live web</div>
              </div>
            </div>
          ) : (
            <EmptyState running={running} />
          )}

          {running && !findings.length && scan && (
            <div className="grid gap-4 md:grid-cols-2">
              {[0, 1].map((i) => (
                <div key={i} className="h-80 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/60" />
              ))}
            </div>
          )}

          <div className="grid gap-4 2xl:grid-cols-2">
            {findings.map((f) => (
              <EvidenceCard key={f.id} f={f} scan={scan!} onTakedown={setTakedown} onViewEvidence={setEvidence} onMonitor={createMonitor} />
            ))}
          </div>
        </div>

        {railOpen && (
          <aside className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-4 lg:h-[calc(100vh-2rem)]">
            <div className="min-h-0 flex-1">
              <AgentTrace events={trace} running={running} />
            </div>
            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <Radar className="h-4 w-4 text-pink-400" /> Continuous protection
                </div>
              </div>
              <p className="mt-1 text-[11px] text-slate-500">Hand this brand to an always-on Olostep Monitor, or re-capture every flagged URL in one async batch.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button disabled={!scan || running || busy === "monitor"} onClick={createMonitor} className="inline-flex items-center gap-1.5 rounded-lg bg-pink-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-pink-500 disabled:opacity-40">
                  {busy === "monitor" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Radar className="h-3.5 w-3.5" />} Start 24/7 monitor
                </button>
                <button disabled={!scan || running || !findings.length || busy === "batch"} onClick={createBatch} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-40">
                  {busy === "batch" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Layers className="h-3.5 w-3.5" />} Batch re-capture flagged URLs
                </button>
              </div>
              {(monitors.length > 0 || batches.length > 0) && (
                <div className="mt-3 space-y-1.5 text-[11px]">
                  {monitors.map((mo) => (
                    <div key={mo.id} className="flex items-center gap-2 rounded-lg bg-slate-950/60 px-2 py-1.5">
                      <span className={`h-1.5 w-1.5 rounded-full ${mo.status === "active" || mo.status === "provisioning" ? "animate-pulse bg-emerald-400" : "bg-slate-500"}`} />
                      <span className="font-mono text-slate-400">{mo.olostep_monitor_id}</span>
                      <span className="text-slate-500">{mo.frequency}</span>
                      <span className="ml-auto text-slate-300">{mo.status}</span>
                      {mo.status !== "deleted" && (
                        <button onClick={() => monitorAction(mo, "delete")} className="text-slate-500 hover:text-rose-300" title="Delete monitor">
                          ✕
                        </button>
                      )}
                    </div>
                  ))}
                  {batches.map((b) => (
                    <div key={String(b.id)} className="flex items-center gap-2 rounded-lg bg-slate-950/60 px-2 py-1.5">
                      <Layers className="h-3 w-3 text-cyan-400" />
                      <span className="font-mono text-slate-400">{String(b.olostep_batch_id)}</span>
                      <span className="text-slate-500">{String(b.total_urls)} URLs</span>
                      <span className="ml-auto text-slate-300">{String(b.status)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </aside>
        )}
      </section>

      <TakedownModal finding={takedown} scan={scan} onClose={() => setTakedown(null)} onUpdated={upsertFinding} />
      <EvidenceModal finding={evidence} scan={scan} onClose={() => setEvidence(null)} />
    </div>
  );
}

function Field({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[11px] text-slate-500">{label}</span>
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="h-10 rounded-lg border border-slate-800 bg-slate-950 px-3 text-sm outline-none placeholder:text-slate-600 focus:border-sky-600" />
    </label>
  );
}

function Metric({ icon, label, value, hint, accent }: { icon: React.ReactNode; label: string; value: string; hint: string; accent?: boolean }) {
  return (
    <div className={`rounded-2xl border p-3 ${accent ? "border-rose-500/30 bg-rose-500/5" : "border-slate-800 bg-slate-900/70"}`} title={hint}>
      <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
        {icon}
        {label}
      </div>
      <div className={`mt-1 text-2xl font-bold tracking-tight ${accent ? "text-rose-200" : "text-slate-100"}`}>{value}</div>
      <div className="truncate text-[10px] text-slate-500">{hint}</div>
    </div>
  );
}

function EmptyState({ running }: { running: boolean }) {
  const steps = [
    ["Baseline", "Captures the official product page and price"],
    ["Hunt", "Plans queries and searches the live web for replicas, dupes and gray-market sellers"],
    ["Capture", "Archives each suspect page with a SHA-256 fingerprint and UTC timestamp"],
    ["Verify", "Checks public sources for authorized-seller status, and reports NOT FOUND instead of guessing"],
    ["Enforce", "Drafts a takedown notice, which you review and approve before anything is sent"],
  ];
  return (
    <div className="rounded-2xl border border-dashed border-slate-800 p-8">
      <div className="flex items-center gap-2 text-lg font-semibold">
        {running ? <Loader2 className="h-5 w-5 animate-spin text-emerald-400" /> : <Play className="h-5 w-5 text-emerald-400" />}
        {running ? "Agent starting…" : "Find who is copying or undercutting your product, with proof."}
      </div>
      <p className="mt-1 text-sm text-slate-400">Enter your official product page, or load a demo preset. The agent does the rest in under a minute.</p>
      <div className="mt-5 grid gap-2 md:grid-cols-5">
        {steps.map(([t, d], i) => (
          <div key={t} className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
            <div className="flex items-center gap-1 text-xs font-semibold text-emerald-300">
              {i + 1}. {t} <ChevronRight className="h-3 w-3" />
            </div>
            <div className="mt-1 text-xs text-slate-400">{d}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
