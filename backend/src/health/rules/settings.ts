import type { FindingCandidate, Severity } from "../types";
import { judgeFixed } from "../severity";
import { candidate, orgKey, type RuleContext } from "./build";

// Salesforce grades each Health Check setting itself, so its grade is the evidence and is mapped, not re-derived.
// Informational and Meets Standard settings are not findings.
const GRADE: Record<string, { severity: Severity; kind: "risk" | "improvement"; label: string } | undefined> = {
  HIGH_RISK: { severity: "high", kind: "risk", label: "High Risk" },
  MEDIUM_RISK: { severity: "medium", kind: "risk", label: "Medium Risk" },
  LOW_RISK: { severity: "low", kind: "improvement", label: "Low Risk" },
};

export function evaluateSettings(ctx: RuleContext): FindingCandidate[] {
  const check = ctx.live?.healthCheck;
  if (!check?.ok) return [];
  const out: FindingCandidate[] = [];
  for (const risk of check.value.risks) {
    const grade = GRADE[risk.riskType];
    if (!grade) continue;
    const group = risk.group ?? "Security settings";
    out.push(
      candidate("Settings.HealthCheck", {
        componentKey: orgKey("healthcheck", group, risk.setting),
        componentType: "Org setting",
        componentLabel: risk.setting,
        title: `${risk.setting} is below Salesforce's recommended setting`,
        rated: judgeFixed(grade.severity, `Salesforce Health Check, graded ${grade.label}`),
        kind: grade.kind,
        evidence: `${group}: ${risk.setting} is ${risk.orgValue ?? "not set"}; the Salesforce baseline is ${risk.standardValue ?? "not stated"}. Salesforce grades this setting ${grade.label}.`,
        measured: risk.orgValue ?? "Not set",
        expected: risk.standardValue ?? "Salesforce baseline",
        risk: "A setting below the baseline weakens the org's protection against account takeover or unauthorised access, to the degree Salesforce's grade indicates.",
        impact: `Applies to ${group.toLowerCase()} across the whole org.`,
        remediation: `Open Setup, then Health Check, and change ${risk.setting} to the baseline value (Fix Risks applies it in one step). If the current value is a deliberate decision, record it on this finding as an accepted risk.`,
        validation: "Run the assessment again; Salesforce's grade for the setting should read Meets Standard.",
      }),
    );
  }
  return out;
}
