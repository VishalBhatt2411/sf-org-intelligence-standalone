import { coverageByArea, coverageState, describeSkipped } from "../health/coverage";
import type { Posture } from "../health/posture";
import { SECTION_INFO, type FindingSection } from "../health/types";

// The wording of the downloadable report, apart from the file formats, so it can be tested without a database.
// Coverage comes from the same functions the screens use, so the file never calls an area clean that the screen
// calls "not assessed".

type Skipped = Array<{ ruleKey: string; missing: string[] }>;

// The headline. Before the first assessment there is no score to show: zero findings would read as a perfect 100.
export function postureLine(posture: Pick<Posture, "label" | "score">, assessed: boolean): string {
  return assessed ? `${posture.label} (${posture.score} / 100)` : "Not assessed yet";
}

// What to print when the findings list is empty: "none found" only counts if the assessment actually ran.
export function emptyFindingsNote(assessed: boolean): string {
  return assessed ? "No findings need attention." : "Nothing to show: the org has not been assessed yet.";
}

export const sectionLabel = (key: string): string => SECTION_INFO[key as FindingSection]?.label ?? key;

// One line per area. An area none of whose checks ran says so instead of showing zero findings, and one only
// partly assessed says how many of its checks ran.
export function areaLines(posture: Pick<Posture, "areas">, assessed: boolean, skipped: Skipped): Array<{ label: string; text: string }> {
  const coverage = coverageByArea(assessed, skipped);
  return posture.areas.map((a) => {
    const c = coverage.find((x) => x.section === a.section) ?? { section: a.section, rules: 0, assessed: 0 };
    const state = coverageState(c);
    const open = `${a.open.critical} critical, ${a.open.high} high, ${a.open.medium} medium, ${a.open.low} low`;
    const text = state === "none" ? "Not assessed" : state === "partial" ? `${open} (only ${c.assessed} of ${c.rules} checks ran)` : open;
    return { label: sectionLabel(a.section), text };
  });
}

// What the assessment could not look at, one line each; the first line says how much of it ran.
export function coverageNotes(snapshot: { rules: { total: number; assessed: number }; skipped: Skipped } | null): string[] {
  if (!snapshot) return ["Not assessed yet."];
  const lines = [`${snapshot.rules.assessed} of ${snapshot.rules.total} checks ran.`];
  for (const s of describeSkipped(snapshot.skipped)) lines.push(`Not assessed: ${s.title} (needs ${s.missing.join(", ")}).`);
  return lines;
}
