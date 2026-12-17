import { describe, expect, it } from "vitest";
import { BAND_GOOD, BAND_WARNING, computePosture, ruleContribution, type PostureFinding } from "./posture";
import { SEVERITY_POINTS, judge, judgeFixed, rate, type Evidence, type Impact, type Reach } from "./severity";
import { SEVERITIES } from "./types";

describe("severity rubric", () => {
  const impacts: Impact[] = ["data_exposure", "privilege", "availability", "integrity", "supportability", "maintainability"];
  const reaches: Reach[] = ["external", "user", "internal"];
  const evidences: Evidence[] = ["confirmed", "strong", "heuristic"];

  it("Critical is reachable only through a severe impact that outsiders can reach and that is confirmed", () => {
    for (const impact of impacts) for (const reach of reaches) for (const evidence of evidences) {
      const critical = rate({ impact, reach, evidence }) === "critical";
      const expected = ["data_exposure", "privilege", "availability"].includes(impact) && reach === "external" && evidence === "confirmed";
      expect(critical, `${impact}/${reach}/${evidence}`).toBe(expected);
    }
  });

  it("a heuristic can never be rated above Medium", () => {
    for (const impact of impacts) for (const reach of reaches) expect(["medium", "low"]).toContain(rate({ impact, reach, evidence: "heuristic" }));
  });

  it("housekeeping is Low and retired tooling is at most Medium, whatever the reach", () => {
    for (const reach of reaches) for (const evidence of evidences) {
      expect(rate({ impact: "maintainability", reach, evidence })).toBe("low");
      expect(["medium", "low"]).toContain(rate({ impact: "supportability", reach, evidence }));
    }
  });

  it("the same facts always give the same severity, and more certainty or reach never lowers it", () => {
    const order = ["low", "medium", "high", "critical"];
    const rank = (r: Reach) => ({ internal: 0, user: 1, external: 2 })[r];
    const certainty = (e: Evidence) => ({ heuristic: 0, strong: 1, confirmed: 2 })[e];
    for (const impact of impacts) for (const reach of reaches) for (const evidence of evidences) {
      const here = order.indexOf(rate({ impact, reach, evidence }));
      for (const r2 of reaches) for (const e2 of evidences) {
        if (rank(r2) >= rank(reach) && certainty(e2) >= certainty(evidence)) expect(order.indexOf(rate({ impact, reach: r2, evidence: e2 })), `${impact} ${reach}/${evidence} -> ${r2}/${e2}`).toBeGreaterThanOrEqual(here);
      }
    }
  });

  it("explains itself: the factors name the impact, the reach and the evidence", () => {
    const j = judge({ impact: "data_exposure", reach: "user", evidence: "strong" }, [{ factor: "Holders", value: "12" }]);
    expect(j.factors.map((f) => f.factor)).toEqual(["Impact", "Reach", "Evidence", "Holders"]);
    expect(j).toMatchObject({ severity: "high", confidence: "high", score: SEVERITY_POINTS.high });
    expect(judge({ impact: "data_exposure", reach: "user", evidence: "heuristic" }).confidence).toBe("medium");
  });

  it("a grade Salesforce assigned is mapped, not re-derived, and says so", () => {
    const j = judgeFixed("high", "Salesforce Health Check, graded High Risk");
    expect(j).toMatchObject({ severity: "high", confidence: "high" });
    expect(j.factors[0]).toMatchObject({ factor: "Rated by" });
  });
});

