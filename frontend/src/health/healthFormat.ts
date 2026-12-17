import { SEVERITY_HEX } from "../severity";
import type { AreaPosture, FindingDetail, FindingEvent, FindingKind, FindingStatus, Overview, PostureStatus, RemediationFilters, SectionKey, Severity, SyncOutcome, TriagePatch } from "./healthApi";

// Pure display helpers for the assessment views: labels, colours, query building and the triage form. No React
// here, so every rule is unit-testable. Nothing in this file decides a severity or a score; that is the server's.

// Status colours follow the Tech Debt dashboard they replace: green, amber, red. Colour is never the only signal:
// a pill or badge always carries text.
export const POSTURE_STYLE: Record<PostureStatus, { label: string; color: string; bg: string; fg: string }> = {
  good: { label: "Healthy", color: "#14854F", bg: "#E8F7EF", fg: "#0B5333" },
  warning: { label: "Needs attention", color: "#EE9A12", bg: "#FFF7E6", fg: "#9E5E0A" },
  critical: { label: "At risk", color: "#D93A3F", bg: "#FCE4E4", fg: "#B82A2F" },
};

export const SEVERITY_STYLE: Record<Severity, { label: string; color: string; bg: string; fg: string }> = {
  critical: { label: "Critical", color: SEVERITY_HEX.critical, bg: "#FCE4E4", fg: "#B82A2F" },
  high: { label: "High", color: SEVERITY_HEX.high, bg: "#FFF1DB", fg: "#9E5E0A" },
  medium: { label: "Medium", color: SEVERITY_HEX.medium, bg: "#FFF7E6", fg: "#8A5A00" },
  low: { label: "Low", color: SEVERITY_HEX.low, bg: "#EEF1F5", fg: "#4A5568" },
};

export const STATUS_LABEL: Record<FindingStatus, string> = {
  open: "Open",
  acknowledged: "Acknowledged",
  in_progress: "In progress",
  risk_accepted: "Risk accepted",
  resolved: "Resolved",
  false_positive: "False positive",
};

export const SECTION_LABEL: Record<SectionKey, string> = {
  access: "Access & Sharing",
  settings: "Org Security Settings",
  code: "Apex, LWC & Visualforce",
  automation: "Automation",
  capacity: "Capacity",
};

export const KIND_LABEL: Record<FindingKind, string> = { risk: "Risks", improvement: "Improvements" };

// Statuses where somebody still has to act; the queue opens on these.
export const ACTIVE_STATUSES: FindingStatus[] = ["open", "acknowledged", "in_progress"];

