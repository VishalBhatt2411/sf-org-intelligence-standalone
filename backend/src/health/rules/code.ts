import { nodeKeyFor } from "../../graph/keys";
import { judge, rate } from "../severity";
import { severityRank, type FindingCandidate } from "../types";
import {
  CALLOUT_RE,
  DML_RE,
  EMAIL_RE,
  ENFORCES_ACCESS_RE,
  SOQL_RE,
  blankRanges,
  callableEntries,
  callableMethods,
  dynamicQueries,
  findHardcodedIds,
  touchesRecords,
  triggerHeader,
  isHiddenSource,
  isTestSource,
  lengthWithoutComments,
  lineOf,
  loopBodies,
  maskApex,
  matchesInLoops,
  queriesObjectChosenAtRunTime,
  sharingOf,
  testRegions,
  type Range,
} from "./apexSource";
import { candidate, listOf, orgKey, percentFloor, plural, type RuleContext } from "./build";

// Apex, LWC and Visualforce rules. Only unmanaged, non-test code is judged: managed code is the vendor's to fix
// (and its source is hidden anyway), and a test class that quotes bad code as a fixture is not bad code. Code that
// Salesforce reports as deactivated does not run, so what it would do at run time is not judged either.

type Unit = { kind: "ApexClass" | "ApexTrigger"; name: string; body: string; object?: string; active: boolean };
type Prepared = { unit: Unit; masked: string; raw: string; test: boolean; hidden: boolean; active: boolean; loops: Range[]; entries: string[] };

// Apex classes a Visualforce page names as its controller or extension: their public members are reachable from the
// page, with no annotation to show it.
function pageControllers(pages: Array<{ markup: string }>): Set<string> {
  const names = new Set<string>();
  for (const page of pages) {
    const tag = /<apex:page\b[^>]*>/i.exec(page.markup)?.[0] ?? "";
    for (const attr of ["controller", "extensions"]) {
      const value = new RegExp(`\\b${attr}\\s*=\\s*"([^"]+)"`, "i").exec(tag)?.[1];
      for (const part of value?.split(",") ?? []) names.add((part.trim().split(".").pop() ?? "").toLowerCase());
    }
  }
  names.delete("");
  return names;
}

const prepare = (unit: Unit, pages: ReadonlySet<string>): Prepared => {
  const whole = maskApex(unit.body);
  const test = isTestSource(whole);
  // An @isTest inner class or method inside a production class is test code too; it is blanked (in place, so line
  // numbers hold) and the production code around it is still judged.
  const regions = test ? [] : testRegions(whole);
  const masked = blankRanges(whole, regions);
  // Methods a caller outside the code base can invoke. An invocable method is called from a flow, and an @AuraEnabled
  // property only carries a value, so neither counts.
  const entries = callableEntries(masked);
  if (unit.kind === "ApexClass" && pages.has(unit.name.toLowerCase())) entries.push("Visualforce page controller");
  return { unit, masked, raw: blankRanges(maskApex(unit.body, true), regions), test, hidden: isHiddenSource(unit.body), active: unit.active, loops: loopBodies(masked, { skipBatchLoops: true }), entries };
};

const keyOf = (u: Unit): string => nodeKeyFor(u.kind, null, u.name);
const typeOf = (u: Unit): string => (u.kind === "ApexTrigger" ? "Apex Trigger" : "Apex Class");

function lines(p: Prepared, indexes: number[]): string {
  const found = [...new Set(indexes.map((i) => lineOf(p.unit.body, i)))].sort((a, b) => a - b);
  return `${found.length === 1 ? "line" : "lines"} ${listOf(found.map(String), 5)}`;
}

// ---- governor limits ----

