import { describe, expect, it } from "vitest";
import type { FindingDetail, Overview } from "./healthApi";
import {
  ACTIVE_STATUSES,
  BUCKET_FILTER,
  DEFAULT_FILTERS,
  POSTURE_STYLE,
  SEVERITY_STYLE,
  changeText,
  deltaText,
  describeEvent,
  filtersFrom,
  firstDirection,
  formFromFinding,
  hasChanges,
  areaState,
  hasGraphNode,
  openRiskText,
  pageRange,
  partialText,
  relativeTime,
  remediationParams,
  setupLinkType,
  totalOpen,
  trendDelta,
  triagePatch,
  unassessedAreas,
} from "./healthFormat";

const finding = (over: Partial<FindingDetail> = {}): FindingDetail => ({
  id: "f1",
  connectionId: "c1",
  section: "code",
  ruleKey: "Code.SoqlInLoop",
  ruleVersion: 1,
  kind: "risk",
  componentKey: "k",
  componentType: "Apex Class",
  componentLabel: "Hub",
  title: "t",
  severity: "high",
  confidence: "high",
  score: 10,
  status: "open",
  measured: "",
  expected: "",
  owner: null,
  dueDate: null,
  riskAcceptanceExpiry: null,
  firstDetectedAt: "2026-09-01T00:00:00.000Z",
  lastDetectedAt: "2026-09-02T00:00:00.000Z",
  resolvedAt: null,
  overdue: false,
  riskExpired: false,
  evidence: "",
  explanation: "",
  risk: "",
  impact: "",
  remediation: "",
  validation: "",
  factors: [],
  reference: null,
  lastRunId: "s1",
  notes: null,
  compensatingControl: null,
  falsePositiveReason: null,
  ...over,
});

describe("labels", () => {
  it("names the posture the way the Dashboard always has", () => {
    expect(POSTURE_STYLE.good.label).toBe("Healthy");
    expect(POSTURE_STYLE.warning.label).toBe("Needs attention");
    expect(POSTURE_STYLE.critical.label).toBe("At risk");
  });
  it("names all four severities", () => {
    expect(Object.values(SEVERITY_STYLE).map((s) => s.label)).toEqual(["Critical", "High", "Medium", "Low"]);
  });
});

describe("time and paging", () => {
  it("describes elapsed time", () => {
    const now = new Date("2026-10-08T12:00:00Z");
    expect(relativeTime(null, now)).toBe("never");
    expect(relativeTime("1970-01-01T00:00:00.000Z", now)).toBe("never");
    expect(relativeTime("2026-10-08T11:59:30Z", now)).toBe("just now");
    expect(relativeTime("2026-10-08T11:15:00Z", now)).toBe("45 min ago");
    expect(relativeTime("2026-10-08T07:00:00Z", now)).toBe("5 h ago");
    expect(relativeTime("2026-10-05T12:00:00Z", now)).toBe("3 d ago");
  });
  it("reports page ranges", () => {
    expect(pageRange(0, 25, 0)).toBe("0 findings");
    expect(pageRange(60, 25, 50)).toBe("51–60 of 60");
  });
});

describe("score movement", () => {
  it("compares the last two assessments, and says nothing with fewer", () => {
    expect(trendDelta([{ score: 70 }])).toBeNull();
    expect(trendDelta([{ score: 70 }, { score: 64 }, { score: 75 }])).toBe(11);
  });
  it("words the change", () => {
    expect(deltaText(null)).toBeNull();
    expect(deltaText(0)).toBe("no change since the last assessment");
    expect(deltaText(1)).toBe("up 1 point since the last assessment");
    expect(deltaText(-6)).toBe("down 6 points since the last assessment");
  });
});

describe("counts", () => {
  it("lists open risks worst first, and says so when there are none", () => {
    expect(openRiskText({ critical: 0, high: 2, medium: 0, low: 1 })).toBe("2 high · 1 low");
    expect(openRiskText({ critical: 0, high: 0, medium: 0, low: 0 })).toBe("No open risks");
    expect(totalOpen({ critical: 1, high: 2, medium: 3, low: 4 })).toBe(10);
  });
  it("describes what an assessment changed", () => {
    expect(changeText({ created: 2, refreshed: 9, reopened: 1, resolved: 3 })).toBe("2 new, 1 reopened, 3 resolved");
    expect(changeText({ created: 0, refreshed: 9, reopened: 0, resolved: 0 })).toBe("No change");
  });
});

