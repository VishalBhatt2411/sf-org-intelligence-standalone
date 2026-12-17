import { describe, expect, it } from "vitest";
import { RULES } from "../health/catalog";
import type { Posture } from "../health/posture";
import { areaLines, coverageNotes, emptyFindingsNote, postureLine } from "./reportText";

const area = (section: Posture["areas"][number]["section"], open = { critical: 0, high: 0, medium: 0, low: 0 }): Posture["areas"][number] => ({ section, status: "good", open, improvements: 0 });
const posture = { areas: [area("access"), area("settings"), area("code", { critical: 0, high: 1, medium: 2, low: 0 }), area("automation"), area("capacity")] };

// Every rule of one area, so the area can be made wholly or partly skipped.
const keysOf = (section: string) => RULES.filter((r) => r.section === section).map((r) => r.key);

describe("area lines", () => {
  it("never calls an area clean when none of its checks ran", () => {
    const skipped = keysOf("settings").map((ruleKey) => ({ ruleKey, missing: ["Salesforce Health Check (read live)"] }));
    const lines = areaLines(posture, true, skipped);
    expect(lines.find((l) => l.label === "Org Security Settings")?.text).toBe("Not assessed");
    expect(lines.find((l) => l.label === "Automation")?.text).toBe("0 critical, 0 high, 0 medium, 0 low");
  });
  it("says how many checks ran when only some did", () => {
    const first = keysOf("code")[0];
    const text = areaLines(posture, true, [{ ruleKey: first, missing: ["x"] }]).find((l) => l.label === "Apex, LWC & Visualforce")?.text;
    expect(text).toContain("0 critical, 1 high, 2 medium, 0 low");
    expect(text).toMatch(/only \d+ of \d+ checks ran/);
  });
  it("says nothing was assessed for every area before the first assessment", () => {
    expect(areaLines(posture, false, []).every((l) => l.text === "Not assessed")).toBe(true);
  });
});

describe("coverage notes", () => {
  it("says it has not been assessed when there is no assessment", () => {
    expect(coverageNotes(null)).toEqual(["Not assessed yet."]);
  });
  it("lists each check that could not run, in words, with what it needed", () => {
    const notes = coverageNotes({ rules: { total: 28, assessed: 27 }, skipped: [{ ruleKey: "Capacity.DataStorage", missing: ["Org limits (read live)"] }] });
    expect(notes[0]).toBe("27 of 28 checks ran.");
    expect(notes[1]).toMatch(/^Not assessed: .+ \(needs Org limits \(read live\)\)\.$/);
    expect(notes[1]).not.toContain("Capacity.DataStorage");
  });
});

describe("headline and empty list", () => {
  it("shows the status and score once assessed", () => {
    expect(postureLine({ label: "Needs attention", score: 72 }, true)).toBe("Needs attention (72 / 100)");
  });
  it("shows no score before the first assessment, since no findings would read as a perfect 100", () => {
    expect(postureLine({ label: "Healthy", score: 100 }, false)).toBe("Not assessed yet");
  });
  it("only says nothing needs attention when the assessment ran", () => {
    expect(emptyFindingsNote(true)).toBe("No findings need attention.");
    expect(emptyFindingsNote(false)).toMatch(/not been assessed/);
  });
});