type LoopCheck = { ruleKey: string; pattern: RegExp; what: string; limit: string; fix: string };
const LOOP_CHECKS: LoopCheck[] = [
  { ruleKey: "Code.SoqlInLoop", pattern: SOQL_RE, what: "queries", limit: "100 synchronous SOQL queries", fix: "Query once before the loop and keep the results in a Map keyed by Id, then read from the map inside the loop." },
  { ruleKey: "Code.DmlInLoop", pattern: DML_RE, what: "changes data", limit: "150 DML statements", fix: "Collect the records in a List inside the loop and insert, update or delete the whole list once after it." },
  { ruleKey: "Code.CalloutInLoop", pattern: CALLOUT_RE, what: "makes a callout", limit: "100 callouts", fix: "Send one request for the whole batch, or move the work to Queueable Apex." },
  { ruleKey: "Code.EmailInLoop", pattern: EMAIL_RE, what: "sends email", limit: "10 sendEmail calls", fix: "Build a List of messages in the loop and call Messaging.sendEmail once with the list." },
];

function loopFindings(p: Prepared, only: ReadonlySet<string>): FindingCandidate[] {
  const out: FindingCandidate[] = [];
  const trigger = p.unit.kind === "ApexTrigger";
  for (const check of LOOP_CHECKS) {
    if (!only.has(check.ruleKey)) continue;
    // `.send(x)` is a callout only where the code builds HTTP requests.
    if (check.ruleKey === "Code.CalloutInLoop" && !/\bHttpRequest\b|\bWebServiceCallout\b/.test(p.masked)) continue;
    let hits = matchesInLoops(p.masked, p.loops, check.pattern);
    // A query whose object is chosen at run time is one statement per object type, which no rewrite can avoid, so it
    // is not a sign that the loop runs once per record.
    if (check.ruleKey === "Code.SoqlInLoop") hits = hits.filter((i) => !queriesObjectChosenAtRunTime(p.raw, p.masked, i));
    if (hits.length === 0) continue;
    // A trigger runs for up to 200 records per transaction, so hitting the limit is certain at real volume; for
    // other classes it depends on how they are called, so it is a pattern, not a fact.
    const rated = judge({ impact: "availability", reach: "user", evidence: trigger ? "strong" : "heuristic" }, [{ factor: "Context", value: trigger ? "A trigger, which receives up to 200 records at a time" : "A class; the volume it receives depends on its callers" }]);
    out.push(
      candidate(check.ruleKey, {
        componentKey: keyOf(p.unit),
        componentType: typeOf(p.unit),
        componentLabel: p.unit.name,
        title: `${p.unit.name} ${check.what} inside a loop`,
        rated,
        evidence: `${p.unit.name} ${check.what} inside a loop body (${lines(p, hits)}). A transaction is limited to ${check.limit}; ${trigger ? "a trigger receives up to 200 records at once, so a large enough batch reaches that limit" : "this fails if the loop can run more often than that in one transaction, so check what bounds it"}.`,
        measured: plural(hits.length, "occurrence"),
        expected: "None inside a loop",
        risk: `Each pass of the loop ${check.what}; the platform stops the whole transaction at ${check.limit}.`,
        impact: trigger ? "Saving a large enough batch of records (an import, an integration load, a mass update) fails with a governor limit error." : "Anything that calls this class with enough records fails with a governor limit error.",
        remediation: check.fix,
        validation: "Run a scan and the assessment again; the class should no longer be listed.",
      }),
    );
  }
  return out;
}

// ---- security ----

