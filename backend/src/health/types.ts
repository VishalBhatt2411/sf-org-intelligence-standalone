// Shared vocabulary of the assessment: what a finding is, how it is classified, and what the dashboard and
// the Org Health tab both read. Every number a person sees is derived from stored findings, never computed
// separately per screen, so the two screens cannot disagree.

// Severity says how bad the condition is if it is real; it is assigned by the rubric in severity.ts, never by a
// weighted score. Critical is reserved for a confirmed, high-impact condition that outsiders could reach.
export const SEVERITIES = ["critical", "high", "medium", "low"] as const;
export type Severity = (typeof SEVERITIES)[number];

// risk: a condition that can expose data, escalate privilege or stop the org working. These drive the posture
// score. improvement: housekeeping and best practice; reported, never scored.
export type FindingKind = "risk" | "improvement";
export const FINDING_KINDS: readonly FindingKind[] = ["risk", "improvement"];

// The areas of the assessment, stored in the finding's `section` column.
export const FINDING_SECTIONS = ["access", "settings", "code", "automation", "capacity"] as const;
export type FindingSection = (typeof FINDING_SECTIONS)[number];

export const SECTION_INFO: Record<FindingSection, { label: string; blurb: string }> = {
  access: { label: "Access & Sharing", blurb: "Who holds powerful permissions, guest and external exposure, and record sharing defaults." },
  settings: { label: "Org Security Settings", blurb: "Password, session, network and identity settings, judged against Salesforce's own Health Check baseline." },
  code: { label: "Apex, LWC & Visualforce", blurb: "Security flaws and governor-limit failures in custom code." },
  automation: { label: "Automation", blurb: "Flows and legacy automation: reliability, execution context and supported tooling." },
  capacity: { label: "Capacity", blurb: "Storage and platform limits that stop the org working when they run out." },
};

export const SECTION_KEYS = ["overview", ...FINDING_SECTIONS] as const;
export type SectionKey = (typeof SECTION_KEYS)[number];

export const isSectionKey = (v: unknown): v is SectionKey => typeof v === "string" && (SECTION_KEYS as readonly string[]).includes(v);
export const isFindingSection = (v: unknown): v is FindingSection => typeof v === "string" && (FINDING_SECTIONS as readonly string[]).includes(v);
export const isSeverity = (v: unknown): v is Severity => typeof v === "string" && (SEVERITIES as readonly string[]).includes(v);
export const isFindingKind = (v: unknown): v is FindingKind => v === "risk" || v === "improvement";

export type FindingConfidence = "low" | "medium" | "high";

// One line of "why this severity": the rubric inputs behind the label, shown with the finding.
export type SeverityFactor = { factor: string; value: string };

// What a rule proposes; the sync turns these into stored findings.
export type FindingCandidate = {
  section: FindingSection;
  ruleKey: string;
  ruleVersion: number;
  kind: FindingKind;
  // A graph node key when the component is in the graph (so it can be opened in the Explorer), otherwise an
  // "org:" key naming the setting or component.
  componentKey: string;
  componentType: string;
  componentLabel: string;
  title: string;
  severity: Severity;
  confidence: FindingConfidence;
  // Severity points (see posture.ts); stored for sorting.
  score: number;
  evidence: string;
  measured: string;
  expected: string;
  explanation: string;
  risk: string;
  impact: string;
  remediation: string;
  validation: string;
  factors: SeverityFactor[];
  // Where Salesforce documents the guidance this rule rests on.
  reference: string | null;
};

export const FINDING_STATUSES = ["open", "acknowledged", "in_progress", "risk_accepted", "resolved", "false_positive"] as const;
export type FindingStatus = (typeof FINDING_STATUSES)[number];
export const isFindingStatus = (v: unknown): v is FindingStatus => typeof v === "string" && (FINDING_STATUSES as readonly string[]).includes(v);

const RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 };
// 0 is the most severe, so an ascending sort lists the worst first.
export const severityRank = (s: Severity): number => RANK[s];
export const worstOf = (...all: Severity[]): Severity | null => all.reduce<Severity | null>((a, b) => (a === null || RANK[b] < RANK[a] ? b : a), null);

// Statuses where the finding still needs someone's attention.
export const ACTIVE_STATUSES: readonly FindingStatus[] = ["open", "acknowledged", "in_progress"];
