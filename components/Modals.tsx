"use client";
import { useEffect, useState } from "react";
import { Download, FileJson, Loader2, Lock, ShieldCheck } from "lucide-react";
import type { Finding, Scan } from "@/lib/types";
import { CopyButton, Modal } from "./ui";

function download(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

type TakedownProps = { finding: Finding | null; scan: Scan | null; onClose: () => void; onUpdated: (f: Finding) => void };

export function TakedownModal(props: TakedownProps) {
  if (!props.finding || !props.scan) return null;
  return <TakedownInner key={props.finding.id} {...props} finding={props.finding} scan={props.scan} />;
}

function TakedownInner({ finding, scan, onClose, onUpdated }: TakedownProps & { finding: Finding; scan: Scan }) {
  const [text, setText] = useState(finding.takedown_draft ?? "");
  const [loading, setLoading] = useState(!finding.takedown_draft);
  const [source, setSource] = useState<string>(finding.takedown_draft ? "saved" : "");
  const [f, setF] = useState<Finding>(finding);

  useEffect(() => {
    if (finding.takedown_draft) return;
    fetch("/api/takedown", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ findingId: finding.id, action: "draft" }) })
      .then((r) => r.json())
      .then((d) => {
        if (d.finding) {
          setF(d.finding);
          setText(d.finding.takedown_draft);
          setSource(d.source);
          onUpdated(d.finding);
        }
      })
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const approved = f.takedown_status === "approved";
  const slug = `${scan.brand_name}-${f.suspect_domain}`.replace(/[^a-z0-9]+/gi, "-").toLowerCase();

  const approve = async () => {
    const r = await fetch("/api/takedown", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ findingId: f.id, action: "approve", text }) });
    const d = await r.json();
    if (d.finding) {
      setF(d.finding);
      onUpdated(d.finding);
    }
  };

  const dossier = () =>
    JSON.stringify(
      {
        generated_by: "BrandShield (Olostep-powered)",
        rights_holder: scan.brand_name,
        genuine_product: { name: scan.product_name, url: scan.official_url, price: scan.official_price, currency: scan.currency, capture_id: scan.official_scrape_id, sha256: scan.official_sha256 },
        reported_listing: {
          url: f.suspect_url,
          domain: f.suspect_domain,
          title: f.title,
          listed_price: f.listed_price,
          currency: f.listed_currency,
          violation_type: f.violation_type,
          risk_score: f.risk_score,
          red_flags: JSON.parse(f.red_flags_json || "[]"),
          verbatim_quotes: JSON.parse(f.evidence_quotes_json || "[]"),
        },
        chain_of_custody: {
          captured_at_utc: f.captured_at_utc,
          olostep_scrape_id: f.olostep_scrape_id,
          archived_html: f.html_hosted_url,
          archived_markdown: f.markdown_hosted_url,
          retention: "90 days",
          sha256: f.evidence_sha256,
          sha256_input: "url + '\\n' + captured_at_utc + '\\n' + captured_html",
        },
        authorized_seller_check: { status: f.auth_check_status, result: f.auth_check_json ? JSON.parse(f.auth_check_json) : null, sources: f.auth_check_sources_json ? JSON.parse(f.auth_check_sources_json) : [] },
        notice: { status: f.takedown_status, approved_at_utc: f.approved_at_utc, text },
      },
      null,
      2,
    );

  return (
    <Modal
      open
      onClose={onClose}
      title={
        <span className="flex items-center gap-2">
          Takedown notice · <span className="text-slate-400">{f.suspect_domain}</span>
          {approved ? (
            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs text-emerald-300 ring-1 ring-emerald-500/40">Approved & locked</span>
          ) : (
            <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-xs text-amber-300 ring-1 ring-amber-500/40">Draft: needs human approval</span>
          )}
        </span>
      }
    >
      <div className="space-y-3 p-5">
        <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-400">
          BrandShield never sends anything on its own. Review and edit the notice, then approve it to lock the text together with its evidence record. Send it yourself through the platform&apos;s IP or abuse channel.
        </div>
        {loading ? (
          <div className="flex h-80 items-center justify-center gap-2 text-slate-400">
            <Loader2 className="h-5 w-5 animate-spin" /> Drafting notice from the evidence record…
          </div>
        ) : (
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            readOnly={approved}
            className="h-96 w-full resize-y rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-[12.5px] leading-relaxed text-slate-200 outline-none focus:border-sky-600"
          />
        )}
        <div className="flex flex-wrap items-center gap-2">
          {!approved ? (
            <button
              disabled={loading || !text}
              onClick={approve}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              <Lock className="h-4 w-4" /> Approve & lock evidence
            </button>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-sm text-emerald-300">
              <ShieldCheck className="h-4 w-4" /> Approved {f.approved_at_utc?.replace("T", " ").replace(/\.\d+Z$/, " UTC")}
            </span>
          )}
          <CopyButton text={text} label="Copy letter" className="rounded-lg border border-slate-700 px-3 py-2 text-sm" />
          <button onClick={() => download(`takedown-${slug}.md`, text, "text/markdown")} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-300 hover:bg-slate-800">
            <Download className="h-4 w-4" /> .md
          </button>
          <button onClick={() => download(`evidence-dossier-${slug}.json`, dossier(), "application/json")} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-300 hover:bg-slate-800">
            <FileJson className="h-4 w-4" /> Evidence dossier .json
          </button>
          {source && <span className="ml-auto text-[11px] text-slate-500">drafted by {source}</span>}
        </div>
      </div>
    </Modal>
  );
}

export function EvidenceModal({ finding, scan, onClose }: { finding: Finding | null; scan: Scan | null; onClose: () => void }) {
  if (!finding || !scan) return null;
  return (
    <Modal open wide onClose={onClose} title={<span>Archived captures · side by side</span>}>
      <div className="grid h-[78vh] grid-cols-2 gap-px bg-slate-800">
        {[
          { label: "Official", id: scan.id, url: scan.official_url, sha: scan.official_sha256, tone: "text-emerald-400" },
          { label: "Suspect", id: finding.id, url: finding.suspect_url, sha: finding.evidence_sha256, tone: "text-rose-400" },
        ].map((p) => (
          <div key={p.label} className="flex min-h-0 flex-col bg-slate-900">
            <div className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
              <span className={`font-semibold uppercase tracking-wider ${p.tone}`}>{p.label}</span>
              <span className="truncate text-slate-400">{p.url}</span>
            </div>
            <iframe src={`/api/evidence/${p.id}`} sandbox="allow-same-origin allow-popups" referrerPolicy="no-referrer" className="min-h-0 flex-1 bg-white" title={`${p.label} capture`} />
            <div className="truncate px-3 py-1.5 font-mono text-[10px] text-slate-500">sha256 {p.sha ?? "—"}</div>
          </div>
        ))}
      </div>
    </Modal>
  );
}
