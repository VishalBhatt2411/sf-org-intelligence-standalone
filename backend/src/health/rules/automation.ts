import { nodeKeyFor } from "../../graph/keys";
import { judge } from "../severity";
import type { FindingCandidate } from "../types";
import { candidate, listOf, orgKey, plural, type RuleContext } from "./build";

// Flow and legacy-automation rules. A flow is judged only when it is active, and a managed-package flow or a
// template is left alone: it is the vendor's to change.

type Def = Record<string, unknown>;
type Flow = { apiName: string; label: string; status: string; triggerType: string | null; objectName: string | null; definition: Def | null };

const asArray = <T>(v: T | T[] | undefined | null): T[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);

// Process Builder is stored as a flow of one of these types.
const PROCESS_BUILDER_TYPES = ["Workflow", "CustomEvent", "InvocableProcess"];
const ELEMENT_LISTS = ["actionCalls", "apexPluginCalls", "assignments", "collectionProcessors", "decisions", "loops", "recordCreates", "recordDeletes", "recordLookups", "recordUpdates", "recordRollbacks", "screens", "steps", "subflows", "transforms", "waits"];
const DATA_ELEMENTS = ["recordLookups", "recordCreates", "recordUpdates", "recordDeletes"];

// A flow defined in this org cannot have a double underscore in its API name, so one that does belongs to a package.
// That holds for a namespace that itself contains an underscore (`my_ns__Flow`), which a letters-and-digits pattern
// would miss.
const hasNamespace = (apiName: string): boolean => apiName.includes("__");
const isActive = (f: Flow): boolean => f.status === "Active" && !hasNamespace(f.apiName) && f.definition?.isTemplate !== true;
const isRecordTriggered = (f: Flow): boolean => (f.triggerType ?? "").startsWith("Record");
const flowKey = (f: Flow): string => nodeKeyFor("Flow", null, f.apiName);

type Element = { type: string; el: Def };

function elementsOf(def: Def): Map<string, Element> {
  const out = new Map<string, Element>();
  for (const type of ELEMENT_LISTS) for (const el of asArray(def[type] as Def | Def[] | undefined)) if (typeof el?.name === "string") out.set(el.name, { type, el });
  return out;
}

// Every element this one hands control to on the way through the flow. The loop's own "no more values" exit is left
// out when asked, since it leaves the loop rather than staying in it. A fault path is always left out: it is the route
// taken only when the element fails, usually to log the failure, so what it does is not what each pass does.
function targetsOf(node: unknown, includeLoopExit: boolean, out: string[] = []): string[] {
  if (Array.isArray(node)) {
    for (const item of node) targetsOf(item, includeLoopExit, out);
  } else if (node && typeof node === "object") {
    for (const [key, value] of Object.entries(node as Def)) {
      if (key === "faultConnector") continue;
      if (key === "targetReference" && typeof value === "string") out.push(value);
      else if (key === "noMoreValuesConnector" && !includeLoopExit) continue;
      else if (typeof value === "object") targetsOf(value, includeLoopExit, out);
    }
  }
  return out;
}

export type LoopHazards = { queries: string[]; changes: string[]; apex: string[] };

// What a flow does on the path inside each of its Loop elements.
export function loopHazards(def: Def): LoopHazards {
  const elements = elementsOf(def);
  const hazards: LoopHazards = { queries: [], changes: [], apex: [] };
  for (const loop of asArray(def.loops as Def | Def[] | undefined)) {
    const name = String(loop.name ?? "");
    const first = targetsOf((loop as Def).nextValueConnector, true);
    const seen = new Set<string>([name]);
    const queue = [...first];
    while (queue.length > 0) {
      const next = queue.shift()!;
      if (seen.has(next)) continue;
      seen.add(next);
      const element = elements.get(next);
      if (!element) continue;
      if (element.type === "recordLookups") hazards.queries.push(next);
      else if (element.type === "recordCreates" || element.type === "recordUpdates" || element.type === "recordDeletes") hazards.changes.push(next);
      else if (element.type === "actionCalls" && element.el.actionType === "apex") hazards.apex.push(next);
      queue.push(...targetsOf(element.el, true));
    }
  }
  return { queries: [...new Set(hazards.queries)], changes: [...new Set(hazards.changes)], apex: [...new Set(hazards.apex)] };
}