export function formatDate(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

export function relativeTime(value: string | null, now: Date = new Date()): string {
  if (!value) return "never";
  const then = new Date(value).getTime();
  if (Number.isNaN(then) || then <= 0) return "never";
  const minutes = Math.floor((now.getTime() - then) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.floor(hours / 24)} d ago`;
}

// ---- grouping: every number on the Dashboard is one filter of the Findings list ----

export type FindingsFilter = { severities?: Severity[]; kind?: FindingKind; sections?: SectionKey[]; search?: string; findingId?: string };

export const BUCKET_FILTER: Record<"actNow" | "plan" | "improve", FindingsFilter> = {
  actNow: { kind: "risk", severities: ["critical", "high"] },
  plan: { kind: "risk", severities: ["medium", "low"] },
  improve: { kind: "improvement" },
};

// "2 high · 1 medium", worst first; says so plainly when there is nothing open.
export function openRiskText(open: Record<Severity, number>): string {
  const parts = (["critical", "high", "medium", "low"] as const).filter((s) => open[s] > 0).map((s) => `${open[s]} ${s}`);
  return parts.length > 0 ? parts.join(" · ") : "No open risks";
}

export const totalOpen = (open: Record<Severity, number>): number => open.critical + open.high + open.medium + open.low;

// What changed since the assessment before: one line, or null when this is the first and nothing is known.
export function changeText(sync: SyncOutcome): string {
  const parts: string[] = [];
  if (sync.created > 0) parts.push(`${sync.created} new`);
  if (sync.reopened > 0) parts.push(`${sync.reopened} reopened`);
  if (sync.resolved > 0) parts.push(`${sync.resolved} resolved`);
  return parts.length > 0 ? parts.join(", ") : "No change";
}

// One line under the score: how it moved against the assessment before.
export function trendDelta(points: Array<{ score: number }>): number | null {
  if (points.length < 2) return null;
  return points[points.length - 1].score - points[points.length - 2].score;
}

export function deltaText(delta: number | null): string | null {
  if (delta === null) return null;
  if (delta === 0) return "no change since the last assessment";
  return `${delta > 0 ? "up" : "down"} ${Math.abs(delta)} point${Math.abs(delta) === 1 ? "" : "s"} since the last assessment`;
}

type Coverage = Pick<Overview, "assessed" | "areaCoverage" | "skipped">;

// Areas none of whose checks ran. Before the first assessment that is every area: a quiet area must never read as
// a healthy one when nothing was looked at.
export function unassessedAreas(overview: Pick<Overview, "assessed" | "areaCoverage">): Set<SectionKey> {
  return new Set(overview.areaCoverage.filter((a) => !overview.assessed || (a.rules > 0 && a.assessed === 0)).map((a) => a.section));
}

export type AreaState = {
  rules: number;
  assessed: number;
  // No check ran: the area has no status.
  none: boolean;
  // Some checks ran and some could not: the status covers only the ones that ran.
  partial: boolean;
  // The evidence the checks that could not run were missing.
  needs: string[];
};

export function areaState(overview: Coverage, section: SectionKey): AreaState {
  const cov = overview.areaCoverage.find((a) => a.section === section) ?? { section, rules: 0, assessed: 0 };
  const none = unassessedAreas(overview).has(section);
  const needs = [...new Set(overview.skipped.filter((s) => s.section === section).flatMap((s) => s.missing))];
  return { rules: cov.rules, assessed: cov.assessed, none, partial: !none && cov.assessed < cov.rules, needs };
}

// "3 of 5 checks ran", or an empty string when all of them did.
export const partialText = (state: AreaState): string => (state.partial ? `${state.assessed} of ${state.rules} checks ran` : "");

export const areaOf = (areas: AreaPosture[], section: SectionKey): AreaPosture | undefined => areas.find((a) => a.section === section);

// ---- a finding's history ----

const EVENT_FIELD: Record<string, string> = {
  status: "Status",
  owner: "Owner",
  dueDate: "Due date",
  notes: "Notes",
  compensatingControl: "Compensating control",
  riskAcceptanceExpiry: "Risk acceptance expires",
  falsePositiveReason: "False-positive reason",
};
const SYSTEM_ACTOR = "system";
const EVENT_TEXT_MAX = 60;

// One line of history in words: "Status: Open → False positive", who did it when a person did.
export function describeEvent(e: Pick<FindingEvent, "field" | "oldValue" | "newValue" | "changedBy">): string {
  const show = (value: string | null): string => {
    if (value === null || value === "") return "none";
    if (e.field === "status") return STATUS_LABEL[value as FindingStatus] ?? value;
    if (e.field === "dueDate" || e.field === "riskAcceptanceExpiry") return value.slice(0, 10);
    return value.length > EVENT_TEXT_MAX ? `${value.slice(0, EVENT_TEXT_MAX - 1)}…` : value;
  };
  const by = e.changedBy === SYSTEM_ACTOR ? " (by the assessment)" : ` (by ${e.changedBy})`;
  return `${EVENT_FIELD[e.field] ?? e.field}: ${show(e.oldValue)} → ${show(e.newValue)}${by}`;
}

// ---- component links ----

// A finding about a setting, a permission or an org limit has no node in the graph; its key says so.
export const hasGraphNode = (componentKey: string): boolean => !componentKey.startsWith("org::");

// Salesforce Setup links the server can build for a finding's component, by its display type.
const SETUP_TYPE: Record<string, string> = { "Apex Class": "ApexClass", "Apex Trigger": "ApexTrigger", Object: "SfObject" };
export const setupLinkType = (componentType: string): string | null => SETUP_TYPE[componentType] ?? null;

// ---- the triage form ----

const dayOnly = (iso: string | null): string => (iso ? iso.slice(0, 10) : "");

export type TriageForm = {
  status: FindingStatus;
  owner: string;
  dueDate: string;
  notes: string;
  compensatingControl: string;
  riskAcceptanceExpiry: string;
  falsePositiveReason: string;
};

export const TEXT_LIMITS = { owner: 120, notes: 4000, compensatingControl: 2000, falsePositiveReason: 2000 } as const;

export function formFromFinding(f: FindingDetail): TriageForm {
  return {
    status: f.status,
    owner: f.owner ?? "",
    dueDate: dayOnly(f.dueDate),
    notes: f.notes ?? "",
    compensatingControl: f.compensatingControl ?? "",
    riskAcceptanceExpiry: dayOnly(f.riskAcceptanceExpiry),
    falsePositiveReason: f.falsePositiveReason ?? "",
  };
}

const orNull = (value: string): string | null => (value.trim() === "" ? null : value.trim());

// Only what changed is sent, so a save never overwrites someone else's edit to another field. The same
// rules are enforced again on the server; checking here just gives the answer before the round trip.
export function triagePatch(original: FindingDetail, form: TriageForm, today: Date = new Date()): { patch: TriagePatch; error: string | null } {
  const patch: TriagePatch = {};
  const was = formFromFinding(original);
  if (form.status !== was.status) patch.status = form.status;
  for (const field of ["owner", "notes", "compensatingControl", "falsePositiveReason"] as const) {
    if (form[field].trim() !== was[field].trim()) patch[field] = orNull(form[field]);
    if (form[field].length > TEXT_LIMITS[field]) return { patch: {}, error: `${field} is too long (limit ${TEXT_LIMITS[field]})` };
  }
  if (form.dueDate !== was.dueDate) patch.dueDate = orNull(form.dueDate);
  if (form.riskAcceptanceExpiry !== was.riskAcceptanceExpiry) {
    patch.riskAcceptanceExpiry = orNull(form.riskAcceptanceExpiry);
    if (patch.riskAcceptanceExpiry && new Date(patch.riskAcceptanceExpiry).getTime() <= today.getTime()) {
      return { patch: {}, error: "The risk acceptance must expire in the future" };
    }
  }
  if (form.status === "false_positive" && !orNull(form.falsePositiveReason)) {
    return { patch: {}, error: "Say why this is a false positive" };
  }
  return { patch, error: null };
}

export const hasChanges = (patch: TriagePatch): boolean => Object.keys(patch).length > 0;

// ---- the Findings list query ----

// The direction a column sorts in when first clicked: most severe and most recent first, A–Z and soonest due first.
export const firstDirection = (key: string): "asc" | "desc" => (key === "severity" || key === "score" || key === "firstDetectedAt" || key === "lastDetectedAt" ? "desc" : "asc");

// Opens on the risks that still need action: improvements are a separate view, never mixed into the same list.
export const DEFAULT_FILTERS: RemediationFilters = { statuses: ACTIVE_STATUSES, kind: "risk", sort: "severity", direction: "desc", limit: 25, offset: 0 };

export function filtersFrom(initial: FindingsFilter | undefined): RemediationFilters {
  return {
    ...DEFAULT_FILTERS,
    ...(initial?.kind ? { kind: initial.kind } : {}),
    ...(initial?.severities ? { severities: initial.severities } : {}),
    ...(initial?.sections ? { sections: initial.sections } : {}),
    ...(initial?.search ? { search: initial.search } : {}),
  };
}

// Query parameters for the findings list and its export; empty filters are left out.
export function remediationParams(f: RemediationFilters, options: { paged?: boolean } = {}): Record<string, string> {
  const params: Record<string, string> = { sort: f.sort, direction: f.direction };
  if (f.sections?.length) params.sections = f.sections.join(",");
  if (f.severities?.length) params.severities = f.severities.join(",");
  if (f.statuses?.length) params.statuses = f.statuses.join(",");
  if (f.kind) params.kind = f.kind;
  if (f.owner?.trim()) params.owner = f.owner.trim();
  if (f.search?.trim()) params.search = f.search.trim();
  if (f.overdue) params.overdue = "true";
  if (f.expiringRisk) params.expiringRisk = "true";
  if (options.paged !== false) {
    params.limit = String(f.limit);
    params.offset = String(f.offset);
  }
  return params;
}

export function pageRange(total: number, limit: number, offset: number): string {
  if (total === 0) return "0 findings";
  return `${offset + 1}–${Math.min(total, offset + limit)} of ${total}`;
}
