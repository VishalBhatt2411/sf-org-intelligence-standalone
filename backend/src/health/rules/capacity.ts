import { judge } from "../severity";
import type { FindingCandidate } from "../types";
import { candidate, orgKey, percentFloor, type RuleContext } from "./build";

const mb = (n: number): string => (n >= 1024 ? `${Math.round((n / 1024) * 10) / 10} GB` : `${Math.round(n)} MB`);

export const CAPACITY_WARN = 85;
export const CAPACITY_HIGH = 95;
export const CAPACITY_FULL = 100;

type Spec = { ruleKey: string; limit: string; label: string; what: string; consequence: string; full: "critical" | "high" };

const SPECS: Spec[] = [
  { ruleKey: "Capacity.DataStorage", limit: "DataStorageMB", label: "Data storage", what: "records", consequence: "Creating and editing records fails for every user.", full: "critical" },
  { ruleKey: "Capacity.FileStorage", limit: "FileStorageMB", label: "File storage", what: "files and attachments", consequence: "Files and attachments can no longer be uploaded.", full: "high" },
];

// The limits these rules read. The engine uses the list to tell a complete read of the limits from an empty one.
export const STORAGE_LIMIT_KEYS: readonly string[] = SPECS.map((s) => s.limit);

// Used = max - remaining, from the Salesforce limits resource. A figure the response lacks is simply not assessed.
export function evaluateCapacity(ctx: RuleContext, only: ReadonlySet<string>): FindingCandidate[] {
  const limits = ctx.live?.limits;
  if (!limits?.ok) return [];
  const out: FindingCandidate[] = [];
  for (const spec of SPECS) {
    if (!only.has(spec.ruleKey)) continue;
    const v = limits.value[spec.limit];
    if (!v || v.max <= 0) continue;
    const used = Math.max(0, v.max - v.remaining);
    // Cut, not rounded: "full" means no room is left, not that the figure rounds to 100%.
    const pct = percentFloor(used, v.max);
    if (pct < CAPACITY_WARN) continue;
    // At the limit the failure is happening now; for data it reaches external users too, which is what makes it
    // Critical. Below the limit it is a projection, so it is graded as a pattern, not a fact.
    const full = pct >= CAPACITY_FULL;
    const rubric = full ? { impact: "availability" as const, reach: spec.full === "critical" ? ("external" as const) : ("user" as const), evidence: "confirmed" as const } : pct >= CAPACITY_HIGH ? { impact: "availability" as const, reach: "user" as const, evidence: "confirmed" as const } : { impact: "availability" as const, reach: "user" as const, evidence: "heuristic" as const };
    out.push(
      candidate(spec.ruleKey, {
        componentKey: orgKey("capacity", spec.limit),
        componentType: "Org limit",
        componentLabel: spec.label,
        title: full ? `${spec.label} is full` : `${spec.label} is ${pct}% used`,
        rated: judge(rubric, [{ factor: "Used", value: `${mb(used)} of ${mb(v.max)} (${pct}%)` }]),
        evidence: `${spec.label} used: ${mb(used)} of ${mb(v.max)} (${pct}%), as reported by Salesforce.${full ? ` ${spec.consequence}` : ""}`,
        measured: `${pct}% (${mb(used)} of ${mb(v.max)})`,
        expected: `Below ${CAPACITY_WARN}%`,
        risk: full ? spec.consequence : `At 100% ${spec.consequence.toLowerCase()}`,
        impact: `Every user and integration that writes ${spec.what}.`,
        remediation: `Delete or archive ${spec.what} that are no longer needed (Setup, Storage Usage shows what uses the space), or buy more storage.`,
        validation: "Run the assessment again; usage should fall below the threshold.",
      }),
    );
  }
  return out;
}
