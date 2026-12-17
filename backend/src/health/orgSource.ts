import type { Connection } from "jsforce";

// The live Salesforce reads the assessment needs beyond what a scan stores: Salesforce's own Health Check,
// who actually holds powerful permissions, which kinds of users exist, and the org's limits. Behind an
// interface so the rules are tested against a fake and never see jsforce. A method throws when it cannot read
// what it was asked for; the engine records that as "not assessed" instead of treating it as a clean result.

// Permissions that let a holder read or change data outside the normal model, or change who can.
export const PRIVILEGED_PERMISSIONS = [
  "ModifyAllData",
  "ViewAllData",
  "ManageUsers",
  "ManageProfilesPermissionsets",
  "AuthorApex",
  "CustomizeApplication",
] as const;
export type PrivilegedPermission = (typeof PRIVILEGED_PERMISSIONS)[number];

export type HealthCheckRisk = {
  setting: string;
  group: string | null;
  // Salesforce's own grade: HIGH_RISK, MEDIUM_RISK, LOW_RISK, INFORMATIONAL or MEETS_STANDARD.
  riskType: string;
  orgValue: string | null;
  standardValue: string | null;
};

// One active user holding one privileged permission, and the profile or permission set it comes through.
export type PrivilegedGrant = { userId: string; userName: string; lastLogin: Date | null; created: Date | null; permission: PrivilegedPermission; via: string; viaIsProfile: boolean };

export type LimitValue = { max: number; remaining: number };

export interface OrgSource {
  healthCheck(): Promise<{ score: number | null; risks: HealthCheckRisk[] }>;
  // Active standard users holding a privileged permission. `truncated` when the ceiling cut the list.
  privilegedGrants(limit: number): Promise<{ grants: PrivilegedGrant[]; truncated: boolean }>;
  // Active users by Salesforce user type (Standard, Guest, PowerPartner, ...).
  userCounts(): Promise<Record<string, number>>;
  // The org's REST limits, by name.
  limits(): Promise<Record<string, LimitValue>>;
}

type Page<T> = { records: T[]; done?: boolean; nextRecordsUrl?: string };

async function queryAll<T>(first: Page<T>, more: (locator: string) => Promise<Page<T>>, max: number): Promise<{ records: T[]; truncated: boolean }> {
  const records = [...first.records];
  let page = first;
  while (!page.done && page.nextRecordsUrl && records.length < max) {
    page = await more(page.nextRecordsUrl);
    records.push(...page.records);
  }
  return { records: records.slice(0, max), truncated: records.length > max || Boolean(!page.done && page.nextRecordsUrl) };
}

const text = (v: unknown): string | null => (v === null || v === undefined || v === "" ? null : String(v));

const nested = (record: Record<string, unknown>, ...path: string[]): unknown => path.reduce<unknown>((acc, key) => (acc && typeof acc === "object" ? (acc as Record<string, unknown>)[key] : undefined), record);

export class JsforceOrgSource implements OrgSource {
  constructor(private readonly conn: Connection) {}

  async healthCheck() {
    const run = async <T extends Record<string, unknown>>(query: string) => queryAll<T>((await this.conn.tooling.query<T>(query)) as Page<T>, async (l) => (await this.conn.tooling.queryMore<T>(l)) as Page<T>, 5000);
    const [score, risks] = await Promise.all([
      run<{ Score: number | string | null }>("SELECT Score FROM SecurityHealthCheck"),
      run<Record<string, unknown>>("SELECT RiskType, Setting, SettingGroup, OrgValue, StandardValue FROM SecurityHealthCheckRisks"),
    ]);
    const raw = score.records[0]?.Score;
    const parsed = raw === null || raw === undefined ? null : Number(raw);
    return {
      score: parsed !== null && Number.isFinite(parsed) ? parsed : null,
      risks: risks.records.map((r) => ({ setting: String(r.Setting ?? ""), group: text(r.SettingGroup), riskType: String(r.RiskType ?? ""), orgValue: text(r.OrgValue), standardValue: text(r.StandardValue) })).filter((r) => r.setting.length > 0),
    };
  }

