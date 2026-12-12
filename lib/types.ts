export type ViolationType =
  | "Counterfeit / Replica"
  | "Price Undercutting"
  | "Lookalike Domain"
  | "Unauthorized Reseller"
  | "Legitimate / Low Risk";

export interface ScanInput {
  brandName: string;
  officialUrl: string;
  productName: string;
  officialPrice?: number | null;
  currency?: string | null;
}

export interface Scan {
  id: string;
  brand_name: string;
  official_url: string;
  official_domain: string;
  product_name: string;
  official_price: number | null;
  currency: string;
  official_title: string | null;
  official_image_url: string | null;
  official_scrape_id: string | null;
  official_sha256: string | null;
  queries_json: string | null;
  status: "running" | "complete" | "failed";
  total_credits: number;
  total_latency_ms: number;
  high_risk_count: number;
  candidates_count: number;
  created_at: string;
  is_preset: number;
  llm_provider: string | null;
}

export interface Finding {
  id: string;
  scan_id: string;
  suspect_url: string;
  suspect_domain: string;
  title: string;
  image_url: string | null;
  listed_price: number | null;
  listed_currency: string | null;
  price_delta_pct: number | null;
  violation_type: ViolationType;
  risk_score: number;
  confidence: number;
  reasoning: string;
  red_flags_json: string;
  evidence_quotes_json: string;
  olostep_scrape_id: string | null;
  html_hosted_url: string | null;
  markdown_hosted_url: string | null;
  evidence_sha256: string | null;
  captured_at_utc: string | null;
  auth_check_status: "authorized" | "unverified" | "not_checked" | "error";
  auth_check_json: string | null;
  auth_check_sources_json: string | null;
  takedown_status: "pending" | "drafted" | "approved";
  takedown_draft: string | null;
  approved_at_utc: string | null;
}

export interface TraceEvent {
  id?: number;
  scan_id: string;
  step_name: string;
  olostep_endpoint: string | null;
  status: "info" | "running" | "ok" | "retry" | "skip" | "error";
  message: string;
  credits: number;
  latency_ms: number;
  created_at: string;
}

export interface Monitor {
  id: string;
  scan_id: string | null;
  olostep_monitor_id: string | null;
  brand_name: string;
  query: string;
  frequency: string;
  status: string;
  next_run_at: string | null;
  created_at: string;
  raw_json: string | null;
}

/** Events streamed to the browser while a scan runs. */
export type AgentEvent =
  | { type: "scan"; scan: Scan }
  | { type: "trace"; event: TraceEvent }
  | { type: "baseline"; scan: Scan }
  | { type: "finding"; finding: Finding }
  | { type: "done"; scanId: string }
  | { type: "error"; message: string };