function injectionFindings(p: Prepared): FindingCandidate[] {
  if (p.unit.kind !== "ApexClass") return [];
  const queries = dynamicQueries(p.raw, p.masked);
  if (queries.length === 0) return [];
  // The methods a caller outside can invoke: the same set that decides whether the class is reachable at all, so a
  // method is judged the same whatever else its class declares.
  const methods = callableMethods(p.masked);

  // Each query is rated on its own facts and the class takes the most severe, so the severity and the reasons shown
  // beside it always describe the same query. Strong evidence is a value a caller sends straight in: a request value,
  // or a parameter of a method callers outside the code base can invoke. A property a page or component can set, or a
  // parameter of an internal helper, is a pattern: it is probably input, but the source alone does not show it. A query
  // run in user mode cannot read what the caller may not see, so there the harm is a manipulated result (integrity),
  // not exposure.
  const assessed = queries.map((q) => {
    const exposed = methods.find((m) => q.index > m.bodyStart && q.index < m.bodyEnd);
    const direct = q.unsafe.find((u) => u.origin === "request" || (u.origin === "parameter" && exposed !== undefined && exposed.params.includes(u.name)));
    const rubric = { impact: q.userMode ? ("integrity" as const) : ("data_exposure" as const), reach: "user" as const, evidence: direct ? ("strong" as const) : ("heuristic" as const) };
    return { q, rubric, severity: rate(rubric), via: direct ? (direct.origin === "request" ? `${direct.name} (a request value)` : `${direct.name} (parameter of ${exposed!.name})`) : null };
  });
  const worst = assessed.reduce((a, b) => (severityRank(b.severity) < severityRank(a.severity) ? b : a));
  const systemMode = queries.filter((q) => !q.userMode).length;
  const direct = [...new Set(assessed.flatMap((a) => (a.via ? [a.via] : [])))];
  // A request value can only have come from outside, and so can anything a page or component sets in a class they
  // call. A parameter of a public method in a class that nothing outside can call is outside input only if some other
  // class passes it on, which this class alone cannot show; that is a coding-practice note, not a risk, so it is an
  // improvement.
  const reachable = p.entries.length > 0 || queries.some((q) => q.unsafe.some((u) => u.origin === "request"));
  const judged = judge(reachable ? worst.rubric : { impact: "maintainability", reach: "internal", evidence: "heuristic" }, [
    ...(reachable ? [] : [{ factor: "Reach", value: "This class has no method callable from outside the code base; whether user input reaches it depends on its callers" }]),
    { factor: "Input", value: worst.via ? `A value sent by the caller is concatenated into the query: ${worst.via}` : `${listOf(worst.q.unsafe.map((u) => u.name), 3)} reaches the query from ${worst.q.method ? `the method ${worst.q.method}` : "the class"}; the source does not show that a caller controls it` },
    { factor: "Access enforcement", value: worst.q.userMode ? "The query runs in user mode, which applies the caller's own object, field and sharing access" : "The query runs in system mode, so it is not limited to what the caller may see" },
  ]);
  const names = [...new Set(queries.flatMap((q) => q.unsafe.map((u) => u.name)))];
  const where = lines(p, queries.map((q) => q.index));
  return [
    candidate("Code.DynamicSoqlInjection", {
      componentKey: keyOf(p.unit),
      componentType: typeOf(p.unit),
      componentLabel: p.unit.name,
      title: reachable ? `${p.unit.name} builds a query from unescaped input` : `${p.unit.name} builds queries by concatenation`,
      rated: judged,
      kind: reachable ? "risk" : "improvement",
      evidence: `${plural(queries.length, "dynamic query", "dynamic queries")} in ${p.unit.name} (${where}) concatenate ${listOf(names, 5)} without String.escapeSingleQuotes or a bind variable.${direct.length > 0 ? ` A caller sends ${listOf(direct, 2)} directly.` : ""}${systemMode === 0 ? " Each runs in user mode, which limits what an injected clause can reach to the caller's own access." : ""}`,
      measured: plural(queries.length, "unescaped query", "unescaped queries"),
      expected: "Bind variables, or String.escapeSingleQuotes on every concatenated value",
      risk: systemMode === 0 ? "A caller who controls the value can change the query's filters and so the result, within the records they may already see." : "A caller who controls the value can change the query's meaning and read records or fields they should not.",
      impact: direct.length > 0 ? "Any user who can call the method can inject into the query." : "Exploitable if a user-controlled value reaches the variable; check the callers.",
      remediation: "Use a bind variable (`WHERE Name = :name`) or Database.queryWithBinds, or wrap each concatenated value in String.escapeSingleQuotes. Validate any field or object names against a describe or an allow-list.",
      validation: "Run a scan and the assessment again; the class should no longer be listed.",
    }),
  ];
}

