import { api } from "../api/client";

// Wire shapes of the assessment API (backend/src/health and backend/src/routes/health.ts). The UI only displays
// what comes back; every severity, score and count is decided on the server, from the same stored findings, so
// the Dashboard and Org Health cannot disagree.

export const SEVERITIES = ["critical", "high", "medium", "low"] as const;
export type Severity = (typeof SEVERITIES)[number];

export const SECTION_KEYS = ["access", "settings", "code", "automation", "capacity"] as const;
export type SectionKey = (typeof SECTION_KEYS)[number];

export const FINDING_STATUSES = ["open", "acknowledged", "in_progress", "risk_accepted", "resolved", "false_positive"] as const;
export type FindingStatus = (typeof FINDING_STATUSES)[number];

// A risk is scored; an improvement is reported and never scored.
export type FindingKind = "risk" | "improvement";
export type Confidence = "low" | "medium" | "high";
export type PostureStatus = "good" | "warning" | "critical";

export type AreaPosture = { section: SectionKey; status: PostureStatus; open: Record<Severity, number>; improvements: number };

export type Posture = {
  score: number;
  status: PostureStatus;
  label: string;
  // Why the status is what it is, when a rule rather than the number decided it.
  reason: string | null;
  open: Record<Severity, number>;
  // Each group is exactly one filter of the Findings list.
  buckets: { actNow: number; plan: number; improve: number };
  areas: AreaPosture[];
};

export type RemediationSummary = {
  total: number;
  active: number;
  byStatus: Record<string, number>;
  activeBySeverity: Record<Severity, number>;
  activeByKind: Record<FindingKind, number>;
  activeBySection: Record<string, number>;
  // Active findings per rule, so an area can show which checks found something and which found nothing.
  activeByRule: Record<string, number>;
  overdue: number;
  unassigned: number;
  riskExpiringSoon: number;
  riskExpired: number;
};

export type SyncOutcome = { created: number; refreshed: number; reopened: number; resolved: number };
export type RequirementState = "ok" | "partial" | "missing";
export type CoverageItem = { requirement: string; label: string; state: RequirementState; note: string | null };
export type Fact = { section: SectionKey; label: string; value: string; detail?: string };
// A check that could not run, named in words, with the evidence it needed and could not read.
export type SkippedRule = { ruleKey: string; title: string; section: SectionKey | null; missing: string[] };
// How many of an area's checks ran. An area with none is "not assessed", never "healthy".
export type AreaCoverage = { section: SectionKey; rules: number; assessed: number };

export type Overview = {
  // False until the first assessment has run.
  assessed: boolean;
  assessedAt: string | null;
  scanAt: string | null;
  posture: Posture;
  sync: SyncOutcome;
  rules: { total: number; assessed: number };
  skipped: SkippedRule[];
  areaCoverage: AreaCoverage[];
  coverage: CoverageItem[];
  facts: Fact[];
  findings: RemediationSummary;
};

export type TrendPoint = { at: string; score: number; status: PostureStatus; actNow: number };

export type RuleInfo = {
  key: string;
  version: number;
  section: SectionKey;
  kind: FindingKind;
  title: string;
  checks: string;
  why: string;
  severity: string;
  requires: string[];
  reference: string | null;
};

export type Methodology = {
  score: { start: number; bands: { healthy: number; needsAttention: number }; points: Record<Severity, number>; rule: string[] };
  severity: Array<{ level: Severity; meaning: string }>;
  // How a severity is derived: the rules, and what each input value means.
  rubric: { steps: string[]; impact: Record<string, string>; reach: Record<string, string>; evidence: Record<string, string> };
  groups: Array<{ key: string; label: string; meaning: string }>;
  sections: Array<{ key: SectionKey; label: string; blurb: string }>;
  // What each kind of evidence is called, so a rule's `requires` can be shown in words.
  requirements: Record<string, string>;
  // What the assessment cannot see.
  limits: string[];
  rules: RuleInfo[];
};

export type FindingRow = {
  id: string;
  section: SectionKey;
  ruleKey: string;
  kind: FindingKind;
  componentKey: string;
  componentType: string;
  componentLabel: string;
  title: string;
  severity: Severity;
  confidence: Confidence;
  score: number;
  status: FindingStatus;
  measured: string;
  expected: string;
  owner: string | null;
  dueDate: string | null;
  riskAcceptanceExpiry: string | null;
  firstDetectedAt: string;
  lastDetectedAt: string;
  resolvedAt: string | null;
  overdue: boolean;
  riskExpired: boolean;
};

export type RemediationPage = { total: number; limit: number; offset: number; rows: FindingRow[] };

// One line of "why this severity": the rubric input and what was found.
export type SeverityFactor = { factor: string; value: string };

export type FindingDetail = FindingRow & {
  connectionId: string;
  ruleVersion: number;
  evidence: string;
  explanation: string;
  risk: string;
  impact: string;
  remediation: string;
  validation: string;
  factors: SeverityFactor[];
  reference: string | null;
  // The scan this finding was last seen in.
  lastRunId: string | null;
  notes: string | null;
  compensatingControl: string | null;
  falsePositiveReason: string | null;
};

export type FindingEvent = { id: string; findingId: string; field: string; oldValue: string | null; newValue: string | null; changedBy: string; changedAt: string };

// Fields a person may change; dates are YYYY-MM-DD or null, text is null to clear.
export type TriagePatch = Partial<{
  status: FindingStatus;
  owner: string | null;
  dueDate: string | null;
  notes: string | null;
  compensatingControl: string | null;
  riskAcceptanceExpiry: string | null;
  falsePositiveReason: string | null;
}>;

export type NavigateTarget = { nodeKey: string; typeKey: string; label: string; fqn: string };

export type RemediationFilters = {
  sections?: SectionKey[];
  severities?: Severity[];
  statuses?: FindingStatus[];
  kind?: FindingKind;
  owner?: string;
  search?: string;
  overdue?: boolean;
  expiringRisk?: boolean;
  sort: string;
  direction: "asc" | "desc";
  limit: number;
  offset: number;
};

export function healthApi(connectionId: string) {
  const base = `/connections/${encodeURIComponent(connectionId)}/health`;
  const finding = (id: string) => `${base}/findings/${encodeURIComponent(id)}`;
  return {
    key: connectionId,
    overview: () => api.get<Overview>(`${base}/overview`).then((r) => r.data),
    trend: () => api.get<{ points: TrendPoint[] }>(`${base}/trend`).then((r) => r.data.points),
    methodology: () => api.get<Methodology>(`${base}/methodology`).then((r) => r.data),
    // Re-reads the org's live settings against the latest scan and brings the findings up to date.
    assess: () => api.post(`${base}/assess`).then((r) => r.data),
    findings: (params: Record<string, string>) => api.get<RemediationPage>(`${base}/findings`, { params }).then((r) => r.data),
    exportCsv: (params: Record<string, string>) => api.get<Blob>(`${base}/remediation/export`, { params, responseType: "blob" }),
    finding: (id: string) => api.get<FindingDetail>(finding(id)).then((r) => r.data),
    related: (id: string) => api.get<{ findings: FindingRow[] }>(`${finding(id)}/related`).then((r) => r.data.findings),
    history: (id: string) => api.get<{ events: FindingEvent[] }>(`${finding(id)}/history`).then((r) => r.data.events),
    navigate: (id: string) => api.get<NavigateTarget>(`${finding(id)}/navigate`).then((r) => r.data),
    triage: (id: string, patch: TriagePatch) => api.patch<FindingDetail>(finding(id), patch).then((r) => r.data),
  };
}

export type HealthApi = ReturnType<typeof healthApi>;
