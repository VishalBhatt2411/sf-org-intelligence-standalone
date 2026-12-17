import type { Prisma, PrismaClient } from "@prisma/client";
import type { CoverageItem, Fact } from "./engine";
import type { SyncOutcome } from "./findings/findingSync";
import type { Posture, PostureStatus } from "./posture";

// The record of each assessment: the posture it produced, what changed since the one before, and how much of
// the org it could actually see. The series of these is the trend, and the newest is what the Dashboard shows.

export const SNAPSHOTS_KEPT = 100;
export const POSTURE_SECTION = "posture";

export type AssessmentSnapshot = {
  at: string;
  scanId: string | null;
  scanAt: string | null;
  posture: Posture;
  sync: SyncOutcome;
  rules: { total: number; assessed: number };
  skipped: Array<{ ruleKey: string; missing: string[] }>;
  coverage: CoverageItem[];
  facts: Fact[];
};

export type TrendPoint = { at: string; score: number; status: PostureStatus; actNow: number };

export interface PostureStore {
  save(connectionId: string, snapshot: AssessmentSnapshot): Promise<void>;
  latest(connectionId: string): Promise<AssessmentSnapshot | null>;
  // Oldest first, ready to plot.
  trend(connectionId: string, limit: number): Promise<TrendPoint[]>;
}

const point = (s: AssessmentSnapshot): TrendPoint => ({ at: s.at, score: s.posture.score, status: s.posture.status, actNow: s.posture.buckets.actNow });

export class PrismaPostureStore implements PostureStore {
  constructor(private readonly db: PrismaClient) {}

  async save(connectionId: string, snapshot: AssessmentSnapshot): Promise<void> {
    await this.db.orgHealthSnapshot.create({
      data: { connectionId, section: POSTURE_SECTION, score: snapshot.posture.score, severity: snapshot.posture.status, result: snapshot as unknown as Prisma.InputJsonValue, createdAt: new Date(snapshot.at) },
    });
    const old = await this.db.orgHealthSnapshot.findMany({ where: { connectionId, section: POSTURE_SECTION }, orderBy: { createdAt: "desc" }, skip: SNAPSHOTS_KEPT, select: { id: true } });
    if (old.length > 0) await this.db.orgHealthSnapshot.deleteMany({ where: { connectionId, id: { in: old.map((o) => o.id) } } });
  }

  async latest(connectionId: string): Promise<AssessmentSnapshot | null> {
    const row = await this.db.orgHealthSnapshot.findFirst({ where: { connectionId, section: POSTURE_SECTION }, orderBy: { createdAt: "desc" } });
    return row ? (row.result as unknown as AssessmentSnapshot) : null;
  }

  async trend(connectionId: string, limit: number): Promise<TrendPoint[]> {
    const rows = await this.db.orgHealthSnapshot.findMany({ where: { connectionId, section: POSTURE_SECTION }, orderBy: { createdAt: "desc" }, take: limit, select: { result: true } });
    return rows.reverse().map((r) => point(r.result as unknown as AssessmentSnapshot));
  }
}

// Test double.
export class InMemoryPostureStore implements PostureStore {
  readonly rows: Array<{ connectionId: string; snapshot: AssessmentSnapshot }> = [];

  async save(connectionId: string, snapshot: AssessmentSnapshot): Promise<void> {
    this.rows.push({ connectionId, snapshot });
  }

  private mine(connectionId: string) {
    return this.rows.filter((r) => r.connectionId === connectionId).map((r) => r.snapshot);
  }

  async latest(connectionId: string): Promise<AssessmentSnapshot | null> {
    return this.mine(connectionId).at(-1) ?? null;
  }

  async trend(connectionId: string, limit: number): Promise<TrendPoint[]> {
    return this.mine(connectionId).slice(-limit).map(point);
  }
}
