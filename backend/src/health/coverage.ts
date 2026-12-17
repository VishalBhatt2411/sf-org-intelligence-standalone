import { RULES } from "./catalog";
import { FINDING_SECTIONS, type FindingSection } from "./types";

// What an assessment could and could not look at, in words. One definition for the overview screens and the
// downloadable report, so an area is never "clean" in one and "not assessed" in the other.

type SkippedEntry = { ruleKey: string; missing: string[] };

// A check that could not run, named, with the evidence it needed and could not read.
export type SkippedRule = { ruleKey: string; title: string; section: FindingSection | null; missing: string[] };

// How much of an area's checks ran. An area with none is "not assessed", never "healthy".
export type AreaCoverage = { section: FindingSection; rules: number; assessed: number };

const RULE_BY_KEY = new Map(RULES.map((r) => [r.key, r]));

export function describeSkipped(skipped: SkippedEntry[]): SkippedRule[] {
  return skipped.map((s) => {
    // A snapshot can name a rule a later version of the app no longer has; show its key rather than fail.
    const rule = RULE_BY_KEY.get(s.ruleKey);
    return { ruleKey: s.ruleKey, title: rule?.title ?? s.ruleKey, section: rule?.section ?? null, missing: s.missing };
  });
}

// Before the first assessment nothing has run, so no area counts as assessed.
export function coverageByArea(assessed: boolean, skipped: SkippedEntry[]): AreaCoverage[] {
  const skippedKeys = new Set(skipped.map((s) => s.ruleKey));
  return FINDING_SECTIONS.map((section) => {
    const inArea = RULES.filter((r) => r.section === section);
    return { section, rules: inArea.length, assessed: assessed ? inArea.filter((r) => !skippedKeys.has(r.key)).length : 0 };
  });
}

export type AreaCoverageState = "none" | "partial" | "full";

export function coverageState(c: AreaCoverage): AreaCoverageState {
  if (c.rules > 0 && c.assessed === 0) return "none";
  return c.assessed < c.rules ? "partial" : "full";
}
