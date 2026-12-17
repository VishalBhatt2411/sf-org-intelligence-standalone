import type { StoredNode } from "../graph/graphReadRepository";
import { ASSESSMENT_LIMITS, REQUIREMENT_LABEL, RULES } from "./catalog";
import { coverageByArea, describeSkipped, type AreaCoverage, type SkippedRule } from "./coverage";
import { runAssessment } from "./engine";
import { HealthNotFoundError } from "./errors";
import { applyTriage } from "./findings/findingTriage";
import { reopenLapsedAcceptances, syncFindings, type SyncOutcome } from "./findings/findingSync";
import { SYSTEM_ACTOR, isOverdue, isRiskAcceptanceExpired, type FindingEvent, type FindingRepository, type FindingRow, type StoredFinding } from "./findings/findingTypes";
import { exportCsv, filterRows, parseRemediationQuery, remediationPage, summarize, type RemediationPage, type RemediationRow, type RemediationSummary } from "./findings/remediation";
import { collectLiveEvidence, type LiveEvidence, type OrgSource } from "./orgSource";
import { BAND_GOOD, BAND_WARNING, computePosture, type Posture } from "./posture";
import type { AssessmentSnapshot, PostureStore, TrendPoint } from "./postureStore";
import type { ScanEvidence } from "./scanEvidence";
import { LEVELS, RUBRIC_STEPS, RUBRIC_VOCABULARY, SEVERITY_POINTS } from "./severity";
import { SECTION_INFO } from "./types";

// Runs the assessment and serves everything the Dashboard and Org Health show. There is one assessment, one
// finding store and one posture calculation; every screen reads from them, so no two screens can disagree.
// Everything is scoped to one connection.

export type AssessmentDeps = {
  findings: FindingRepository;
  store: PostureStore;
  // The latest completed scan's stored evidence, or null before the first scan.
  loadScan: (connectionId: string) => Promise<ScanEvidence | null>;
  // Opens the Salesforce reads for a connection. May throw (disconnected org): live rules are then not assessed.
  sourceFor: (connectionId: string) => Promise<OrgSource>;
  // Finds the graph node a finding is about, so the UI can open it in the Explorer.
  findNodes: (connectionId: string, keys: string[]) => Promise<StoredNode[]>;
  now?: () => Date;
};

const TREND_POINTS = 60;
const HISTORY_LIMIT = 100;
const NO_SYNC: SyncOutcome = { created: 0, refreshed: 0, reopened: 0, resolved: 0 };

export type FindingDetail = StoredFinding & { overdue: boolean; riskExpired: boolean };

export type Overview = {
  // False until the first assessment has run.
  assessed: boolean;
  assessedAt: string | null;
  scanAt: string | null;
  // Recomputed from the findings as they stand now, so triage (accepting a risk, marking a false positive) is
  // reflected at once rather than at the next assessment.
  posture: Posture;
  sync: SyncOutcome;
  rules: { total: number; assessed: number };
  skipped: SkippedRule[];
  areaCoverage: AreaCoverage[];
  coverage: AssessmentSnapshot["coverage"];
  facts: AssessmentSnapshot["facts"];
  findings: RemediationSummary;
};

export type Methodology = {
  score: { start: number; bands: { healthy: number; needsAttention: number }; points: Record<string, number>; rule: string[] };
  severity: typeof LEVELS;
  // How a severity is derived: the rules, and what each input value means.
  rubric: { steps: string[]; impact: Record<string, string>; reach: Record<string, string>; evidence: Record<string, string> };
  // How findings are grouped on the Dashboard; each group is exactly one filter of the Findings list.
  groups: Array<{ key: string; label: string; meaning: string }>;
  sections: Array<{ key: string; label: string; blurb: string }>;
  // What each kind of evidence is called, so a rule's `requires` can be shown in words.
  requirements: typeof REQUIREMENT_LABEL;
  // What the assessment cannot see.
  limits: string[];
  rules: typeof RULES;
};

export class AssessmentService {
  private readonly clock: () => Date;
  // One assessment per connection at a time; a second request shares the one in flight.
  private readonly running = new Map<string, Promise<AssessmentSnapshot>>();
  private readonly sweeping = new Map<string, Promise<void>>();

  constructor(private readonly deps: AssessmentDeps) {
    this.clock = deps.now ?? (() => new Date());
  }