describe("what the Dashboard groups open in the Findings list", () => {
  it("is one filter per group, covering critical and high, medium and low, and improvements without overlap", () => {
    expect(BUCKET_FILTER.actNow).toEqual({ kind: "risk", severities: ["critical", "high"] });
    expect(BUCKET_FILTER.plan).toEqual({ kind: "risk", severities: ["medium", "low"] });
    expect(BUCKET_FILTER.improve).toEqual({ kind: "improvement" });
    const asked = [...(BUCKET_FILTER.actNow.severities ?? []), ...(BUCKET_FILTER.plan.severities ?? [])];
    expect(new Set(asked).size).toBe(asked.length);
  });
  it("starts the list from the filter it was opened with, on top of the defaults", () => {
    expect(filtersFrom(undefined)).toEqual(DEFAULT_FILTERS);
    const f = filtersFrom(BUCKET_FILTER.actNow);
    expect(f).toMatchObject({ kind: "risk", severities: ["critical", "high"], statuses: ACTIVE_STATUSES });
    expect(filtersFrom(BUCKET_FILTER.improve)).toMatchObject({ kind: "improvement" });
    expect(filtersFrom({ sections: ["access"], search: "x" })).toMatchObject({ sections: ["access"], search: "x", kind: "risk" });
  });
});

describe("areas that were not assessed", () => {
  const coverage = (assessed: number[]): Overview["areaCoverage"] =>
    (["access", "settings", "code", "automation", "capacity"] as const).map((section, i) => ({ section, rules: 4, assessed: assessed[i] }));
  it("is every area before the first assessment, so a quiet area never reads as healthy", () => {
    expect([...unassessedAreas({ assessed: false, areaCoverage: coverage([0, 0, 0, 0, 0]) })]).toHaveLength(5);
  });
  it("is an area none of whose checks ran, not one with a check that could not run", () => {
    expect([...unassessedAreas({ assessed: true, areaCoverage: coverage([3, 0, 4, 1, 0]) })]).toEqual(["settings", "capacity"]);
  });
});

describe("how much of an area was assessed", () => {
  const overview = {
    assessed: true,
    areaCoverage: [
      { section: "access" as const, rules: 5, assessed: 2 },
      { section: "settings" as const, rules: 1, assessed: 0 },
      { section: "code" as const, rules: 8, assessed: 8 },
    ],
    skipped: [
      { ruleKey: "a", title: "A", section: "access" as const, missing: ["Holders of powerful permissions (read live)"] },
      { ruleKey: "b", title: "B", section: "access" as const, missing: ["Holders of powerful permissions (read live)", "User types (read live)"] },
      { ruleKey: "c", title: "C", section: "settings" as const, missing: ["Salesforce Health Check (read live)"] },
    ],
  };
  it("is partial when some checks could not run, and says which evidence was missing once", () => {
    const state = areaState(overview, "access");
    expect(state).toMatchObject({ none: false, partial: true, rules: 5, assessed: 2 });
    expect(state.needs).toEqual(["Holders of powerful permissions (read live)", "User types (read live)"]);
    expect(partialText(state)).toBe("2 of 5 checks ran");
  });
  it("has no status when none of its checks ran", () => {
    expect(areaState(overview, "settings")).toMatchObject({ none: true, partial: false, needs: ["Salesforce Health Check (read live)"] });
  });
  it("is plainly assessed when every check ran", () => {
    const state = areaState(overview, "code");
    expect(state).toMatchObject({ none: false, partial: false, needs: [] });
    expect(partialText(state)).toBe("");
  });
});

describe("a finding's history", () => {
  it("words a status change with the labels people see", () => {
    expect(describeEvent({ field: "status", oldValue: "open", newValue: "false_positive", changedBy: "Sam" })).toBe("Status: Open → False positive (by Sam)");
  });
  it("credits the assessment for changes it made itself", () => {
    expect(describeEvent({ field: "status", oldValue: "resolved", newValue: "open", changedBy: "system" })).toBe("Status: Resolved → Open (by the assessment)");
  });
  it("shows dates as days, empty values as none, and shortens long text", () => {
    expect(describeEvent({ field: "dueDate", oldValue: null, newValue: "2026-12-01T00:00:00.000Z", changedBy: "Sam" })).toBe("Due date: none → 2026-12-01 (by Sam)");
    const long = describeEvent({ field: "notes", oldValue: "", newValue: "x".repeat(200), changedBy: "Sam" });
    expect(long.length).toBeLessThan(110);
    expect(long).toContain("…");
  });
});

