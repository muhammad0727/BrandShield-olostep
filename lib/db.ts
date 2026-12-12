import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";
import type { Finding, Monitor, Scan, TraceEvent } from "./types";

const DATA_DIR = path.join(process.cwd(), "data");
const DB_PATH = path.join(DATA_DIR, "brandshield.db");

const SCHEMA = `
CREATE TABLE IF NOT EXISTS scans (
  id TEXT PRIMARY KEY, brand_name TEXT, official_url TEXT, official_domain TEXT, product_name TEXT,
  official_price REAL, currency TEXT, official_title TEXT, official_image_url TEXT, official_scrape_id TEXT,
  official_sha256 TEXT, queries_json TEXT, status TEXT, total_credits INTEGER DEFAULT 0,
  total_latency_ms INTEGER DEFAULT 0, high_risk_count INTEGER DEFAULT 0, candidates_count INTEGER DEFAULT 0,
  created_at TEXT, is_preset INTEGER DEFAULT 0, llm_provider TEXT
);
CREATE TABLE IF NOT EXISTS findings (
  id TEXT PRIMARY KEY, scan_id TEXT, suspect_url TEXT, suspect_domain TEXT, title TEXT, image_url TEXT,
  listed_price REAL, listed_currency TEXT, price_delta_pct REAL, violation_type TEXT, risk_score INTEGER,
  confidence REAL, reasoning TEXT, red_flags_json TEXT, evidence_quotes_json TEXT, olostep_scrape_id TEXT,
  html_hosted_url TEXT, markdown_hosted_url TEXT, evidence_sha256 TEXT, captured_at_utc TEXT,
  auth_check_status TEXT DEFAULT 'not_checked', auth_check_json TEXT, auth_check_sources_json TEXT,
  takedown_status TEXT DEFAULT 'pending', takedown_draft TEXT, approved_at_utc TEXT
);
CREATE TABLE IF NOT EXISTS evidence_blobs (
  owner_id TEXT PRIMARY KEY, url TEXT, html TEXT, markdown TEXT, captured_at_utc TEXT
);
CREATE TABLE IF NOT EXISTS trace_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, scan_id TEXT, step_name TEXT, olostep_endpoint TEXT, status TEXT,
  message TEXT, credits INTEGER DEFAULT 0, latency_ms INTEGER DEFAULT 0, created_at TEXT
);
CREATE TABLE IF NOT EXISTS monitors (
  id TEXT PRIMARY KEY, scan_id TEXT, olostep_monitor_id TEXT, brand_name TEXT, query TEXT, frequency TEXT,
  status TEXT, next_run_at TEXT, created_at TEXT, raw_json TEXT
);
CREATE TABLE IF NOT EXISTS batches (
  id TEXT PRIMARY KEY, scan_id TEXT, olostep_batch_id TEXT, status TEXT, total_urls INTEGER, created_at TEXT, raw_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_findings_scan ON findings(scan_id);
CREATE INDEX IF NOT EXISTS idx_trace_scan ON trace_events(scan_id);
`;

const g = globalThis as unknown as { __brandshieldDb?: DatabaseSync };

export function db(): DatabaseSync {
  if (!g.__brandshieldDb) {
    mkdirSync(DATA_DIR, { recursive: true });
    const d = new DatabaseSync(DB_PATH);
    d.exec("PRAGMA journal_mode = WAL;");
    d.exec(SCHEMA);
    g.__brandshieldDb = d;
  }
  return g.__brandshieldDb;
}

type Row = Record<string, unknown>;
const plain = <T>(r: unknown): T => ({ ...(r as Row) }) as T;

function insert(table: string, obj: Row) {
  const keys = Object.keys(obj);
  const sql = `INSERT OR REPLACE INTO ${table} (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")})`;
  db().prepare(sql).run(...(keys.map((k) => (obj[k] === undefined ? null : obj[k])) as never[]));
}

export function update(table: string, id: string, patch: Row, idCol = "id") {
  const keys = Object.keys(patch);
  if (!keys.length) return;
  const sql = `UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE ${idCol} = ?`;
  db().prepare(sql).run(...(keys.map((k) => (patch[k] === undefined ? null : patch[k])) as never[]), id);
}

export const saveScan = (s: Scan) => insert("scans", s as unknown as Row);
export const saveFinding = (f: Finding) => insert("findings", f as unknown as Row);
export const saveMonitor = (m: Monitor) => insert("monitors", m as unknown as Row);

export function saveTrace(e: TraceEvent): TraceEvent {
  const { id: _omit, ...rest } = e;
  void _omit;
  const res = db()
    .prepare(
      `INSERT INTO trace_events (scan_id, step_name, olostep_endpoint, status, message, credits, latency_ms, created_at) VALUES (?,?,?,?,?,?,?,?)`,
    )
    .run(rest.scan_id, rest.step_name, rest.olostep_endpoint, rest.status, rest.message, rest.credits, rest.latency_ms, rest.created_at);
  return { ...e, id: Number(res.lastInsertRowid) };
}

export function saveEvidence(ownerId: string, url: string, html: string | null, markdown: string | null, capturedAt: string) {
  insert("evidence_blobs", { owner_id: ownerId, url, html, markdown, captured_at_utc: capturedAt });
}

export function getEvidence(ownerId: string) {
  const r = db().prepare("SELECT * FROM evidence_blobs WHERE owner_id = ?").get(ownerId);
  return r ? plain<{ owner_id: string; url: string; html: string | null; markdown: string | null; captured_at_utc: string }>(r) : null;
}

export function getScan(id: string): Scan | null {
  const r = db().prepare("SELECT * FROM scans WHERE id = ?").get(id);
  return r ? plain<Scan>(r) : null;
}

export function listScans(limit = 30): Scan[] {
  return db().prepare("SELECT * FROM scans ORDER BY created_at DESC LIMIT ?").all(limit).map((r) => plain<Scan>(r));
}

export function getFindings(scanId: string): Finding[] {
  return db()
    .prepare("SELECT * FROM findings WHERE scan_id = ? ORDER BY risk_score DESC")
    .all(scanId)
    .map((r) => plain<Finding>(r));
}

export function getFinding(id: string): Finding | null {
  const r = db().prepare("SELECT * FROM findings WHERE id = ?").get(id);
  return r ? plain<Finding>(r) : null;
}

export function getTrace(scanId: string): TraceEvent[] {
  return db()
    .prepare("SELECT * FROM trace_events WHERE scan_id = ? ORDER BY id ASC")
    .all(scanId)
    .map((r) => plain<TraceEvent>(r));
}

export function listMonitors(scanId?: string): Monitor[] {
  const rows = scanId
    ? db().prepare("SELECT * FROM monitors WHERE scan_id = ? ORDER BY created_at DESC").all(scanId)
    : db().prepare("SELECT * FROM monitors ORDER BY created_at DESC").all();
  return rows.map((r) => plain<Monitor>(r));
}

export function saveBatch(b: { id: string; scan_id: string; olostep_batch_id: string; status: string; total_urls: number; created_at: string; raw_json: string }) {
  insert("batches", b);
}

export function listBatches(scanId: string) {
  return db().prepare("SELECT * FROM batches WHERE scan_id = ? ORDER BY created_at DESC").all(scanId).map((r) => plain<Row>(r));
}
