import { describe, expect, it } from "vitest";
import { AssessmentService } from "./assessmentService";
import { apexClass, liveOf, scanOf } from "./assessmentTestKit";
import { InMemoryFindingRepository } from "./findings/inMemoryFindingRepository";
import type { OrgSource } from "./orgSource";
import { InMemoryPostureStore } from "./postureStore";

const CONNECTION = "conn-1";
const loopInTrigger = { name: "AccountTrigger", objectName: "Account", body: "trigger AccountTrigger on Account (before insert) { for (Account a : Trigger.new) { Contact c = [SELECT Id FROM Contact LIMIT 1]; } }" };
const live = liveOf();
const source: OrgSource = {
  healthCheck: async () => (live.healthCheck.ok ? live.healthCheck.value : Promise.reject(new Error("denied"))),
  privilegedGrants: async () => ({ grants: [], truncated: false }),
  userCounts: async () => (live.userCounts.ok ? live.userCounts.value : Promise.reject(new Error("denied"))),
  limits: async () => (live.limits.ok ? live.limits.value : Promise.reject(new Error("denied"))),
};

function serviceAt(clock: { now: Date }) {
  return new AssessmentService({
    findings: new InMemoryFindingRepository(),
    store: new InMemoryPostureStore(),
    loadScan: async () => scanOf({ triggers: [loopInTrigger], classes: [apexClass("Quiet", "public with sharing class Quiet { }")] }),
    sourceFor: async () => source,
    findNodes: async () => [],
    now: () => clock.now,
  });
}

// What a risk acceptance means for the numbers: while it lasts the finding is set aside; after its expiry the
// finding counts again everywhere at once, with no need for another assessment or for anyone to notice.
describe("an accepted risk whose acceptance has expired", () => {
  it("counts in the score, the Dashboard groups and the queue again, and says why in its history", async () => {
    const clock = { now: new Date("2026-12-17T12:00:00Z") };
    const service = serviceAt(clock);
    await service.assess(CONNECTION);

    const start = await service.overview(CONNECTION);
    expect(start.posture.buckets.actNow).toBe(1);
    const finding = (await service.listFindings(CONNECTION, { statuses: "open", kind: "risk" })).rows[0];

    await service.triage(CONNECTION, finding.id, { status: "risk_accepted", compensatingControl: "Batch size capped at 50", riskAcceptanceExpiry: "2027-01-31" }, "Sam");
    const accepted = await service.overview(CONNECTION);
    expect(accepted.posture.buckets.actNow).toBe(0);
    expect(accepted.posture.score).toBeGreaterThan(start.posture.score);

    // Still accepted the day before it lapses.
    clock.now = new Date("2027-01-30T12:00:00Z");
    expect((await service.overview(CONNECTION)).posture.buckets.actNow).toBe(0);

    // After the expiry the risk is back, in the score and in the default queue.
    clock.now = new Date("2027-02-01T12:00:00Z");
    const lapsed = await service.overview(CONNECTION);
    expect(lapsed.posture.buckets.actNow).toBe(1);
    expect(lapsed.posture.score).toBe(start.posture.score);
    const queue = await service.listFindings(CONNECTION, { statuses: "open,acknowledged,in_progress", kind: "risk" });
    expect(queue.rows.map((r) => r.id)).toContain(finding.id);

    const reopened = await service.finding(CONNECTION, finding.id);
    expect(reopened).toMatchObject({ status: "open", riskAcceptanceExpiry: null, riskExpired: false, compensatingControl: "Batch size capped at 50" });
    const history = await service.history(CONNECTION, finding.id);
    expect(history.filter((e) => e.changedBy === "system").map((e) => `${e.field}: ${e.oldValue ?? "none"} -> ${e.newValue ?? "none"}`)).toEqual(
      expect.arrayContaining(["status: risk_accepted -> open", expect.stringMatching(/^riskAcceptanceExpiry: 2027-01-31T.* -> none$/)]),
    );
  });

  it("is reopened once even when several screens ask at the same moment", async () => {
    const clock = { now: new Date("2026-12-17T12:00:00Z") };
    const service = serviceAt(clock);
    await service.assess(CONNECTION);
    const finding = (await service.listFindings(CONNECTION, { statuses: "open", kind: "risk" })).rows[0];
    await service.triage(CONNECTION, finding.id, { status: "risk_accepted", riskAcceptanceExpiry: "2027-01-31" }, "Sam");

    clock.now = new Date("2027-02-01T12:00:00Z");
    await Promise.all([service.overview(CONNECTION), service.overview(CONNECTION), service.listFindings(CONNECTION, {}), service.remediationSummary(CONNECTION)]);
    const reopenings = (await service.history(CONNECTION, finding.id)).filter((e) => e.changedBy === "system" && e.field === "status");
    expect(reopenings).toHaveLength(1);
  });
});
