// Startup checks for a deployed backend. A misconfigured production server should refuse to start with a
// clear list of what is missing, rather than start and fail on the first request (or, for FRONTEND_URL, start
// with CORS wide open).

type Env = Record<string, string | undefined>;

const REQUIRED_IN_PRODUCTION = ["DATABASE_URL", "FRONTEND_URL", "JWT_SECRET", "TOKEN_ENCRYPTION_KEY", "SF_CALLBACK_URL"] as const;

const present = (env: Env, key: string): boolean => Boolean(env[key] && env[key]!.trim());

// Names of the settings a production boot cannot do without. Salesforce needs at least one environment's
// Connected App credentials (sandbox or production) as a pair.
export function missingProductionEnv(env: Env = process.env): string[] {
  const missing: string[] = REQUIRED_IN_PRODUCTION.filter((key) => !present(env, key));
  const hasPair = (prefix: string) => present(env, `${prefix}_CLIENT_ID`) && present(env, `${prefix}_CLIENT_SECRET`);
  if (!hasPair("SF_SANDBOX") && !hasPair("SF_PROD")) {
    missing.push("SF_PROD_CLIENT_ID + SF_PROD_CLIENT_SECRET (or the SF_SANDBOX_ pair)");
  }
  return missing;
}

// Throws in production when anything required is missing; does nothing in development, where the local
// Connected App auto-setup fills the Salesforce credentials in.
export function assertRuntimeConfig(env: Env = process.env): void {
  if (env.NODE_ENV !== "production") return;
  const missing = missingProductionEnv(env);
  if (missing.length > 0) {
    throw new Error(`Cannot start in production, missing configuration: ${missing.join(", ")}. See the Deployment section of the README.`);
  }
}

// Express "trust proxy" value from TRUST_PROXY: the number of reverse proxies in front of the backend.
// Needed so the rate limiter and secure cookies see the real client rather than the proxy. A bare `true` is
// refused on purpose: it trusts any X-Forwarded-For header a client sends, which defeats the rate limiter.
export function trustProxyHops(env: Env = process.env): number | false {
  const raw = env.TRUST_PROXY?.trim();
  if (!raw) return false;
  const hops = Number(raw);
  if (!Number.isInteger(hops) || hops < 0) {
    throw new Error(`TRUST_PROXY must be the number of reverse proxies in front of the backend (for example 1), got "${raw}".`);
  }
  return hops === 0 ? false : hops;
}
