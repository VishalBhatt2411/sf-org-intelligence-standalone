import { REQUIREMENT_LABEL, RULES, SCAN_CATEGORIES, type Requirement } from "./catalog";
import { PRIVILEGED_PERMISSIONS, type LiveEvidence } from "./orgSource";
import { evaluateAccess } from "./rules/access";
import { isHiddenSource } from "./rules/apexSource";
import { evaluateAutomation } from "./rules/automation";
import type { RuleContext } from "./rules/build";
import { STORAGE_LIMIT_KEYS, evaluateCapacity } from "./rules/capacity";
import { evaluateCode } from "./rules/code";
import { evaluateSettings } from "./rules/settings";
import type { ScanEvidence } from "./scanEvidence";
import type { FindingCandidate, FindingSection } from "./types";

// Runs every rule it has the evidence for. Nothing here decides a severity; it only decides which rules may run
// and which may be trusted to clear a finding.

// ok: read completely. partial: read, but the read was cut short. missing: could not be read at all.
export type RequirementState = "ok" | "partial" | "missing";
export type CoverageItem = { requirement: Requirement; label: string; state: RequirementState; note: string | null };
export type Fact = { section: FindingSection; label: string; value: string; detail?: string };

export type AssessmentOutput = {
  candidates: FindingCandidate[];
  // Rules that ran. Rules in `clearable` also had all of their evidence complete, so a finding they no longer
  // raise really is gone; the others must leave existing findings alone.
  ran: string[];
  clearable: string[];
  // Rules that could not run, with the evidence they were missing.
  skipped: Array<{ ruleKey: string; missing: string[] }>;
  coverage: CoverageItem[];
  facts: Fact[];
};

function scanState(scan: ScanEvidence | null, requirement: Extract<Requirement, `scan:${string}`>): { state: RequirementState; note: string | null } {
  if (!scan) return { state: "missing", note: "No completed scan yet" };
  let state: RequirementState = "ok";
  const notes: string[] = [];
  for (const category of SCAN_CATEGORIES[requirement]) {
    const c = scan.coverage[category];
    if (!c || c.coverage === "degraded" || c.coverage === null) {
      // A section that ran and found nothing is complete; one that failed or was never recorded is not.
      state = "missing";
      notes.push(c?.detail ?? `${category} was not read by the last scan`);
    } else if (c.coverage === "partial" && state === "ok") {
      state = "partial";
      notes.push(c.detail ?? `${category} was only partly read`);
    }
  }
  return { state, note: notes.length > 0 ? notes.join("; ").slice(0, 300) : null };
}

type StateNote = { state: RequirementState; note: string | null };
const COMPLETE: StateNote = { state: "ok", note: null };
const unread = (note: string): StateNote => ({ state: "missing", note });
const partlyRead = (note: string): StateNote => ({ state: "partial", note });

// A call that succeeds can still return nothing: an API that hides a resource, a permission that filters every row.
// An empty answer is not a clean result (an org with no storage limits does not exist), and treating it as one would
// both let a rule "find nothing" and let it resolve real findings. So a read counts only when it carries the figures
// the rules use; an answer with some of them lets the rules report, but not clear.
function liveState(live: LiveEvidence | null, requirement: Extract<Requirement, `live:${string}`>): StateNote {
  if (!live) return unread("Not read from Salesforce");
  switch (requirement) {
    case "live:healthCheck": {
      const read = live.healthCheck;
      if (!read.ok) return unread(read.reason);
      return read.value.score === null && read.value.risks.length === 0 ? unread("Salesforce returned no Health Check results") : COMPLETE;
    }
    case "live:privileged": {
      // An empty list is a real answer: nobody holds the permission. Only a list cut at its ceiling is incomplete.
      const read = live.privileged;
      if (!read.ok) return unread(read.reason);
      return read.value.truncated ? partlyRead("The list of permission holders was cut at its ceiling") : COMPLETE;
    }
    case "live:userCounts": {
      const read = live.userCounts;
      if (!read.ok) return unread(read.reason);
      return Object.keys(read.value).length === 0 ? unread("Salesforce returned no user counts") : COMPLETE;
    }
    case "live:limits": {
      const read = live.limits;
      if (!read.ok) return unread(read.reason);
      const absent = STORAGE_LIMIT_KEYS.filter((key) => !((read.value[key]?.max ?? 0) > 0));
      if (absent.length === STORAGE_LIMIT_KEYS.length) return unread("Salesforce returned no storage limits");
      return absent.length > 0 ? partlyRead(`Salesforce did not return ${absent.join(" or ")}`) : COMPLETE;
    }
  }
}

