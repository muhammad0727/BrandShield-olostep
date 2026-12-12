"use client";
import { useState } from "react";
import { Check, Copy, ImageOff } from "lucide-react";

export function riskTone(score: number) {
  if (score >= 75) return { label: "Critical", text: "text-rose-300", bg: "bg-rose-500/15", ring: "ring-rose-500/40", bar: "bg-rose-500", hex: "#f43f5e" };
  if (score >= 60) return { label: "High", text: "text-orange-300", bg: "bg-orange-500/15", ring: "ring-orange-500/40", bar: "bg-orange-500", hex: "#f97316" };
  if (score >= 35) return { label: "Medium", text: "text-amber-300", bg: "bg-amber-500/15", ring: "ring-amber-500/40", bar: "bg-amber-500", hex: "#f59e0b" };
  return { label: "Low", text: "text-emerald-300", bg: "bg-emerald-500/15", ring: "ring-emerald-500/40", bar: "bg-emerald-500", hex: "#10b981" };
}

export function RiskRing({ score }: { score: number }) {
  const t = riskTone(score);
  const r = 26;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative h-16 w-16 shrink-0">
      <svg viewBox="0 0 64 64" className="h-16 w-16 -rotate-90">
        <circle cx="32" cy="32" r={r} fill="none" stroke="#1e293b" strokeWidth="6" />
        <circle cx="32" cy="32" r={r} fill="none" stroke={t.hex} strokeWidth="6" strokeLinecap="round" strokeDasharray={`${(score / 100) * c} ${c}`} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center leading-none">
        <span className={`text-lg font-bold ${t.text}`}>{score}</span>
        <span className="text-[9px] uppercase tracking-wider text-slate-500">risk</span>
      </div>
    </div>
  );
}

export function Pill({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${className}`}>{children}</span>;
}

export function CopyButton({ text, label, className = "" }: { text: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1200);
      }}
      className={`inline-flex items-center gap-1 text-slate-400 hover:text-slate-100 ${className}`}
      title="Copy"
    >
      {done ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
      {label && <span>{done ? "Copied" : label}</span>}
    </button>
  );
}

/** External screenshots/product images: plain <img> with a graceful fallback. */
export function SafeImg({ src, alt, className = "" }: { src: string | null | undefined; alt: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return (
      <div className={`flex flex-col items-center justify-center gap-1 bg-slate-900 text-slate-600 ${className}`}>
        <ImageOff className="h-5 w-5" />
        <span className="text-[10px]">No image captured</span>
      </div>
    );
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={alt} referrerPolicy="no-referrer" loading="lazy" onError={() => setFailed(true)} className={`bg-white object-contain ${className}`} />;
}

export function money(v: number | null | undefined, cur?: string | null) {
  if (v == null) return "—";
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: cur || "USD", maximumFractionDigits: v >= 1000 ? 0 : 2 }).format(v);
  } catch {
    return `${cur ?? ""} ${v.toLocaleString()}`;
  }
}

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: React.ReactNode; children: React.ReactNode; wide?: boolean }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm" onClick={onClose}>
      <div
        className={`flex max-h-[92vh] w-full flex-col overflow-hidden rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl ${wide ? "max-w-6xl" : "max-w-3xl"}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3">
          <div className="font-semibold">{title}</div>
          <button onClick={onClose} className="rounded-md px-2 py-1 text-slate-400 hover:bg-slate-800 hover:text-white">
            ✕
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto">{children}</div>
      </div>
    </div>
  );
}
