import { getEvidence } from "@/lib/db";

/**
 * Serves the archived page exactly as Olostep captured it, for the side-by-side visual.
 * Scripts are blocked by CSP (and the iframe is sandboxed); a <base> tag lets images/CSS resolve.
 * ?format=md returns the captured markdown as plain text.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const ev = getEvidence(id);
  if (!ev) return new Response("Evidence not found", { status: 404 });
  const format = new URL(req.url).searchParams.get("format");
  if (format === "md" || !ev.html) {
    return new Response(ev.markdown ?? "", { headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
  const banner = `<div style="position:sticky;top:0;z-index:2147483647;background:#0f172a;color:#fbbf24;font:600 11px/1.4 ui-monospace,monospace;padding:6px 10px;border-bottom:1px solid #f59e0b">ARCHIVED CAPTURE · ${escapeHtml(ev.url)} · ${ev.captured_at_utc} UTC · scripts disabled</div>`;
  let html = ev.html.replace(/<script[\s\S]*?<\/script>/gi, "");
  const base = `<base href="${escapeHtml(ev.url)}" target="_blank">`;
  html = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => `${m}${base}`) : `${base}${html}`;
  html = /<body[^>]*>/i.test(html) ? html.replace(/<body[^>]*>/i, (m) => `${m}${banner}`) : `${banner}${html}`;
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "script-src 'none'; object-src 'none'; frame-ancestors 'self'",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