function sharingFindings(p: Prepared, only: ReadonlySet<string>): FindingCandidate[] {
  if (p.unit.kind !== "ApexClass") return [];
  const entries = p.entries;
  if (entries.length === 0 || !touchesRecords(p.masked)) return [];
  const sharing = sharingOf(p.masked);
  const out: FindingCandidate[] = [];
  const common = { componentKey: keyOf(p.unit), componentType: typeOf(p.unit), componentLabel: p.unit.name, validation: "Run a scan and the assessment again; the class should no longer be listed." };
  if (sharing === "without" && only.has("Code.WithoutSharingOnEntryPoint")) {
    out.push(
      candidate("Code.WithoutSharingOnEntryPoint", {
        ...common,
        title: `${p.unit.name} ignores record sharing and can be called from outside`,
        rated: judge({ impact: "data_exposure", reach: "user", evidence: "heuristic" }, [{ factor: "Entry points", value: entries.join(", ") }]),
        evidence: `${p.unit.name} is declared without sharing, exposes ${entries.join(", ")} and reads or writes records.`,
        measured: "without sharing",
        expected: "with sharing (or inherited sharing)",
        risk: "Code that ignores sharing returns every record to whoever calls it.",
        impact: "A user can read or change records they have no sharing access to through this class.",
        remediation: "Declare the class with sharing. Where one method truly needs system access, move just that logic into a small, separate without sharing class and keep it free of user input.",
      }),
    );
  }
  if (sharing === null && only.has("Code.SharingNotDeclared")) {
    out.push(
      candidate("Code.SharingNotDeclared", {
        ...common,
        title: `${p.unit.name} does not declare a sharing mode`,
        rated: judge({ impact: "maintainability", reach: "user", evidence: "confirmed" }),
        evidence: `${p.unit.name} exposes ${entries.join(", ")} and reads or writes records but declares none of with, without or inherited sharing.`,
        measured: "No sharing keyword",
        expected: "with sharing, without sharing or inherited sharing, stated explicitly",
        risk: "Whether record sharing is enforced is left implicit.",
        impact: "A later change to how the class is called can silently change what it returns.",
        remediation: "Add `with sharing` (or `inherited sharing` for a utility class).",
      }),
    );
  }
  return out;
}

function fieldAccessFindings(p: Prepared): FindingCandidate[] {
  if (p.unit.kind !== "ApexClass") return [];
  const entries = p.entries;
  if (entries.length === 0 || !touchesRecords(p.masked) || ENFORCES_ACCESS_RE.test(p.raw)) return [];
  return [
    candidate("Code.CrudFlsNotEnforced", {
      componentKey: keyOf(p.unit),
      componentType: typeOf(p.unit),
      componentLabel: p.unit.name,
      title: `${p.unit.name} does not check the caller's field access`,
      rated: judge({ impact: "data_exposure", reach: "user", evidence: "heuristic" }, [{ factor: "Entry points", value: entries.join(", ") }]),
      evidence: `${p.unit.name} exposes ${entries.join(", ")} and reads or writes records, and the class never uses WITH USER_MODE, WITH SECURITY_ENFORCED, stripInaccessible or an isAccessible/isUpdateable check.`,
      measured: "No access enforcement found",
      expected: "Queries and DML run in user mode, or fields are checked before use",
      risk: "The class reads and writes fields the calling user has no permission for.",
      impact: "A user can see or change data their profile hides from them.",
      remediation: "Add `WITH USER_MODE` to the queries and `as user` to the DML, or pass records through Security.stripInaccessible.",
      validation: "Run a scan and the assessment again; the class should no longer be listed.",
    }),
  ];
}