describe("component links", () => {
  it("opens a graph component in the Explorer, but not a setting or a limit", () => {
    expect(hasGraphNode("a1b2c3")).toBe(true);
    expect(hasGraphNode("org::setting::passwordPolicy")).toBe(false);
  });
  it("offers Salesforce Setup only for types the server can link to", () => {
    expect(setupLinkType("Apex Class")).toBe("ApexClass");
    expect(setupLinkType("Apex Trigger")).toBe("ApexTrigger");
    expect(setupLinkType("Object")).toBe("SfObject");
    expect(setupLinkType("Flow")).toBeNull();
    expect(setupLinkType("Org setting")).toBeNull();
  });
});

describe("findings list query", () => {
  it("opens on the open risks, most severe first", () => {
    expect(DEFAULT_FILTERS.statuses).toEqual(ACTIVE_STATUSES);
    expect(DEFAULT_FILTERS.kind).toBe("risk");
    expect(remediationParams(DEFAULT_FILTERS)).toEqual({ sort: "severity", direction: "desc", statuses: "open,acknowledged,in_progress", kind: "risk", limit: "25", offset: "0" });
  });
  it("sends only the filters that are set", () => {
    const params = remediationParams({ ...DEFAULT_FILTERS, statuses: [], kind: undefined, sections: ["code", "access"], severities: ["critical"], owner: " Sam ", search: "", overdue: true });
    expect(params).toMatchObject({ sections: "code,access", severities: "critical", owner: "Sam", overdue: "true" });
    expect(params).not.toHaveProperty("statuses");
    expect(params).not.toHaveProperty("kind");
    expect(params).not.toHaveProperty("search");
    expect(params).not.toHaveProperty("expiringRisk");
  });
  it("leaves paging out of an export", () => {
    const params = remediationParams(DEFAULT_FILTERS, { paged: false });
    expect(params).not.toHaveProperty("limit");
    expect(params).not.toHaveProperty("offset");
  });
  it("sorts a column the way people expect on the first click", () => {
    expect(firstDirection("severity")).toBe("desc");
    expect(firstDirection("firstDetectedAt")).toBe("desc");
    expect(firstDirection("title")).toBe("asc");
    expect(firstDirection("dueDate")).toBe("asc");
  });
});

describe("triage patch", () => {
  const now = new Date("2026-10-08T00:00:00Z");

  it("sends nothing when nothing changed", () => {
    const f = finding({ owner: "Sam", dueDate: "2026-11-01T00:00:00.000Z" });
    expect(triagePatch(f, formFromFinding(f), now)).toEqual({ patch: {}, error: null });
  });
  it("sends only the changed fields, clearing text with null", () => {
    const f = finding({ owner: "Sam", notes: "old" });
    const form = { ...formFromFinding(f), status: "in_progress" as const, notes: "  ", dueDate: "2026-12-01" };
    const { patch, error } = triagePatch(f, form, now);
    expect(error).toBeNull();
    expect(patch).toEqual({ status: "in_progress", notes: null, dueDate: "2026-12-01" });
    expect(hasChanges(patch)).toBe(true);
  });
  it("requires a reason for a false positive", () => {
    const f = finding();
    expect(triagePatch(f, { ...formFromFinding(f), status: "false_positive" }, now).error).toMatch(/false positive/);
    const ok = triagePatch(f, { ...formFromFinding(f), status: "false_positive", falsePositiveReason: "Test class" }, now);
    expect(ok.error).toBeNull();
    expect(ok.patch).toEqual({ status: "false_positive", falsePositiveReason: "Test class" });
  });
  it("requires a new risk expiry to be in the future", () => {
    const f = finding();
    expect(triagePatch(f, { ...formFromFinding(f), riskAcceptanceExpiry: "2026-10-01" }, now).error).toMatch(/future/);
    expect(triagePatch(f, { ...formFromFinding(f), riskAcceptanceExpiry: "2027-01-01" }, now).patch).toEqual({ riskAcceptanceExpiry: "2027-01-01" });
  });
  it("does not re-check an unchanged expiry that has since passed", () => {
    const f = finding({ riskAcceptanceExpiry: "2026-09-01T00:00:00.000Z" });
    expect(triagePatch(f, formFromFinding(f), now).error).toBeNull();
  });
  it("rejects text over the limit", () => {
    const f = finding();
    expect(triagePatch(f, { ...formFromFinding(f), owner: "x".repeat(121) }, now).error).toMatch(/too long/);
  });
});