describe("posture", () => {
  const f = (over: Partial<PostureFinding> = {}): PostureFinding => ({ section: "code", ruleKey: "Code.SoqlInLoop", kind: "risk", severity: "medium", status: "open", ...over });
  const many = (n: number, over: Partial<PostureFinding> = {}) => Array.from({ length: n }, () => f(over));

  it("an org with no findings is Healthy at 100", () => {
    expect(computePosture([])).toMatchObject({ score: 100, status: "good", label: "Healthy", buckets: { actNow: 0, plan: 0, improve: 0 } });
  });

  it("improvements never lower the score", () => {
    const p = computePosture(many(500, { kind: "improvement", severity: "low", ruleKey: "Code.HardcodedId" }));
    expect(p.score).toBe(100);
    expect(p.status).toBe("good");
    expect(p.buckets.improve).toBe(500);
  });

  it("only active findings count: resolved, accepted and false-positive ones do not", () => {
    const rows = [f({ severity: "high", status: "resolved" }), f({ severity: "high", status: "risk_accepted" }), f({ severity: "high", status: "false_positive" }), f({ severity: "high", status: "in_progress" })];
    expect(computePosture(rows).open.high).toBe(1);
  });

  it("repeating one problem cannot bury the others: ten times the findings is not ten times the deduction", () => {
    expect(ruleContribution(Array(10).fill("medium"))).toBeLessThan(10 * SEVERITY_POINTS.medium);
    expect(ruleContribution(Array(10).fill("medium"))).toBeGreaterThan(ruleContribution(["medium"]));
    const noisy = computePosture(many(200, { severity: "medium" }));
    const two = computePosture([f({ severity: "medium", ruleKey: "A" }), f({ severity: "medium", ruleKey: "B" })]);
    // 200 findings of one rule costs less than 200 separate problems would, but still registers.
    expect(noisy.score).toBeLessThan(100);
    expect(noisy.score).toBeGreaterThan(0);
    expect(two.score).toBe(100 - 2 * SEVERITY_POINTS.medium);
  });

  it("a single critical finding makes the org At risk however clean the rest is", () => {
    const p = computePosture([f({ severity: "critical", ruleKey: "Access.GuestObjectAccess" })]);
    expect(p.score).toBe(75);
    expect(p.status).toBe("critical");
    expect(p.reason).toMatch(/critical/i);
  });

  it("a single high finding keeps an otherwise clean org from being Healthy", () => {
    const p = computePosture([f({ severity: "high" })]);
    expect(p.score).toBe(90);
    expect(p.score).toBeGreaterThanOrEqual(BAND_GOOD);
    expect(p.status).toBe("warning");
    expect(p.reason).toMatch(/high/i);
  });

  it("a few medium findings leave the org Healthy; many different ones need attention but never make it At risk", () => {
    expect(computePosture([f({ ruleKey: "A" }), f({ ruleKey: "A" }), f({ ruleKey: "B" })]).status).toBe("good");
    const twelve = computePosture(Array.from({ length: 12 }, (_, i) => f({ severity: "medium", ruleKey: `Rule${i}` })));
    // 12 distinct medium problems: the score lands in the lowest band, but with nothing high or critical open the
    // label is Needs attention, not At risk.
    expect(twelve.score).toBeLessThan(BAND_WARNING);
    expect(twelve.status).toBe("warning");
    expect(computePosture(Array.from({ length: 6 }, (_, i) => f({ severity: "medium", ruleKey: `Rule${i}` }))).status).toBe("warning");
  });

  it("says why a score in the lowest band is still Needs attention when nothing high or critical is open", () => {
    const twelve = computePosture(Array.from({ length: 12 }, (_, i) => f({ severity: "medium", ruleKey: `Rule${i}` })));
    expect(twelve.score).toBeLessThan(BAND_WARNING);
    expect(twelve.status).toBe("warning");
    // The number alone would read as At risk; the page needs a reason for the softer label.
    expect(twelve.reason).toMatch(/no high or critical/i);
    // No reason is owed when the score and the label agree.
    expect(computePosture([f({ ruleKey: "A" })]).reason).toBeNull();
  });

  it("several different high findings do make the org At risk, through the score", () => {
    const six = computePosture(Array.from({ length: 6 }, (_, i) => f({ severity: "high", ruleKey: `Rule${i}` })));
    expect(six.score).toBe(40);
    expect(six.status).toBe("critical");
    expect(computePosture(Array.from({ length: 3 }, (_, i) => f({ severity: "high", ruleKey: `Rule${i}` }))).status).toBe("warning");
  });

  it("the score is never below zero", () => {
    const rules = Array.from({ length: 40 }, (_, i) => f({ severity: "critical", ruleKey: `R${i}` }));
    expect(computePosture(rules).score).toBe(0);
  });

  it("splits risks to act on now from risks to plan, and keeps improvements apart", () => {
    const p = computePosture([f({ severity: "critical", ruleKey: "A" }), f({ severity: "high", ruleKey: "B" }), f({ severity: "medium", ruleKey: "C" }), f({ severity: "low", ruleKey: "D" }), f({ kind: "improvement", severity: "medium", ruleKey: "E" })]);
    expect(p.buckets).toEqual({ actNow: 2, plan: 2, improve: 1 });
    // The three groups are the whole active list: nothing is counted twice or left out.
    expect(p.buckets.actNow + p.buckets.plan + p.buckets.improve).toBe(5);
  });

  it("an area's status is its worst open risk, not an average", () => {
    const p = computePosture([f({ section: "access", severity: "medium", ruleKey: "A" }), f({ section: "access", severity: "medium", ruleKey: "B" }), f({ section: "code", severity: "critical", ruleKey: "C" }), f({ section: "settings", severity: "low", ruleKey: "D" })]);
    const area = (s: string) => p.areas.find((a) => a.section === s)!;
    expect(area("access").status).toBe("warning");
    expect(area("code").status).toBe("critical");
    expect(area("settings").status).toBe("good");
    expect(area("capacity").status).toBe("good");
    expect(area("access").open).toEqual({ critical: 0, high: 0, medium: 2, low: 0 });
  });

  it("is a pure function of the findings: the same rows always give the same posture", () => {
    const rows = [f({ severity: "high", ruleKey: "A" }), f({ severity: "medium", ruleKey: "B" }), f({ severity: "medium", ruleKey: "B" })];
    expect(computePosture(rows)).toEqual(computePosture([...rows].reverse()));
  });

  it("ignores a finding with an unknown severity instead of crashing", () => {
    expect(computePosture([f({ severity: "warning" as never })]).score).toBe(100);
  });

  it("knows exactly four severities", () => {
    expect([...SEVERITIES]).toEqual(["critical", "high", "medium", "low"]);
    expect(Object.keys(SEVERITY_POINTS).sort()).toEqual([...SEVERITIES].sort());
  });
});
