import { ruleOf } from "../catalog";
import type { LiveEvidence } from "../orgSource";
import type { ScanEvidence } from "../scanEvidence";
import type { Rated } from "../severity";
import type { FindingCandidate } from "../types";

// What every rule receives. Either side may be missing; a rule whose evidence is missing is skipped by the
// engine before it runs, so rules may assume what they declared in `requires`.
export type RuleContext = { scan: ScanEvidence | null; live: LiveEvidence | null; now: Date };

export type CandidateInput = {
  componentKey: string;
  componentType: string;
  componentLabel: string;
  title: string;
  rated: Rated;
  evidence: string;
  measured: string;
  expected: string;
  risk: string;
  impact: string;
  remediation: string;
  validation: string;
  // Defaults to the rule's own "why it matters".
  explanation?: string;
  // A rule may report some of its findings as improvements (Health Check's Low Risk grade).
  kind?: FindingCandidate["kind"];
};

// A candidate with the rule's section, kind, version and reference filled in from the catalog, so a rule states
// only what is specific to the finding.
export function candidate(ruleKey: string, input: CandidateInput): FindingCandidate {
  const rule = ruleOf(ruleKey);
  const { rated, explanation, kind, ...rest } = input;
  return {
    section: rule.section,
    ruleKey: rule.key,
    ruleVersion: rule.version,
    kind: kind ?? rule.kind,
    ...rest,
    severity: rated.severity,
    confidence: rated.confidence,
    score: rated.score,
    explanation: explanation ?? rule.why,
    factors: rated.factors,
    reference: rule.reference,
  };
}

// Key for a component that is not a graph node (a setting, a permission, an aggregate).
export const orgKey = (...parts: string[]): string => `org::${parts.join("::")}`;

export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

export const listOf = (items: string[], max = 8): string => (items.length <= max ? items.join(", ") : `${items.slice(0, max).join(", ")} and ${items.length - max} more`);

export const percent = (part: number, whole: number): number => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);

// The same figure cut to one decimal instead of rounded. Used where a threshold decides the outcome: 99.96% rounds to
// 100.0%, which would read as "full" for a store that still has room, while cut it stays 99.9%.
export const percentFloor = (part: number, whole: number): number => (whole > 0 ? Math.floor((part * 1000) / whole) / 10 : 0);