  async privilegedGrants(limit: number) {
    const flags = PRIVILEGED_PERMISSIONS.map((p) => `PermissionSet.Permissions${p}`);
    const soql =
      `SELECT AssigneeId, Assignee.Name, Assignee.LastLoginDate, Assignee.CreatedDate, PermissionSet.Label, PermissionSet.IsOwnedByProfile, PermissionSet.Profile.Name, ${flags.join(", ")} ` +
      `FROM PermissionSetAssignment WHERE Assignee.IsActive = true AND Assignee.UserType = 'Standard' AND (${flags.map((f) => `${f} = true`).join(" OR ")})`;
    const { records, truncated } = await queryAll<Record<string, unknown>>(
      (await this.conn.query<Record<string, unknown>>(soql)) as Page<Record<string, unknown>>,
      async (l) => (await this.conn.queryMore<Record<string, unknown>>(l)) as Page<Record<string, unknown>>,
      limit,
    );
    const grants: PrivilegedGrant[] = [];
    for (const r of records) {
      const viaIsProfile = nested(r, "PermissionSet", "IsOwnedByProfile") === true;
      const via = text(viaIsProfile ? nested(r, "PermissionSet", "Profile", "Name") : nested(r, "PermissionSet", "Label")) ?? "Unknown";
      const login = text(nested(r, "Assignee", "LastLoginDate"));
      const created = text(nested(r, "Assignee", "CreatedDate"));
      for (const permission of PRIVILEGED_PERMISSIONS) {
        if (nested(r, "PermissionSet", `Permissions${permission}`) !== true) continue;
        grants.push({ userId: String(r.AssigneeId), userName: text(nested(r, "Assignee", "Name")) ?? "Unknown user", lastLogin: login ? new Date(login) : null, created: created ? new Date(created) : null, permission, via, viaIsProfile });
      }
    }
    return { grants, truncated };
  }

  async userCounts() {
    const { records } = await queryAll<{ UserType: string; n: number }>(
      (await this.conn.query<{ UserType: string; n: number }>("SELECT UserType, COUNT(Id) n FROM User WHERE IsActive = true GROUP BY UserType")) as Page<{ UserType: string; n: number }>,
      async (l) => (await this.conn.queryMore<{ UserType: string; n: number }>(l)) as Page<{ UserType: string; n: number }>,
      1000,
    );
    return Object.fromEntries(records.map((r) => [String(r.UserType), Number(r.n)]));
  }

  async limits() {
    const raw = await this.conn.request<Record<string, { Max?: number; Remaining?: number }>>(`/services/data/v${this.conn.version}/limits`);
    const out: Record<string, LimitValue> = {};
    for (const [key, v] of Object.entries(raw ?? {})) {
      if (v && typeof v.Max === "number" && typeof v.Remaining === "number") out[key] = { max: v.Max, remaining: v.Remaining };
    }
    return out;
  }
}

// A read that may fail: the engine keeps the reason so the page can say what was not assessed and why.
export type Outcome<T> = { ok: true; value: T } | { ok: false; reason: string };
export const okOutcome = <T>(value: T): Outcome<T> => ({ ok: true, value });
export const failedOutcome = (reason: string): Outcome<never> => ({ ok: false, reason });

export type LiveEvidence = {
  healthCheck: Outcome<{ score: number | null; risks: HealthCheckRisk[] }>;
  privileged: Outcome<{ grants: PrivilegedGrant[]; truncated: boolean }>;
  userCounts: Outcome<Record<string, number>>;
  limits: Outcome<Record<string, LimitValue>>;
};

export const PRIVILEGED_CEILING = 20000;

// Reads everything; one failing read never stops the others.
export async function collectLiveEvidence(source: OrgSource, onError: (what: string, err: unknown) => void = () => undefined): Promise<LiveEvidence> {
  const attempt = async <T>(what: string, fn: () => Promise<T>): Promise<Outcome<T>> => {
    try {
      return okOutcome(await fn());
    } catch (err) {
      onError(what, err);
      return failedOutcome(err instanceof Error ? err.message.slice(0, 200) : "unknown error");
    }
  };
  const [healthCheck, privileged, userCounts, limits] = await Promise.all([
    attempt("Health Check", () => source.healthCheck()),
    attempt("privileged permission holders", () => source.privilegedGrants(PRIVILEGED_CEILING)),
    attempt("user counts", () => source.userCounts()),
    attempt("limits", () => source.limits()),
  ]);
  return { healthCheck, privileged, userCounts, limits };
}
