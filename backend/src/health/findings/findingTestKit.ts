import type { FindingCandidate } from "../types";

// Candidate builder for the findings tests. Nothing in production imports this.
export const candidate = (over: Partial<FindingCandidate> = {}): FindingCandidate => ({
  section: "code",
  ruleKey: "Code.SoqlInLoop",
  ruleVersion: 1,
  kind: "risk",
  componentKey: "k1",
  componentType: "Apex Class",
  componentLabel: "Billing",
  title: "Billing queries inside a loop",
  severity: "medium",
  confidence: "medium",
  score: 4,
  evidence: "Billing queries inside a loop.",
  measured: "1 occurrence",
  expected: "None inside a loop",
  explanation: "why",
  risk: "risk",
  impact: "impact",
  remediation: "split it",
  validation: "re-run",
  factors: [],
  reference: null,
  ...over,
});