  // ---- assessing ----

  private async liveEvidence(connectionId: string): Promise<LiveEvidence | null> {
    try {
      const source = await this.deps.sourceFor(connectionId);
      return await collectLiveEvidence(source, (what, err) => console.warn(`assessment: could not read ${what}:`, err instanceof Error ? err.message : String(err)));
    } catch (err) {
      console.warn("assessment: the org could not be reached for live checks:", err instanceof Error ? err.message : String(err));
      return null;
    }
  }

  private async execute(connectionId: string): Promise<AssessmentSnapshot> {
    const now = this.clock();
    const [scan, live] = await Promise.all([this.deps.loadScan(connectionId), this.liveEvidence(connectionId)]);
    const out = runAssessment(scan, live, now);
    const sync = await syncFindings(this.deps.findings, connectionId, out.candidates, {
      runId: scan?.scanId ?? null,
      now,
      clearableRuleKeys: new Set(out.clearable),
      knownRuleKeys: new Set(RULES.map((r) => r.key)),
    });
    const posture = computePosture(await this.rows(connectionId));
    const snapshot: AssessmentSnapshot = {
      at: now.toISOString(),
      scanId: scan?.scanId ?? null,
      scanAt: scan?.scannedAt?.toISOString() ?? null,
      posture,
      sync,
      rules: { total: RULES.length, assessed: out.ran.length },
      skipped: out.skipped,
      coverage: out.coverage,
      facts: out.facts,
    };
    await this.deps.store.save(connectionId, snapshot);
    return snapshot;
  }

  // Re-reads the org's live settings against the latest scan, applies the rules and brings the findings up to
  // date. Returns the snapshot it stored.
  assess(connectionId: string): Promise<AssessmentSnapshot> {
    const inFlight = this.running.get(connectionId);
    if (inFlight) return inFlight;
    const job = this.execute(connectionId).finally(() => this.running.delete(connectionId));
    this.running.set(connectionId, job);
    return job;
  }

  // After a scan. Nothing here may fail the scan, so errors are logged, not thrown.
  async assessAfterScan(connectionId: string): Promise<AssessmentSnapshot | null> {
    try {
      return await this.assess(connectionId);
    } catch (err) {
      console.warn("assessment after scan failed:", err instanceof Error ? err.message : String(err));
      return null;
    }
  }

  // ---- reading ----

  async overview(connectionId: string): Promise<Overview> {
    const [snapshot, rows] = await Promise.all([this.deps.store.latest(connectionId), this.rows(connectionId)]);
    const now = this.clock();
    return {
      assessed: snapshot !== null,
      assessedAt: snapshot?.at ?? null,
      scanAt: snapshot?.scanAt ?? null,
      posture: computePosture(rows),
      sync: snapshot?.sync ?? NO_SYNC,
      rules: snapshot?.rules ?? { total: RULES.length, assessed: 0 },
      skipped: describeSkipped(snapshot?.skipped ?? []),
      areaCoverage: coverageByArea(snapshot !== null, snapshot?.skipped ?? []),
      coverage: snapshot?.coverage ?? [],
      facts: snapshot?.facts ?? [],
      findings: summarize(rows, now),
    };
  }

  trend(connectionId: string): Promise<TrendPoint[]> {
    return this.deps.store.trend(connectionId, TREND_POINTS);
  }

  // The rules, the rubric and the score formula, exactly as the code applies them.
  methodology(): Methodology {
    return {
      score: {
        start: 100,
        bands: { healthy: BAND_GOOD, needsAttention: BAND_WARNING },
        points: SEVERITY_POINTS,
        rule: [
          "Only risks count; improvements are listed but never lower the score.",
          "Only findings still needing attention count; resolved, accepted and false-positive findings do not.",
          "Each rule deducts the points of its most severe finding, plus half of that again for every doubling of the number of findings, so repeating one problem cannot hide the rest.",
          "The score is 100 minus the deductions, never below 0.",
          "A critical finding makes the status At risk whatever the score, and a high finding keeps it from being Healthy. Medium and low findings alone never make it At risk.",
        ],
      },
      severity: LEVELS,
      rubric: { steps: RUBRIC_STEPS, ...RUBRIC_VOCABULARY },
      groups: [
        { key: "actNow", label: "Act now", meaning: "Critical and high risks." },
        { key: "plan", label: "Plan", meaning: "Medium and low risks." },
        { key: "improve", label: "Improve", meaning: "Improvements: housekeeping and retired features. Reported, never scored." },
      ],
      sections: Object.entries(SECTION_INFO).map(([key, v]) => ({ key, label: v.label, blurb: v.blurb })),
      requirements: REQUIREMENT_LABEL,
      limits: ASSESSMENT_LIMITS,
      rules: RULES,
    };
  }

