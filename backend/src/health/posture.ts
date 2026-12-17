import { ACTIVE_STATUSES, FINDING_SECTIONS, type FindingKind, type FindingSection, type Severity } from "./types";
import { SEVERITY_POINTS } from "./severity";

// The one calculation behind every score, band and count the app shows. It reads only stored findings, so the
// Dashboard, the Org Health overview, the reports and the trend cannot disagree: they are the same function.
//
// It is deliberately small and explainable:
//   - Only risks count. Improvements (housekeeping, retired features) are listed but never lower the score.
//   - Only active findings count. Resolved, accepted and false-positive findings do not.
//   - Each rule adds its worst finding's points, plus a diminishing amount for more of the same: the tenth
//     identical code finding adds little, but is not free. A rule repeated 100 times cannot hide the other rules.
//   - 100 minus the points, never below zero.
//   - The label follows the score's bands, adjusted by severity: any critical is At risk, any high is at least
//     Needs attention, and without a high or critical the label never goes beyond Needs attention.

export type PostureStatus = "good" | "warning" | "critical";
export const POSTURE_LABEL: Record<PostureStatus, string> = { good: "Healthy", warning: "Needs attention", critical: "At risk" };

export const BAND_GOOD = 80;
export const BAND_WARNING = 55;

export type PostureFinding = {
  section: FindingSection | string;
  ruleKey: string;
  kind: FindingKind | string;
  severity: Severity | string;
  status: string;
};

export type AreaPosture = {
  section: FindingSection;
  status: PostureStatus;
  open: Record<Severity, number>;
  improvements: number;
};

export type Posture = {
  score: number;
  status: PostureStatus;
  label: string;
  // Why the status is what it is, when a rule rather than the number decided it.
  reason: string | null;
  open: Record<Severity, number>;
  // Presentation groups, each one exactly a filter of the findings queue: critical and high risks to act on now,
  // medium and low risks to plan, and improvements (never scored) to tidy.
  buckets: { actNow: number; plan: number; improve: number };
  areas: AreaPosture[];
};

const emptyCounts = (): Record<Severity, number> => ({ critical: 0, high: 0, medium: 0, low: 0 });
const isSeverity = (s: string): s is Severity => s in SEVERITY_POINTS;
const isActive = (status: string): boolean => (ACTIVE_STATUSES as readonly string[]).includes(status);

// A rule's contribution: the heaviest finding in full, then log2 growth for the count, so ×2 findings add half
// again, ×4 add double, and so on.
export function ruleContribution(severities: Severity[]): number {
  if (severities.length === 0) return 0;
  const worst = Math.max(...severities.map((s) => SEVERITY_POINTS[s]));
  return worst * (1 + Math.log2(severities.length) / 2);
}

export function computePosture(findings: PostureFinding[]): Posture {
  const active = findings.filter((f) => isActive(f.status) && isSeverity(f.severity));
  const risks = active.filter((f) => f.kind === "risk");

  const byRule = new Map<string, Severity[]>();
  for (const f of risks) byRule.set(f.ruleKey, [...(byRule.get(f.ruleKey) ?? []), f.severity as Severity]);
  let deducted = 0;
  for (const severities of byRule.values()) deducted += ruleContribution(severities);
  const score = Math.max(0, Math.round(100 - deducted));

  const open = emptyCounts();
  for (const f of risks) open[f.severity as Severity] += 1;

  let status: PostureStatus = score >= BAND_GOOD ? "good" : score >= BAND_WARNING ? "warning" : "critical";
  let reason: string | null = null;
  // The score summarises; severity decides the label. A single confirmed critical issue is "At risk" however
  // many other things are fine, and any open high keeps the org from being "Healthy". In the other direction,
  // medium and low findings alone never make an org "At risk": that label is for real, serious exposure, and
  // a long list of moderate items is "Needs attention", not an emergency.
  if (open.critical > 0) {
    if (status !== "critical") reason = `${open.critical === 1 ? "A critical finding is" : `${open.critical} critical findings are`} open`;
    status = "critical";
  } else if (open.high === 0 && status === "critical") {
    // The number alone would say At risk. Say why it does not, so a low score next to "Needs attention" is explained.
    status = "warning";
    reason = `The score is below ${BAND_WARNING}, but no high or critical risk is open, so this is Needs attention rather than At risk`;
  } else if (open.high > 0 && status === "good") {
    status = "warning";
    reason = `${open.high === 1 ? "A high-severity finding is" : `${open.high} high-severity findings are`} open`;
  }

  const areas: AreaPosture[] = FINDING_SECTIONS.map((section) => {
    const here = risks.filter((f) => f.section === section);
    const counts = emptyCounts();
    for (const f of here) counts[f.severity as Severity] += 1;
    const worst = (["critical", "high", "medium", "low"] as const).find((s) => counts[s] > 0);
    // An area's status is its worst open risk, not a number: three mediums are not a critical.
    const areaStatus: PostureStatus = worst === "critical" ? "critical" : worst === "high" || worst === "medium" ? "warning" : "good";
    return { section, status: areaStatus, open: counts, improvements: active.filter((f) => f.section === section && f.kind === "improvement").length };
  });

  return {
    score,
    status,
    label: POSTURE_LABEL[status],
    reason,
    open,
    buckets: {
      actNow: open.critical + open.high,
      plan: open.medium + open.low,
      improve: active.filter((f) => f.kind === "improvement").length,
    },
    areas,
  };
}