// Data and Apex elements with no fault connector.
export function withoutFaultPath(def: Def): string[] {
  const out: string[] = [];
  for (const [name, { type, el }] of elementsOf(def)) {
    const relevant = DATA_ELEMENTS.includes(type) || (type === "actionCalls" && el.actionType === "apex");
    if (relevant && !el.faultConnector) out.push(name);
  }
  return out;
}

function loopFindings(flows: Flow[]): FindingCandidate[] {
  const out: FindingCandidate[] = [];
  for (const f of flows.filter(isActive)) {
    if (!f.definition) continue;
    const h = loopHazards(f.definition);
    const total = h.queries.length + h.changes.length + h.apex.length;
    if (total === 0) continue;
    const parts = [h.queries.length > 0 ? `${plural(h.queries.length, "Get Records element")} (${listOf(h.queries, 3)})` : "", h.changes.length > 0 ? `${plural(h.changes.length, "Create, Update or Delete element")} (${listOf(h.changes, 3)})` : "", h.apex.length > 0 ? `${plural(h.apex.length, "Apex action")} (${listOf(h.apex, 3)})` : ""].filter(Boolean);
    const bulk = isRecordTriggered(f);
    out.push(
      candidate("Automation.FlowLoopLimits", {
        componentKey: flowKey(f),
        componentType: "Flow",
        componentLabel: f.label,
        title: `${f.label} queries or changes data inside a loop`,
        rated: judge({ impact: "availability", reach: "user", evidence: bulk ? "strong" : "heuristic" }, [{ factor: "Context", value: bulk ? "A record-triggered flow, which runs for batches of records" : "Not record-triggered; the volume it receives depends on how it is started" }]),
        evidence: `${f.label} has ${parts.join(", ")} on the path inside a Loop element. Each pass counts against the 100-query and 150-DML limits.`,
        measured: plural(total, "element"),
        expected: "No Get Records, Create, Update, Delete or Apex action inside a loop",
        risk: "The flow fails with a governor limit error once the loop runs enough times.",
        impact: bulk ? "Saving a large batch of records that triggers this flow fails." : "Starting the flow with a long collection fails.",
        remediation: "Move the data element outside the loop: collect the records in a collection variable inside the loop, then create, update or delete the whole collection once after it.",
        validation: "Run a scan and the assessment again; the flow should no longer be listed.",
      }),
    );
  }
  return out;
}

function systemModeFindings(flows: Flow[]): FindingCandidate[] {
  const out: FindingCandidate[] = [];
  for (const f of flows.filter(isActive)) {
    const def = f.definition;
    if (!def || def.processType !== "Flow" || def.runInMode !== "SystemModeWithoutSharing") continue;
    out.push(
      candidate("Automation.ScreenFlowSystemMode", {
        componentKey: flowKey(f),
        componentType: "Flow",
        componentLabel: f.label,
        title: `${f.label} is a screen flow that ignores sharing`,
        rated: judge({ impact: "data_exposure", reach: "user", evidence: "heuristic" }, [{ factor: "What it exposes", value: "Depends on the flow's contents, which the scan does not judge" }]),
        evidence: `${f.label} is an active screen flow set to run in system context without sharing, so the person using it can reach records they could not otherwise see.`,
        measured: "System context without sharing",
        expected: "User context, or system context with sharing",
        risk: "A screen flow in this mode returns records whatever the user's access.",
        impact: "Any user (or external user) the flow is shared with can read or change records through it.",
        remediation: "Set the flow to run in user context. If it needs elevated access for one step, move that step to a separate autolaunched flow.",
        validation: "Run a scan and the assessment again; the flow should no longer be listed.",
      }),
    );
  }
  return out;
}

