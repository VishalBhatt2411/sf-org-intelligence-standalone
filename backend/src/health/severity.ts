import type { FindingConfidence, Severity, SeverityFactor } from "./types";

// The one place a severity is decided. A rule never picks a label; it states three facts and the table below
// rates them, so two rules with the same facts always get the same severity, and a Critical can only appear
// when something outsiders can reach is confirmed, not merely suspected.

// What goes wrong if the condition is real.
//   data_exposure  records or metadata readable by someone who should not read them
//   privilege      someone can do or grant more than intended
//   availability   the org (or part of it) stops working
//   integrity      data or behaviour becomes wrong or unreliable
//   supportability it relies on tooling Salesforce no longer supports or fixes
//   maintainability the org is harder to change safely; nothing is broken today
export type Impact = "data_exposure" | "privilege" | "availability" | "integrity" | "supportability" | "maintainability";

// Who can trigger it.
//   external   people outside the company (guests, community or partner users, the internet)
//   user       any signed-in user, by using the product normally
//   internal   administrators or developers, through their own actions or privileges
export type Reach = "external" | "user" | "internal";

// How sure the detection is.
//   confirmed  read directly from Salesforce (a setting value, a permission, a measured number)
//   strong     the condition is precisely identified, but whether it does harm depends on context the assessment
//              cannot see (a method parameter concatenated into a query; a permission held by a handful of users)
//   heuristic  a pattern that usually, but not always, means the problem
export type Evidence = "confirmed" | "strong" | "heuristic";

export type Rubric = { impact: Impact; reach: Reach; evidence: Evidence };

const SEVERE: readonly Impact[] = ["data_exposure", "privilege", "availability"];

export function rate({ impact, reach, evidence }: Rubric): Severity {
  const severe = SEVERE.includes(impact);
  if (impact === "maintainability") return "low";
  if (impact === "supportability") return evidence === "confirmed" ? "medium" : "low";
  if (severe) {
    // The only road to Critical: a confirmed, high-impact condition that people outside the company can reach.
    if (reach === "external" && evidence === "confirmed") return "critical";
    if (evidence === "heuristic") return "medium";
    // Confirmed or strongly matched, and reachable by outsiders or ordinary users.
    if (reach === "external" || reach === "user") return "high";
    // Internal reach: a confirmed privilege or availability problem is still high; a structural match is medium.
    return evidence === "confirmed" ? "high" : "medium";
  }
  // integrity
  if (evidence === "heuristic") return "low";
  return reach === "internal" ? "low" : "medium";
}

const IMPACT_TEXT: Record<Impact, string> = {
  data_exposure: "Data or metadata could be read by someone who should not see it",
  privilege: "Someone can do or grant more than intended",
  availability: "Part of the org can stop working",
  integrity: "Data or behaviour can become wrong or unreliable",
  supportability: "Relies on tooling Salesforce no longer supports or fixes",
  maintainability: "Harder to change safely; nothing is broken today",
};
const REACH_TEXT: Record<Reach, string> = {
  external: "People outside the company can reach it",
  user: "Any signed-in user can trigger it by normal use",
  internal: "Only administrators or developers can trigger it",
};
const EVIDENCE_TEXT: Record<Evidence, string> = {
  confirmed: "Read directly from Salesforce",
  strong: "Precisely identified, but whether it is a problem depends on context the assessment cannot see",
  heuristic: "A pattern that usually, but not always, indicates the problem",
};

// The rubric in words, for the Methodology view. It lives beside rate() so the two are changed together.
export const LEVELS: Array<{ level: Severity; meaning: string }> = [
  { level: "critical", meaning: "A confirmed, high-impact problem that people outside the company can reach. Needs action now." },
  { level: "high", meaning: "A confirmed or precisely matched problem with serious impact that any user, or a compromised account, can reach. Plan to fix soon." },
  { level: "medium", meaning: "A pattern that usually indicates a problem, or a confirmed problem with limited reach. Review and schedule." },
  { level: "low", meaning: "Housekeeping. Nothing is broken or exposed today." },
];

export const RUBRIC_STEPS: string[] = [
  "Maintainability concerns are Low: nothing is broken or exposed.",
  "Reliance on tooling Salesforce no longer supports is Medium when the org is confirmed to use it, otherwise Low.",
  "Data exposure, privilege and availability problems: Critical needs the problem to be confirmed in the org and reachable by people outside the company, and nothing less. A pattern that only usually means a problem is at most Medium. A confirmed or precisely matched problem that outsiders or any signed-in user can reach is High; one only administrators or developers can reach is High if confirmed in the org and Medium if only precisely identified.",
  "Data-integrity problems are Medium when confirmed or precisely matched and any signed-in user can trigger them, and Low when only administrators can or the match is a pattern.",
];

export const RUBRIC_VOCABULARY = { impact: IMPACT_TEXT, reach: REACH_TEXT, evidence: EVIDENCE_TEXT };

export const CONFIDENCE_OF: Record<Evidence, FindingConfidence> = { confirmed: "high", strong: "high", heuristic: "medium" };

// Severity points a finding adds to the posture score when it is a risk; improvements add none.
export const SEVERITY_POINTS: Record<Severity, number> = { critical: 25, high: 10, medium: 4, low: 1 };

// The rubric inputs as the lines shown under "Why this severity".
export function factorsOf(r: Rubric, extra: SeverityFactor[] = []): SeverityFactor[] {
  return [
    { factor: "Impact", value: IMPACT_TEXT[r.impact] },
    { factor: "Reach", value: REACH_TEXT[r.reach] },
    { factor: "Evidence", value: EVIDENCE_TEXT[r.evidence] },
    ...extra,
  ];
}

export type Rated = { severity: Severity; confidence: FindingConfidence; score: number; factors: SeverityFactor[] };

export function judge(r: Rubric, extra: SeverityFactor[] = []): Rated {
  const severity = rate(r);
  return { severity, confidence: CONFIDENCE_OF[r.evidence], score: SEVERITY_POINTS[severity], factors: factorsOf(r, extra) };
}

// For a condition Salesforce itself already grades (Health Check): its level is the evidence, so it is
// mapped rather than re-derived. Never Critical: a baseline deviation alone is not proof of exposure.
export function judgeFixed(severity: Severity, why: string): Rated {
  return { severity, confidence: "high", score: SEVERITY_POINTS[severity], factors: [{ factor: "Rated by", value: why }] };
}