const SECRET_NAME_RE = /\b(\w*?(?:password|passwd|pwd|secret|apikey|api_key|privatekey|private_key|accesstoken|access_token|authtoken|auth_token|clientsecret)\w*)\s*=\s*'([^'\\\n]{8,})'/gi;
const NOT_A_SECRET_NAME_RE = /(label|name|field|type|header|param|path|class|url|endpoint|placeholder|message|prefix)$/i;
const VENDOR_SECRET_RE = [
  /\bAKIA[0-9A-Z]{16}\b/,
  /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/,
  /\bgh[pousr]_[A-Za-z0-9]{36,}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
  /\bsk_live_[A-Za-z0-9]{16,}\b/,
];
const AUTH_HEADER_RE = /setHeader\s*\(\s*'Authorization'\s*,\s*'(?:Basic|Bearer)\s+[A-Za-z0-9+/=_.-]{16,}'/i;
// A value that is plainly a stand-in: a run of mask characters, a template marker, a placeholder word on its own, or
// "your-..." and "enter-...". Matched against the whole value, so a real secret that merely begins with one of these
// letters (`xK9#mP2$vL8`, `testing#Pass1234`) is not mistaken for one.
const PLACEHOLDER_RE = /^(?:[x*#._-]+|<.*>|\{.*\}|\[.*\]|todo|tbd|changeme|change[-_ ]?me|null|none|test|dummy|sample|example|placeholder|redacted|password|secret)$|^(?:your|enter|insert|replace)[-_ .]/i;

function looksLikeSecret(value: string): boolean {
  // `callout:Name` is a reference to a Named Credential, which is where a secret should live.
  if (/\s/.test(value) || /^(?:https?|callout):/i.test(value) || PLACEHOLDER_RE.test(value)) return false;
  // A real credential is not a plain word: it mixes in digits or symbols.
  return /\d/.test(value) || /[^A-Za-z0-9_.]/.test(value);
}

function secretFindings(p: Prepared): FindingCandidate[] {
  const hits: Array<{ index: number; kind: string; vendor: boolean }> = [];
  for (const m of p.raw.matchAll(SECRET_NAME_RE)) {
    if (NOT_A_SECRET_NAME_RE.test(m[1]) && !/(password|passwd|pwd|secret)$/i.test(m[1])) continue;
    if (looksLikeSecret(m[2])) hits.push({ index: m.index!, kind: `a literal assigned to ${m[1]}`, vendor: false });
  }
  for (const re of VENDOR_SECRET_RE) for (const m of p.raw.matchAll(new RegExp(re.source, "g"))) hits.push({ index: m.index!, kind: "a key in a recognised vendor format", vendor: true });
  for (const m of p.raw.matchAll(new RegExp(AUTH_HEADER_RE.source, "gi"))) hits.push({ index: m.index!, kind: "an Authorization header with a literal value", vendor: true });
  if (hits.length === 0) return [];
  const strong = hits.some((h) => h.vendor);
  return [
    candidate("Code.HardcodedSecret", {
      componentKey: keyOf(p.unit),
      componentType: typeOf(p.unit),
      componentLabel: p.unit.name,
      title: `${p.unit.name} contains what looks like a credential`,
      rated: judge({ impact: "privilege", reach: "internal", evidence: strong ? "strong" : "heuristic" }, [{ factor: "Why it was flagged", value: strong ? "A recognised key format or a literal Authorization header" : "A constant whose name says it is a secret holds a literal value" }]),
      evidence: `${p.unit.name} contains ${plural(hits.length, "possible credential")} (${lines(p, hits.map((h) => h.index))}): ${listOf([...new Set(hits.map((h) => h.kind))], 3)}. The value is not shown here.`,
      measured: plural(hits.length, "possible credential"),
      expected: "No secrets in code; use a Named Credential or protected custom metadata",
      risk: "Anyone who can read the code (or a sandbox copy or a backup of it) can read the secret.",
      impact: "If the value is live, whoever finds it can act as that service.",
      remediation: "Move the secret to a Named Credential or an External Credential, and rotate it, because it has been in source control.",
      validation: "Run a scan and the assessment again; the class should no longer be listed.",
    }),
  ];
}

function endpointFindings(p: Prepared): FindingCandidate[] {
  const hits = [...p.raw.matchAll(/setEndpoint\s*\(\s*'http:\/\/(?!localhost|127\.0\.0\.1)[^']*'/gi)];
  if (hits.length === 0) return [];
  return [
    candidate("Code.CleartextEndpoint", {
      componentKey: keyOf(p.unit),
      componentType: typeOf(p.unit),
      componentLabel: p.unit.name,
      title: `${p.unit.name} calls an endpoint over plain HTTP`,
      rated: judge({ impact: "data_exposure", reach: "external", evidence: "heuristic" }, [{ factor: "What is sent", value: "Not visible from the source" }]),
      evidence: `${p.unit.name} sets an http:// endpoint (${lines(p, hits.map((h) => h.index!))}).`,
      measured: plural(hits.length, "http:// endpoint"),
      expected: "https:// endpoints, preferably through a Named Credential",
      risk: "Plain HTTP can be read or changed by anyone on the network path.",
      impact: "Whatever the request carries (records, tokens) is exposed in transit.",
      remediation: "Use an https:// endpoint, preferably through a Named Credential.",
      validation: "Run a scan and the assessment again; the class should no longer be listed.",
    }),
  ];
}

// ---- housekeeping ----

function hardcodedIdFindings(p: Prepared): FindingCandidate[] {
  const ids = [...new Set(findHardcodedIds(p.masked, p.raw))];
  if (ids.length === 0) return [];
  return [
    candidate("Code.HardcodedId", {
      componentKey: keyOf(p.unit),
      componentType: typeOf(p.unit),
      componentLabel: p.unit.name,
      title: `${p.unit.name} has ${plural(ids.length, "record ID")} written into it`,
      rated: judge({ impact: "maintainability", reach: "internal", evidence: "confirmed" }),
      evidence: `${p.unit.name} contains ${plural(ids.length, "valid Salesforce ID")}, which differ between sandboxes and production.`,
      measured: plural(ids.length, "ID"),
      expected: "No IDs in code",
      risk: "After a deployment the code points at a record that does not exist, or at the wrong one.",
      impact: "Behaviour changes silently between environments.",
      remediation: "Look the record up by name or developer name (Schema.describe for record types), or keep the value in custom metadata.",
      validation: "Run a scan and the assessment again; the class should no longer be listed.",
    }),
  ];
}

// Salesforce does not define the order in which two triggers on the same object run for the same event. Triggers
// split by event (one for before insert, another for after delete) never run for the same event, so they have no
// order to disagree about; those are not reported.
function multipleTriggers(triggers: Prepared[]): FindingCandidate[] {
  // Keyed without regard to case (Apex is case-insensitive), under the spelling the first trigger used. A deactivated
  // trigger never runs, so it cannot run in some order relative to another.
  const byObjectEvent = new Map<string, { object: string; events: Map<string, string[]> }>();
  for (const t of triggers) {
    if (t.test || t.hidden || !t.active) continue;
    // A header that cannot be read says nothing about which events the trigger runs on, so it is not counted.
    const header = triggerHeader(t.masked);
    if (!header) continue;
    const entry = byObjectEvent.get(header.object.toLowerCase()) ?? { object: header.object, events: new Map<string, string[]>() };
    for (const event of header.events) entry.events.set(event, [...(entry.events.get(event) ?? []), t.unit.name]);
    byObjectEvent.set(header.object.toLowerCase(), entry);
  }
  const out: FindingCandidate[] = [];
  for (const { object, events } of byObjectEvent.values()) {
    const shared = [...events.entries()].filter(([, names]) => names.length >= 2);
    if (shared.length === 0) continue;
    const names = [...new Set(shared.flatMap(([, n]) => n))].sort();
    const detail = shared.map(([event, n]) => `${event}: ${listOf([...n].sort(), 4)}`).join("; ");
    out.push(
      candidate("Code.MultipleTriggersPerObject", {
        componentKey: nodeKeyFor("CustomObject", null, object),
        componentType: "Object",
        componentLabel: object,
        title: `${object} has ${plural(shared.length, "event")} with more than one trigger`,
        rated: judge({ impact: "maintainability", reach: "internal", evidence: "confirmed" }),
        evidence: `On ${object}, more than one unmanaged trigger runs for the same event (${detail}). Salesforce does not define the order they run in.`,
        measured: plural(names.length, "trigger"),
        expected: "One trigger per object and event, delegating to handler classes",
        risk: "Logic that depends on one trigger running before another may run in either order.",
        impact: "Intermittent, order-dependent results that are hard to reproduce.",
        remediation: "Merge the triggers that share an event into one that calls handler classes in a fixed order.",
        validation: "Run a scan and the assessment again; the object should show one trigger per event.",
      }),
    );
  }
  return out;
}

// ---- size ----

export const APEX_LIMIT_CHARS = 6_000_000;

function sizeFinding(units: Prepared[]): FindingCandidate[] {
  // Deactivated code still counts: it stays in the org until it is deleted. The figure is cut, not rounded, so a value
  // just under a threshold is never reported as having reached it.
  const total = units.filter((u) => !u.test && !u.hidden).reduce((sum, u) => sum + lengthWithoutComments(u.unit.body), 0);
  const pct = percentFloor(total, APEX_LIMIT_CHARS);
  if (pct < 80) return [];
  return [
    candidate("Code.ApexSizeLimit", {
      componentKey: orgKey("limit", "apex-size"),
      componentType: "Org limit",
      componentLabel: "Apex code size",
      title: pct >= 95 ? `Apex code is at ${pct}% of the org limit` : `Apex code is approaching the org limit (${pct}%)`,
      rated: judge({ impact: "availability", reach: "internal", evidence: pct >= 95 ? "confirmed" : "strong" }, [{ factor: "Used", value: `${total.toLocaleString("en-US")} of ${APEX_LIMIT_CHARS.toLocaleString("en-US")} characters (${pct}%)` }]),
      evidence: `Unmanaged, non-test Apex (comments excluded) is ${total.toLocaleString("en-US")} characters, ${pct}% of the ${APEX_LIMIT_CHARS.toLocaleString("en-US")}-character org limit. Measured from the scan, so it may differ slightly from Salesforce's own count.`,
      measured: `${pct}%`,
      expected: "Below 80%",
      risk: "At the limit no further Apex can be saved or deployed.",
      impact: "Deployments and hotfixes are blocked until code is removed.",
      remediation: "Delete unused classes and triggers, and remove dead code, before the limit is reached.",
      validation: "Run a scan and the assessment again; the percentage should fall below 80%.",
    }),
  ];
}

// ---- Lightning web components and Visualforce ----

const stripJsComments = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:'"])\/\/[^\n]*/g, "$1");

function lwcFindings(ctx: RuleContext): FindingCandidate[] {
  const out: FindingCandidate[] = [];
  for (const c of ctx.scan!.lwc) {
    const src = stripJsComments(c.source);
    // An assignment or an append (`=`, `+=`), not a comparison (`==`, `===`).
    const writes = [...src.matchAll(/\.(?:inner|outer)HTML\s*\+?=(?![=>])\s*([^;\n]+)/g)].filter((m) => !/^\s*(['"`])[^'"`$]*\1\s*$/.test(m[1]));
    const calls = [...src.matchAll(/\binsertAdjacentHTML\s*\(|\bdocument\s*\.\s*write\s*\(/g)];
    const total = writes.length + calls.length;
    if (total === 0) continue;
    out.push(
      candidate("Code.LwcUnsafeDom", {
        componentKey: orgKey("lwc", c.apiName),
        componentType: "Lightning Web Component",
        componentLabel: c.apiName,
        title: `${c.apiName} writes HTML from a variable`,
        rated: judge({ impact: "data_exposure", reach: "user", evidence: "heuristic" }, [{ factor: "Data source", value: "Whether an attacker controls the value is not visible from the source" }]),
        evidence: `${c.apiName} assigns a non-literal value to innerHTML or outerHTML, or calls insertAdjacentHTML or document.write, ${plural(total, "time")}.`,
        measured: plural(total, "occurrence"),
        expected: "Text rendered through template bindings, which are escaped",
        risk: "If the value contains attacker-supplied text it runs as script in the victim's session.",
        impact: "Cross-site scripting against any user who opens the component.",
        remediation: "Render the value with a template binding (`{value}`) instead. If HTML is genuinely needed, sanitise it first or use lightning-formatted-rich-text.",
        validation: "Run a scan and the assessment again; the component should no longer be listed.",
      }),
    );
  }
  return out;
}

const ENCODED_RE = /\b(?:HTMLENCODE|JSENCODE|URLENCODE|JSINHTMLENCODE)\s*\(/i;

function visualforceFindings(ctx: RuleContext): FindingCandidate[] {
  const out: FindingCandidate[] = [];
  for (const page of ctx.scan!.vfPages) {
    const markup = page.markup;
    const unescaped = [...markup.matchAll(/<apex:outputText\b[^>]*>/gi)].filter((m) => /\bescape\s*=\s*"false"/i.test(m[0]) && /\{!/.test(m[0]) && !ENCODED_RE.test(m[0]));
    const scripts = markup.match(/<script[\s\S]*?<\/script>/gi) ?? [];
    const merges = scripts.flatMap((s) => [...s.matchAll(/\{!([^}]*)\}/g)].filter((m) => /\$CurrentPage\s*\.\s*parameters/i.test(m[1]) && !ENCODED_RE.test(m[1])));
    const total = unescaped.length + merges.length;
    if (total === 0) continue;
    out.push(
      candidate("Code.VisualforceUnescapedOutput", {
        componentKey: orgKey("vf", page.name),
        componentType: "Visualforce Page",
        componentLabel: page.name,
        title: `${page.name} outputs values without escaping`,
        rated: judge({ impact: "data_exposure", reach: "user", evidence: "heuristic" }, [{ factor: "Data source", value: "Whether an attacker controls the value is not visible from the markup" }]),
        evidence: `${page.name} has ${plural(unescaped.length, "unescaped output")} and ${plural(merges.length, "URL parameter")} merged into script without encoding.`,
        measured: plural(total, "occurrence"),
        expected: "Escaped output; HTMLENCODE, JSENCODE or URLENCODE around merged values",
        risk: "An unescaped value controlled by an attacker runs as script in the victim's session.",
        impact: "Cross-site scripting against any user who opens the page.",
        remediation: "Remove escape=\"false\", or wrap the merge field in HTMLENCODE, JSENCODE or URLENCODE as fits where it is used.",
        validation: "Run a scan and the assessment again; the page should no longer be listed.",
      }),
    );
  }
  return out;
}

export function evaluateCode(ctx: RuleContext, only: ReadonlySet<string>): FindingCandidate[] {
  const scan = ctx.scan!;
  const pages = pageControllers(scan.vfPages);
  const classes = scan.classes.map((c) => prepare({ kind: "ApexClass", name: c.name, body: c.body, active: c.active !== false }, pages));
  const triggers = scan.triggers.map((t) => prepare({ kind: "ApexTrigger", name: t.name, body: t.body, object: t.objectName, active: t.active !== false }, pages));
  const out: FindingCandidate[] = [];
  for (const p of [...classes, ...triggers]) {
    if (p.test || p.hidden) continue;
    // A deactivated class or trigger does not run, so nothing about how it behaves is a risk. A credential in its
    // source is still readable by everyone who can read the code, so that check is the exception.
    if (p.active) {
      out.push(...loopFindings(p, only));
      if (only.has("Code.DynamicSoqlInjection")) out.push(...injectionFindings(p));
      out.push(...sharingFindings(p, only));
      if (only.has("Code.CrudFlsNotEnforced")) out.push(...fieldAccessFindings(p));
    }
    if (only.has("Code.HardcodedSecret")) out.push(...secretFindings(p));
    if (p.active && only.has("Code.CleartextEndpoint")) out.push(...endpointFindings(p));
    if (p.active && only.has("Code.HardcodedId")) out.push(...hardcodedIdFindings(p));
  }
  if (only.has("Code.MultipleTriggersPerObject")) out.push(...multipleTriggers(triggers));
  if (only.has("Code.ApexSizeLimit")) out.push(...sizeFinding([...classes, ...triggers]));
  if (only.has("Code.LwcUnsafeDom")) out.push(...lwcFindings(ctx));
  if (only.has("Code.VisualforceUnescapedOutput")) out.push(...visualforceFindings(ctx));
  return out;
}
