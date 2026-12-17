import "express-async-errors";
import express, { type ErrorRequestHandler } from "express";
import type { AddressInfo } from "net";
import type { Server } from "http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AssessmentService } from "../health/assessmentService";
import { apexClass, liveOf, scanOf, unreadable } from "../health/assessmentTestKit";
import { InMemoryFindingRepository } from "../health/findings/inMemoryFindingRepository";
import { okOutcome, type OrgSource } from "../health/orgSource";
import { InMemoryPostureStore } from "../health/postureStore";
import { nodeKeyFor } from "../graph/keys";
import { createHealthRouter } from "./health";

const CONNECTION = "conn-1";

// An org with one real problem in code (a query in a loop in a trigger), one in settings (Health Check) and a
// powerful permission held by too many people; everything else is clean.
const trigger = { name: "AccountTrigger", objectName: "Account", body: "trigger AccountTrigger on Account (before insert) { for (Account a : Trigger.new) { Contact c = [SELECT Id FROM Contact LIMIT 1]; } }" };
const scan = scanOf({ triggers: [trigger], classes: [apexClass("Quiet", "public with sharing class Quiet { }")] });

let live = liveOf({
  healthCheck: okOutcome({ score: 70, risks: [{ setting: "Minimum password length", group: "Password Policies", riskType: "HIGH_RISK", orgValue: "5", standardValue: "8" }] }),
});

const source: OrgSource = {
  healthCheck: async () => (live.healthCheck.ok ? live.healthCheck.value : Promise.reject(new Error("denied"))),
  privilegedGrants: async () => (live.privileged.ok ? live.privileged.value : Promise.reject(new Error("denied"))),
  userCounts: async () => (live.userCounts.ok ? live.userCounts.value : Promise.reject(new Error("denied"))),
  limits: async () => (live.limits.ok ? live.limits.value : Promise.reject(new Error("denied"))),
};

let server: Server;
let base: string;
let authedConnection: string | undefined = CONNECTION;