export function requirementStates(scan: ScanEvidence | null, live: LiveEvidence | null): Map<Requirement, { state: RequirementState; note: string | null }> {
  const all = new Set<Requirement>(RULES.flatMap((r) => r.requires));
  return new Map([...all].map((q) => [q, q.startsWith("scan:") ? scanState(scan, q as Extract<Requirement, `scan:${string}`>) : liveState(live, q as Extract<Requirement, `live:${string}`>)]));
}

const GB = 1024;
const mb = (n: number): string => (n >= GB ? `${Math.round((n / GB) * 10) / 10} GB` : `${Math.round(n)} MB`);

function factsOf(ctx: RuleContext): Fact[] {
  const { scan, live } = ctx;
  const facts: Fact[] = [];
  if (live?.healthCheck.ok && live.healthCheck.value.score !== null) facts.push({ section: "settings", label: "Salesforce Health Check score", value: `${live.healthCheck.value.score}%`, detail: "Salesforce's own score for your security settings; this assessment reports the settings that lower it" });
  if (live?.limits.ok) {
    for (const [key, label, section] of [["DataStorageMB", "Data storage", "capacity"], ["FileStorageMB", "File storage", "capacity"]] as const) {
      const v = live.limits.value[key];
      if (v && v.max > 0) {
        const used = Math.max(0, v.max - v.remaining);
        facts.push({ section, label, value: `${mb(used)} of ${mb(v.max)} (${Math.round((used / v.max) * 1000) / 10}%)` });
      }
    }
  }
  if (live?.userCounts.ok) {
    const counts = live.userCounts.value;
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    facts.push({ section: "access", label: "Active users", value: String(total), detail: Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([t, n]) => `${t} ${n}`).join(", ") });
  }
  if (live?.privileged.ok) {
    const grants = live.privileged.value.grants;
    for (const p of PRIVILEGED_PERMISSIONS.slice(0, 2)) facts.push({ section: "access", label: `Active users with ${p === "ModifyAllData" ? "Modify All Data" : "View All Data"}`, value: String(new Set(grants.filter((g) => g.permission === p).map((g) => g.userId)).size) });
  }
  if (scan) {
    const readable = (items: Array<{ body: string }>) => items.filter((i) => !isHiddenSource(i.body)).length;
    const classes = readable(scan.classes);
    const triggers = readable(scan.triggers);
    facts.push({
      section: "code",
      label: "Apex that could be read",
      value: `${classes} of ${scan.classes.length} classes, ${triggers} of ${scan.triggers.length} triggers`,
      detail: `${scan.classes.length - classes + (scan.triggers.length - triggers)} are managed-package code whose source Salesforce hides, so it is not judged. Test classes are not judged either.`,
    });
    facts.push({ section: "automation", label: "Flows in the last scan", value: String(scan.flows.length) });
  }
  return facts;
}

export function runAssessment(scan: ScanEvidence | null, live: LiveEvidence | null, now: Date): AssessmentOutput {
  const ctx: RuleContext = { scan, live, now };
  const states = requirementStates(scan, live);
  const worst = (r: (typeof RULES)[number]): RequirementState => {
    const s = r.requires.map((q) => states.get(q)!.state);
    return s.includes("missing") ? "missing" : s.includes("partial") ? "partial" : "ok";
  };
  const ran = RULES.filter((r) => worst(r) !== "missing").map((r) => r.key);
  const clearable = RULES.filter((r) => worst(r) === "ok").map((r) => r.key);
  const skipped = RULES.filter((r) => worst(r) === "missing").map((r) => ({ ruleKey: r.key, missing: r.requires.filter((q) => states.get(q)!.state === "missing").map((q) => REQUIREMENT_LABEL[q]) }));
  const only = new Set(ran);
  const any = (section: FindingSection) => RULES.some((r) => r.section === section && only.has(r.key));

  const candidates: FindingCandidate[] = [
    ...(any("access") ? evaluateAccess(ctx, only) : []),
    ...(only.has("Settings.HealthCheck") ? evaluateSettings(ctx) : []),
    ...(any("code") ? evaluateCode(ctx, only) : []),
    ...(any("automation") ? evaluateAutomation(ctx, only) : []),
    ...(any("capacity") ? evaluateCapacity(ctx, only) : []),
  ];

  const coverage: CoverageItem[] = [...states.entries()].map(([requirement, s]) => ({ requirement, label: REQUIREMENT_LABEL[requirement], state: s.state, note: s.note }));
  return { candidates, ran, clearable, skipped, coverage, facts: factsOf(ctx) };
}
