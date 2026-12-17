import { beforeEach, describe, expect, it, vi } from "vitest";

// What the OAuth callback does to the saved connection when a user signs in again.
// The database and jsforce are replaced by small fakes: only the persistence rules are under test.

type Row = { id: string; organizationId: string; sfOrgId: string; username: string; instanceUrl: string; accessToken: string; refreshToken: string; loginUrl: string; createdAt: Date };

const state = vi.hoisted(() => ({
  rows: [] as Row[],
  seq: 0,
  identity: { organization_id: "00D-A", username: "user@a.test" },
  tokens: { accessToken: "access-1", refreshToken: "refresh-1" as string | undefined },
}));

vi.mock("../prisma", () => ({
  prisma: {
    organization: { findFirst: async () => ({ id: "org-1" }), create: async () => ({ id: "org-1" }) },
    salesforceConnection: {
      findFirst: async ({ where }: { where: { organizationId: string; sfOrgId: string } }) =>
        state.rows.filter((r) => r.organizationId === where.organizationId && r.sfOrgId === where.sfOrgId).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null,
      deleteMany: async ({ where }: { where: { organizationId: string; id?: { not: string } } }) => {
        const before = state.rows.length;
        state.rows = state.rows.filter((r) => !(r.organizationId === where.organizationId && (!where.id || r.id !== where.id.not)));
        return { count: before - state.rows.length };
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => {
        const row = state.rows.find((r) => r.id === where.id)!;
        Object.assign(row, data);
        return row;
      },
      create: async ({ data }: { data: Omit<Row, "id" | "createdAt"> }) => {
        const row = { ...data, id: `conn-${++state.seq}`, createdAt: new Date(2026, 0, state.seq) } as Row;
        state.rows.push(row);
        return row;
      },
    },
  },
}));

vi.mock("./crypto", () => ({ encrypt: (s: string) => `enc(${s})`, decrypt: (s: string) => s.replace(/^enc\(|\)$/g, "") }));

vi.mock("jsforce", () => ({
  OAuth2: class {
    codeVerifier = "v";
  },
  Connection: class {
    instanceUrl = "https://a.my.salesforce.com";
    get accessToken() {
      return state.tokens.accessToken;
    }
    get refreshToken() {
      return state.tokens.refreshToken;
    }
    async authorize() {}
    async identity() {
      return state.identity;
    }
  },
}));

import { handleOAuthCallback } from "./salesforce";

beforeEach(() => {
  state.rows = [];
  state.seq = 0;
  state.identity = { organization_id: "00D-A", username: "user@a.test" };
  state.tokens = { accessToken: "access-1", refreshToken: "refresh-1" };
  process.env.SF_PROD_CLIENT_ID = "id";
  process.env.SF_PROD_CLIENT_SECRET = "secret";
  process.env.SF_CALLBACK_URL = "http://localhost:4000/auth/salesforce/callback";
});

describe("handleOAuthCallback", () => {
  it("creates a connection on the first sign-in", async () => {
    const conn = await handleOAuthCallback("code", "production");
    expect(state.rows).toHaveLength(1);
    expect(conn.sfOrgId).toBe("00D-A");
    expect(conn.refreshToken).toBe("enc(refresh-1)");
  });

  it("keeps the same connection row (and so its scan data) when the same org signs in again", async () => {
    const first = await handleOAuthCallback("code", "production");
    state.tokens = { accessToken: "access-2", refreshToken: "refresh-2" };
    const second = await handleOAuthCallback("code", "production");

    expect(second.id).toBe(first.id);
    expect(state.rows).toHaveLength(1);
    expect(state.rows[0].accessToken).toBe("enc(access-2)");
    expect(state.rows[0].refreshToken).toBe("enc(refresh-2)");
  });

  it("keeps the stored refresh token when Salesforce omits it on a repeat authorization", async () => {
    await handleOAuthCallback("code", "production");
    state.tokens = { accessToken: "access-2", refreshToken: undefined };
    await handleOAuthCallback("code", "production");

    expect(state.rows[0].accessToken).toBe("enc(access-2)");
    expect(state.rows[0].refreshToken).toBe("enc(refresh-1)");
  });

  it("records the user who signed in this time", async () => {
    await handleOAuthCallback("code", "production");
    state.identity = { organization_id: "00D-A", username: "other@a.test" };
    await handleOAuthCallback("code", "production");

    expect(state.rows).toHaveLength(1);
    expect(state.rows[0].username).toBe("other@a.test");
  });

  it("replaces the connection when a different Salesforce org signs in", async () => {
    const first = await handleOAuthCallback("code", "production");
    state.identity = { organization_id: "00D-B", username: "user@b.test" };
    const second = await handleOAuthCallback("code", "production");

    expect(second.id).not.toBe(first.id);
    expect(state.rows).toHaveLength(1);
    expect(state.rows[0].sfOrgId).toBe("00D-B");
  });

  it("collapses stray duplicate rows onto the newest connection of the same org", async () => {
    const oldest = await handleOAuthCallback("code", "production");
    state.rows.push({ ...oldest, id: "stray", createdAt: new Date(2000, 0, 1) });
    state.rows.push({ ...oldest, id: "other-org", sfOrgId: "00D-Z", createdAt: new Date(2026, 5, 1) });

    const again = await handleOAuthCallback("code", "production");

    expect(again.id).toBe(oldest.id);
    expect(state.rows.map((r) => r.id)).toEqual([oldest.id]);
  });
});