  // ---- findings ----

  // Every read of findings goes through here. A risk acceptance whose expiry has passed is reopened first, so the
  // score, the counts and the queue never leave a lapsed decision hiding a risk.
  private async rows(connectionId: string, sections?: Parameters<FindingRepository["rows"]>[1]): Promise<FindingRow[]> {
    const rows = await this.deps.findings.rows(connectionId, sections);
    const now = this.clock();
    if (!rows.some((r) => isRiskAcceptanceExpired(r, now))) return rows;
    await this.reopenLapsed(connectionId);
    return this.deps.findings.rows(connectionId, sections);
  }

  // One sweep at a time per connection, so simultaneous reads do not each write the same history entries.
  private reopenLapsed(connectionId: string): Promise<void> {
    const inFlight = this.sweeping.get(connectionId);
    if (inFlight) return inFlight;
    const job = (async () => {
      await reopenLapsedAcceptances(this.deps.findings, connectionId, await this.deps.findings.rows(connectionId), this.clock());
    })().finally(() => this.sweeping.delete(connectionId));
    this.sweeping.set(connectionId, job);
    return job;
  }

  async listFindings(connectionId: string, raw: Record<string, unknown>): Promise<RemediationPage> {
    const query = parseRemediationQuery("section" in raw && !("sections" in raw) ? { ...raw, sections: raw.section } : raw);
    return remediationPage(await this.rows(connectionId, query.sections), query, this.clock());
  }

  async remediationSummary(connectionId: string): Promise<RemediationSummary> {
    return summarize(await this.rows(connectionId), this.clock());
  }

  async remediationCsv(connectionId: string, raw: Record<string, unknown>): Promise<{ csv: string; total: number; truncated: boolean }> {
    const query = parseRemediationQuery(raw);
    return exportCsv(await this.rows(connectionId, query.sections), query, this.clock());
  }

  private async mustGet(connectionId: string, id: string): Promise<StoredFinding> {
    const found = await this.deps.findings.get(connectionId, id);
    if (!found) throw new HealthNotFoundError("Finding not found");
    return found;
  }

  async finding(connectionId: string, id: string): Promise<FindingDetail> {
    const f = await this.mustGet(connectionId, id);
    const now = this.clock();
    return { ...f, overdue: isOverdue(f, now), riskExpired: isRiskAcceptanceExpired(f, now) };
  }

  // Other findings on the same component.
  async related(connectionId: string, id: string): Promise<RemediationRow[]> {
    const f = await this.mustGet(connectionId, id);
    const others = (await this.deps.findings.byComponent(connectionId, f.componentKey)).filter((r) => r.id !== id);
    return filterRows(others, { sort: "severity", direction: "desc", limit: others.length, offset: 0 }, this.clock());
  }

  async history(connectionId: string, id: string): Promise<FindingEvent[]> {
    await this.mustGet(connectionId, id);
    return this.deps.findings.events(connectionId, id, HISTORY_LIMIT);
  }

  // The graph node a finding is about. Findings about a setting, a permission or an org limit are not graph
  // components; those answer 404 and the UI shows no link.
  async navigate(connectionId: string, id: string): Promise<Pick<StoredNode, "nodeKey" | "typeKey" | "label" | "fqn">> {
    const f = await this.mustGet(connectionId, id);
    const [node] = f.componentKey.startsWith("org::") ? [] : await this.deps.findNodes(connectionId, [f.componentKey]);
    if (!node) throw new HealthNotFoundError("This finding is not about a component in the graph");
    return { nodeKey: node.nodeKey, typeKey: node.typeKey, label: node.label, fqn: node.fqn };
  }

  async triage(connectionId: string, id: string, body: unknown, actor: string): Promise<FindingDetail> {
    await applyTriage(this.deps.findings, connectionId, id, body, actor || SYSTEM_ACTOR, this.clock());
    return this.finding(connectionId, id);
  }
}