function faultFindings(flows: Flow[]): FindingCandidate[] {
  const out: FindingCandidate[] = [];
  for (const f of flows.filter(isActive)) {
    // Before-save flows and Process Builder processes (stored as flows of a legacy process type) cannot have fault
    // paths, so there is nothing to add; the Process Builder rule already asks for those to be migrated.
    if (!f.definition || f.triggerType === "RecordBeforeSave" || PROCESS_BUILDER_TYPES.includes(String(f.definition.processType ?? ""))) continue;
    const missing = withoutFaultPath(f.definition);
    if (missing.length === 0) continue;
    out.push(
      candidate("Automation.FlowNoFaultPath", {
        componentKey: flowKey(f),
        componentType: "Flow",
        componentLabel: f.label,
        title: `${f.label} has ${plural(missing.length, "element")} with no fault path`,
        rated: judge({ impact: "maintainability", reach: "user", evidence: "confirmed" }),
        evidence: `${f.label} has no fault connector on: ${listOf(missing, 6)}.`,
        measured: plural(missing.length, "element"),
        expected: "A fault path on every data and Apex element",
        risk: "When the element fails the user sees a raw error and nobody is told what failed.",
        impact: "Failures are hard to notice and diagnose.",
        remediation: "Connect each element's fault path to an element that logs the failure or sends an alert.",
        validation: "Run a scan and the assessment again; the flow should no longer be listed.",
      }),
    );
  }
  return out;
}

function legacyProcessBuilder(flows: Flow[]): FindingCandidate[] {
  const active = flows.filter((f) => f.status === "Active" && !hasNamespace(f.apiName) && PROCESS_BUILDER_TYPES.includes(String(f.definition?.processType ?? "")));
  if (active.length === 0) return [];
  return [
    candidate("Automation.LegacyProcessBuilder", {
      componentKey: orgKey("automation", "process-builder"),
      componentType: "Process Builder",
      componentLabel: `${active.length} processes`,
      title: `${plural(active.length, "Process Builder process", "Process Builder processes")} still active`,
      rated: judge({ impact: "supportability", reach: "internal", evidence: "confirmed" }),
      evidence: `Active Process Builder processes: ${listOf(active.map((f) => f.label).sort(), 10)}. Salesforce ended support for Process Builder on 31 December 2025.`,
      measured: plural(active.length, "active process", "active processes"),
      expected: "Migrated to Flow",
      risk: "They keep running, but Salesforce no longer fixes defects or adds features to them.",
      impact: "A defect or a platform change can break them with no fix coming.",
      remediation: "Use Setup, then Migrate to Flow, to convert each process, test the new flow, then deactivate the process.",
      validation: "Run a scan and the assessment again; the processes should no longer be listed once deactivated.",
    }),
  ];
}

function legacyWorkflow(ctx: RuleContext): FindingCandidate[] {
  const active = ctx.scan!.workflowRules.filter((w) => w.active);
  if (active.length === 0) return [];
  return [
    candidate("Automation.LegacyWorkflowRules", {
      componentKey: orgKey("automation", "workflow-rules"),
      componentType: "Workflow Rule",
      componentLabel: `${active.length} rules`,
      title: `${plural(active.length, "Workflow Rule")} still active`,
      rated: judge({ impact: "supportability", reach: "internal", evidence: "confirmed" }),
      evidence: `Active Workflow Rules: ${listOf(active.map((w) => `${w.objectName}.${w.name}`).sort(), 10)}. Salesforce ended support for Workflow Rules on 31 December 2025.`,
      measured: plural(active.length, "active rule"),
      expected: "Migrated to Flow",
      risk: "They keep running, but Salesforce no longer fixes defects or adds features to them.",
      impact: "A defect or a platform change can break them with no fix coming.",
      remediation: "Use Setup, then Migrate to Flow, to convert each rule, test the new flow, then deactivate the rule.",
      validation: "Run a scan and the assessment again; the rules should no longer be listed once deactivated.",
    }),
  ];
}

export function evaluateAutomation(ctx: RuleContext, only: ReadonlySet<string>): FindingCandidate[] {
  const flows = ctx.scan!.flows;
  return [
    ...(only.has("Automation.FlowLoopLimits") ? loopFindings(flows) : []),
    ...(only.has("Automation.ScreenFlowSystemMode") ? systemModeFindings(flows) : []),
    ...(only.has("Automation.FlowNoFaultPath") ? faultFindings(flows) : []),
    ...(only.has("Automation.LegacyProcessBuilder") ? legacyProcessBuilder(flows) : []),
    ...(only.has("Automation.LegacyWorkflowRules") ? legacyWorkflow(ctx) : []),
  ];
}
