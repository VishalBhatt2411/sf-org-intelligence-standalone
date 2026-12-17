import type { FindingCandidate } from "../types";
import { CLOSED_STATUSES, SYSTEM_ACTOR, fingerprintOf, isRiskAcceptanceExpired, type FindingRepository, type FindingRow, type NewFinding, type NewFindingEvent } from "./findingTypes";

export type SyncOptions = {
  runId: string | null;
  now: Date;
  // Rules that ran with all of their evidence. Only these may auto-resolve a finding they no longer raise: a
  // finding that is merely absent because its evidence could not be read is not evidence the problem went away.
  clearableRuleKeys: ReadonlySet<string>;
  // Every rule the assessment still defines. A stored finding from a rule that no longer exists is resolved, so
  // retiring a rule retires its findings instead of leaving them open forever.
  knownRuleKeys: ReadonlySet<string>;
};

export type SyncOutcome = { created: number; refreshed: number; reopened: number; resolved: number };

const DETECTION_FIELDS = ["ruleVersion", "kind", "componentType", "componentLabel", "title", "severity", "confidence", "score", "evidence", "measured", "expected", "explanation", "risk", "impact", "remediation", "validation", "factors", "reference"] as const;

const detection = (c: FindingCandidate) => Object.fromEntries(DETECTION_FIELDS.map((k) => [k, c[k]])) as Pick<FindingCandidate, (typeof DETECTION_FIELDS)[number]>;

// Brings the stored findings in line with what the latest assessment proposed:
//  - new candidate: stored as open;
//  - known candidate: detection fields refreshed, triage fields untouched; a resolved finding that is
//    detected again reopens (with a note in its evidence); risk_accepted and false_positive stay as they are;
//  - stored finding no longer proposed: auto-resolved if its rule ran with complete evidence (or no longer
//    exists), unless it is a false positive; nothing is deleted.
// Candidates sharing a fingerprint collapse to the last one.
export async function syncFindings(repo: FindingRepository, connectionId: string, candidates: FindingCandidate[], options: SyncOptions): Promise<SyncOutcome> {
  const { runId, now, clearableRuleKeys, knownRuleKeys } = options;
  const byFingerprint = new Map<string, FindingCandidate>();
  for (const c of candidates) byFingerprint.set(fingerprintOf(c.section, c.ruleKey, c.componentKey), c);

  const existing = new Map((await repo.syncView(connectionId)).map((e) => [e.fingerprint, e]));
  const outcome: SyncOutcome = { created: 0, refreshed: 0, reopened: 0, resolved: 0 };
  const fresh: NewFinding[] = [];
  const events: NewFindingEvent[] = [];

  for (const [fingerprint, candidate] of byFingerprint) {
    const known = existing.get(fingerprint);
    if (!known) {
      fresh.push({ ...candidate, fingerprint, lastRunId: runId, detectedAt: now });
      outcome.created += 1;
      continue;
    }
    if (known.status === "resolved") {
      const since = known.resolvedAt ? ` on ${known.resolvedAt.toISOString().slice(0, 10)}` : "";
      await repo.update(connectionId, known.id, { ...detection(candidate), evidence: `${candidate.evidence} Reopened: detected again after being resolved${since}.`, status: "open", resolvedAt: null, lastDetectedAt: now, lastRunId: runId });
      events.push({ findingId: known.id, field: "status", oldValue: "resolved", newValue: "open", changedBy: SYSTEM_ACTOR, changedAt: now });
      outcome.reopened += 1;
    } else {
      await repo.update(connectionId, known.id, { ...detection(candidate), lastDetectedAt: now, lastRunId: runId });
      outcome.refreshed += 1;
    }
  }

  if (fresh.length > 0) await repo.insertMany(connectionId, fresh);

  const gone = [...existing.entries()].filter(
    ([fp, e]) => !byFingerprint.has(fp) && e.status !== "resolved" && !CLOSED_STATUSES.includes(e.status) && (clearableRuleKeys.has(e.ruleKey) || !knownRuleKeys.has(e.ruleKey)),
  );
  if (gone.length > 0) {
    await repo.resolveMany(connectionId, gone.map(([, e]) => e.id), now, runId);
    for (const [, e] of gone) events.push({ findingId: e.id, field: "status", oldValue: e.status, newValue: "resolved", changedBy: SYSTEM_ACTOR, changedAt: now });
    outcome.resolved = gone.length;
  }

  if (events.length > 0) await repo.addEvents(events);
  return outcome;
}

// An accepted risk is accepted until its expiry date. When the date passes, the finding goes back to open (and the
// stale date is cleared, so accepting it again needs a new one), because otherwise a lapsed decision would keep
// hiding the risk from the score and from the queue. The history records both changes against the system.
export async function reopenLapsedAcceptances(
  repo: FindingRepository,
  connectionId: string,
  rows: Array<Pick<FindingRow, "id" | "status" | "riskAcceptanceExpiry">>,
  now: Date,
): Promise<number> {
  const lapsed = rows.filter((r) => isRiskAcceptanceExpired(r, now));
  if (lapsed.length === 0) return 0;
  const events: NewFindingEvent[] = [];
  for (const f of lapsed) {
    await repo.update(connectionId, f.id, { status: "open", riskAcceptanceExpiry: null });
    events.push({ findingId: f.id, field: "status", oldValue: "risk_accepted", newValue: "open", changedBy: SYSTEM_ACTOR, changedAt: now });
    events.push({ findingId: f.id, field: "riskAcceptanceExpiry", oldValue: f.riskAcceptanceExpiry!.toISOString(), newValue: null, changedBy: SYSTEM_ACTOR, changedAt: now });
  }
  await repo.addEvents(events);
  return lapsed.length;
}
