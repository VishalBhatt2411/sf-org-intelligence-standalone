import { describe, expect, it } from "vitest";
import { assertRuntimeConfig, missingProductionEnv, trustProxyHops } from "./runtimeConfig";

const FULL = {
  NODE_ENV: "production",
  DATABASE_URL: "postgresql://u:p@db:5432/app",
  FRONTEND_URL: "https://app.example.com",
  JWT_SECRET: "a",
  TOKEN_ENCRYPTION_KEY: "b",
  SF_CALLBACK_URL: "https://api.example.com/auth/salesforce/callback",
  SF_PROD_CLIENT_ID: "id",
  SF_PROD_CLIENT_SECRET: "secret",
};

describe("runtimeConfig", () => {
  it("accepts a complete production environment", () => {
    expect(missingProductionEnv(FULL)).toEqual([]);
    expect(() => assertRuntimeConfig(FULL)).not.toThrow();
  });

  it("names every missing setting, and treats blank values as missing", () => {
    const missing = missingProductionEnv({ ...FULL, JWT_SECRET: "  ", FRONTEND_URL: undefined });
    expect(missing).toEqual(["FRONTEND_URL", "JWT_SECRET"]);
    expect(() => assertRuntimeConfig({ ...FULL, JWT_SECRET: "" })).toThrow(/JWT_SECRET/);
  });

  it("needs a complete Salesforce credential pair for at least one environment", () => {
    expect(missingProductionEnv({ ...FULL, SF_PROD_CLIENT_SECRET: undefined })[0]).toMatch(/SF_PROD_CLIENT_ID/);
    expect(missingProductionEnv({ ...FULL, SF_PROD_CLIENT_ID: undefined, SF_PROD_CLIENT_SECRET: undefined, SF_SANDBOX_CLIENT_ID: "i", SF_SANDBOX_CLIENT_SECRET: "s" })).toEqual([]);
  });

  it("does not enforce anything outside production", () => {
    expect(() => assertRuntimeConfig({ NODE_ENV: "development" })).not.toThrow();
    expect(() => assertRuntimeConfig({})).not.toThrow();
  });

  it("reads TRUST_PROXY as a hop count and rejects anything else", () => {
    expect(trustProxyHops({})).toBe(false);
    expect(trustProxyHops({ TRUST_PROXY: "" })).toBe(false);
    expect(trustProxyHops({ TRUST_PROXY: "0" })).toBe(false);
    expect(trustProxyHops({ TRUST_PROXY: "1" })).toBe(1);
    expect(trustProxyHops({ TRUST_PROXY: "2" })).toBe(2);
    expect(() => trustProxyHops({ TRUST_PROXY: "true" })).toThrow(/number of reverse proxies/);
    expect(() => trustProxyHops({ TRUST_PROXY: "-1" })).toThrow();
  });
});
