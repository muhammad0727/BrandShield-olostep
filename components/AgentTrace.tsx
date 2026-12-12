"use client";
import { useEffect, useRef } from "react";
import { AlertTriangle, CheckCircle2, CircleDashed, Info, Loader2, RotateCw, SkipForward } from "lucide-react";
import type { TraceEvent } from "@/lib/types";

const ENDPOINT_COLOR: Record<string, string> = {
  "/v1/searches": "text-sky-300 bg-sky-500/10 ring-sky-500/30",
  "/v1/scrapes": "text-violet-300 bg-violet-500/10 ring-violet-500/30",
  "/v1/answers": "text-emerald-300 bg-emerald-500/10 ring-emerald-500/30",
  "/v1/maps": "text-amber-300 bg-amber-500/10 ring-amber-500/30",
  "/v1/monitors": "text-pink-300 bg-pink-500/10 ring-pink-500/30",
  "/v1/batches": "text-cyan-300 bg-cyan-500/10 ring-cyan-500/30",
};

function StatusIcon({ s, live }: { s: TraceEvent["status"]; live: boolean }) {
  const c = "h-3.5 w-3.5 shrink-0 mt-0.5";
  if (s === "ok") return <CheckCircle2 className={`${c} text-emerald-400`} />;
  if (s === "running") return live ? <Loader2 className={`${c} animate-spin text-sky-400`} /> : <CircleDashed className={`${c} text-sky-500/70`} />;
  if (s === "retry") return <RotateCw className={`${c} text-amber-400`} />;
  if (s === "skip") return <SkipForward className={`${c} text-slate-500`} />;
  if (s === "error") return <AlertTriangle className={`${c} text-rose-400`} />;
  if (s === "info") return <Info className={`${c} text-slate-400`} />;
  return <CircleDashed className={c} />;
}

export function AgentTrace({ events, running }: { events: TraceEvent[]; running: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.scrollTo({ top: ref.current.scrollHeight, behavior: "smooth" });
  }, [events.length]);
  const credits = events.reduce((a, e) => a + (e.credits || 0), 0);
  const calls = events.filter((e) => e.olostep_endpoint).length;
  const t0 = events[0] ? new Date(events[0].created_at).getTime() : 0;

  return (
    <div className="flex h-full min-h-0 flex-col rounded-2xl border border-slate-800 bg-slate-900/70">
      <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold">
            {running ? <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" /> : <span className="h-2 w-2 rounded-full bg-slate-600" />}
            Live agent trace
          </div>
          <div className="text-[11px] text-slate-500">Every Olostep call the agent makes, as it happens</div>
        </div>
        <div className="text-right font-mono text-[11px] text-slate-400">
          <div>{calls} API calls</div>
          <div className="text-emerald-300">{credits} credits</div>
        </div>
      </div>
      <div ref={ref} className="min-h-0 flex-1 space-y-1 overflow-y-auto p-3 font-mono text-[11.5px] leading-relaxed">
        {!events.length && <div className="p-6 text-center font-sans text-xs text-slate-500">Run a scan to watch the agent plan, search, capture and verify in real time.</div>}
        {events.map((e, i) => {
          const ep = e.olostep_endpoint?.split(" ")[1] ?? "";
          const dt = t0 ? ((new Date(e.created_at).getTime() - t0) / 1000).toFixed(1) : "0.0";
          return (
            <div key={e.id ?? i} className="animate-slide-in flex gap-2 rounded-md px-1.5 py-1 hover:bg-slate-800/50">
              <StatusIcon s={e.status} live={running && i >= events.length - 8} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-slate-500">+{dt}s</span>
                  <span className="font-semibold text-slate-300">{e.step_name}</span>
                  {e.olostep_endpoint && (
                    <span className={`rounded px-1.5 text-[10px] ring-1 ring-inset ${ENDPOINT_COLOR[ep] ?? "text-slate-300 ring-slate-600"}`}>{e.olostep_endpoint}</span>
                  )}
                  {e.latency_ms > 0 && <span className="text-slate-500">{(e.latency_ms / 1000).toFixed(1)}s</span>}
                  {e.credits > 0 && <span className="text-emerald-400">+{e.credits}cr</span>}
                </div>
                <div className={`break-words font-sans text-[12px] ${e.status === "error" ? "text-rose-300" : e.status === "skip" ? "text-slate-500" : "text-slate-300"}`}>{e.message}</div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