beforeAll(async () => {
  const service = new AssessmentService({
    findings: new InMemoryFindingRepository(),
    store: new InMemoryPostureStore(),
    loadScan: async () => scan,
    sourceFor: async () => source,
    findNodes: async (_c, keys) => keys.filter((k) => k === nodeKeyFor("ApexTrigger", null, "AccountTrigger")).map((k) => ({ nodeKey: k, typeKey: "ApexTrigger", label: "AccountTrigger", fqn: "AccountTrigger", namespace: null, parentKey: null, attributes: {}, checksum: "x" })),
    now: () => new Date("2026-12-17T12:00:00Z"),
  });

  const app = express();
  app.use(express.json());
  // Stands in for requireAuth: the session belongs to one connection.
  app.use((req, _res, next) => {
    (req as unknown as { auth?: { organizationId: string; connectionId: string } }).auth = authedConnection ? { organizationId: "org-1", connectionId: authedConnection } : undefined;
    next();
  });
  app.use("/connections/:connectionId/health", createHealthRouter({ service }));
  const failures: ErrorRequestHandler = (_err, _req, res, _next) => {
    res.status(500).json({ error: "Internal server error" });
  };
  app.use(failures);

  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/connections/${CONNECTION}/health`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

async function call(method: string, path: string, body?: unknown, root = base) {
  const response = await fetch(`${root}${path}`, { method, headers: body === undefined ? {} : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const type = response.headers.get("content-type") ?? "";
  return { status: response.status, headers: response.headers, body: type.includes("json") ? ((await response.json()) as any) : await response.text() };
}
const get = (path: string, root = base) => call("GET", path, undefined, root);

describe("health routes", () => {
  it("reports an org that has not been assessed yet without inventing a score", async () => {
    const overview = await get("/overview");
    expect(overview.status).toBe(200);
    expect(overview.body).toMatchObject({ assessed: false, assessedAt: null });
    expect(overview.body.posture.buckets).toEqual({ actNow: 0, plan: 0, improve: 0 });
    expect((await get("/trend")).body.points).toEqual([]);
  });

  it("serves the methodology: every rule, the rubric and the score formula", async () => {
    const m = await get("/methodology");
    expect(m.status).toBe(200);
    expect(m.body.rules.length).toBeGreaterThan(20);
    expect(m.body.severity.map((s: { level: string }) => s.level)).toEqual(["critical", "high", "medium", "low"]);
    expect(m.body.score.start).toBe(100);
    expect(m.body.sections.map((s: { key: string }) => s.key)).toEqual(expect.arrayContaining(["access", "settings", "code", "automation", "capacity"]));
    expect(m.body.rubric.steps.length).toBeGreaterThan(2);
    expect(m.body.limits.length).toBeGreaterThan(2);
    expect(Object.keys(m.body.rubric)).toEqual(expect.arrayContaining(["impact", "reach", "evidence"]));
    // The groups the Dashboard shows, and a name for every kind of evidence a rule can require.
    expect(m.body.groups.map((g: { key: string }) => g.key)).toEqual(["actNow", "plan", "improve"]);
    for (const rule of m.body.rules as Array<{ requires: string[] }>) for (const need of rule.requires) expect(m.body.requirements[need]).toBeTruthy();
  });

  it("assesses: stores findings, a posture and a trend point", async () => {
    const assessed = await call("POST", "/assess");
    expect(assessed.status).toBe(200);
    expect(assessed.body.sync.created).toBeGreaterThanOrEqual(2);
    expect(assessed.body.rules.assessed).toBeGreaterThan(0);

    const overview = (await get("/overview")).body;
    expect(overview.assessed).toBe(true);
    // The Health Check High and the trigger's query-in-loop are both High risks, so the status is capped.
    expect(overview.posture.open.high).toBe(2);
    expect(overview.posture.status).not.toBe("good");
    expect(overview.posture.buckets.actNow).toBe(2);
    // What could not run is named in words, and each area says how many of its checks ran.
    for (const s of overview.skipped as Array<{ ruleKey: string; title: string; missing: string[] }>) expect(s.title).not.toBe(s.ruleKey);
    expect(overview.areaCoverage.map((a: { section: string }) => a.section)).toEqual(["access", "settings", "code", "automation", "capacity"]);
    for (const a of overview.areaCoverage as Array<{ rules: number; assessed: number }>) expect(a.assessed).toBeLessThanOrEqual(a.rules);
    expect(overview.findings.active).toBe(Object.values(overview.findings.activeBySeverity as Record<string, number>).reduce((a, b) => a + b, 0));
    expect((await get("/trend")).body.points).toHaveLength(1);
  });

  it("the posture, the findings summary and the queue all agree", async () => {
    const overview = (await get("/overview")).body;
    const queue = (await get("/remediation?statuses=open,acknowledged,in_progress&kind=risk&limit=100")).body;
    expect(queue.total).toBe(overview.posture.open.critical + overview.posture.open.high + overview.posture.open.medium + overview.posture.open.low);
    const summary = (await get("/remediation/summary")).body;
    expect(summary.activeBySeverity.high).toBe(overview.posture.open.high);
  });

  it("lists, opens and triages a finding; accepting a risk moves the posture at once", async () => {
    const before = (await get("/overview")).body.posture;
    const list = await get("/findings?section=code");
    expect(list.status).toBe(200);
    const row = list.body.rows[0];
    expect(row).toMatchObject({ ruleKey: "Code.SoqlInLoop", severity: "high", kind: "risk" });

    const detail = (await get(`/findings/${row.id}`)).body;
    expect(detail).toMatchObject({ id: row.id, status: "open", reference: expect.any(String) });
    // The rubric inputs are part of the finding, so the severity can be explained.
    expect(detail.factors.map((f: { factor: string }) => f.factor)).toEqual(expect.arrayContaining(["Impact", "Reach", "Evidence"]));

    expect((await get(`/findings/${row.id}/related`)).body.findings).toBeInstanceOf(Array);
    expect((await get(`/findings/${row.id}/navigate`)).body.nodeKey).toBe(nodeKeyFor("ApexTrigger", null, "AccountTrigger"));

    const patched = await call("PATCH", `/findings/${row.id}`, { status: "risk_accepted", compensatingControl: "Batch size capped at 50", riskAcceptanceExpiry: "2027-06-01" });
    expect(patched.status).toBe(200);
    expect(patched.body.status).toBe("risk_accepted");
    const after = (await get("/overview")).body.posture;
    expect(after.open.high).toBe(before.open.high - 1);
    expect(after.score).toBeGreaterThan(before.score);

    const history = await get(`/findings/${row.id}/history`);
    expect(history.body.events.every((e: { changedBy: string }) => e.changedBy === "org-1")).toBe(true);
  });

  it("a finding about a setting is not a graph component, so there is nothing to navigate to", async () => {
    const settings = (await get("/findings?section=settings")).body.rows[0];
    expect(settings.ruleKey).toBe("Settings.HealthCheck");
    expect((await get(`/findings/${settings.id}/navigate`)).status).toBe(404);
  });

  it("rejects bad triage, unknown findings and bad filters", async () => {
    const id = (await get("/findings?section=code")).body.rows[0].id as string;
    expect((await call("PATCH", `/findings/${id}`, { status: "false_positive" })).status).toBe(400);
    expect((await call("PATCH", `/findings/${id}`, { unknown: 1 })).status).toBe(400);
    expect((await get("/findings/does-not-exist")).status).toBe(404);
    expect((await get("/findings/bad%20id")).status).toBe(400);
    expect((await call("PATCH", "/findings/does-not-exist", { owner: "x" })).status).toBe(404);
    expect((await get("/findings?section=bogus")).status).toBe(400);
    expect((await get("/findings?severities=warning")).status).toBe(400);
    expect((await get("/remediation?kind=threat")).status).toBe(400);
    expect((await get("/remediation?sort=bogus")).status).toBe(400);
  });

  it("exports the queue as CSV", async () => {
    const csv = await get("/remediation/export");
    expect(csv.status).toBe(200);
    expect(csv.headers.get("content-type")).toContain("text/csv");
    expect(csv.headers.get("content-disposition")).toContain("attachment");
    expect(csv.headers.get("x-truncated")).toBe("false");
    expect(csv.body.split("\r\n")[0]).toContain("Severity");
  });

  it("an unreadable live check is reported as not assessed, and its findings stay open", async () => {
    const before = (await get("/overview")).body;
    const settingsOpen = (await get("/findings?section=settings&statuses=open")).body.total;
    expect(settingsOpen).toBe(1);
    live = { ...live, healthCheck: unreadable };
    try {
      const again = await call("POST", "/assess");
      expect(again.body.sync.resolved).toBe(0);
      expect(again.body.skipped.map((s: { ruleKey: string }) => s.ruleKey)).toContain("Settings.HealthCheck");
      expect((await get("/findings?section=settings&statuses=open")).body.total).toBe(1);
      const overview = (await get("/overview")).body;
      expect(overview.coverage.find((c: { requirement: string }) => c.requirement === "live:healthCheck").state).toBe("missing");
      expect(overview.rules.assessed).toBeLessThan(before.rules.assessed);
    } finally {
      live = liveOf({ healthCheck: okOutcome({ score: 70, risks: [] }) });
    }
    // Once the check can be read and the setting is fixed, the finding resolves by itself.
    const fixed = await call("POST", "/assess");
    expect(fixed.body.sync.resolved).toBe(1);
  });

  it("does not answer for another connection, or without a session", async () => {
    const other = base.replace(CONNECTION, "other-conn");
    for (const [method, path] of [["GET", "/overview"], ["GET", "/methodology"], ["GET", "/findings"], ["POST", "/assess"], ["GET", "/trend"]] as const) {
      expect((await call(method, path, undefined, other)).status).toBe(404);
    }
    authedConnection = undefined;
    try {
      expect((await get("/overview")).status).toBe(404);
    } finally {
      authedConnection = CONNECTION;
    }
  });
});
