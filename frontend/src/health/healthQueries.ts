import { useQuery } from "@tanstack/react-query";
import type { HealthApi } from "./healthApi";

// The queries every assessment screen shares. Keys are defined once, under the "health" prefix, so the Dashboard,
// Org Health and the Findings page read the same cached answer and one invalidation refreshes all of them.

export const healthKeys = {
  all: ["health"] as const,
  overview: (key: string) => ["health", "overview", key] as const,
  trend: (key: string) => ["health", "trend", key] as const,
  methodology: (key: string) => ["health", "methodology", key] as const,
  list: (key: string, filters: unknown) => ["health", "list", key, filters] as const,
  finding: (id: string | null) => ["health", "finding", id] as const,
};

export const useOverview = (api: HealthApi) => useQuery({ queryKey: healthKeys.overview(api.key), queryFn: () => api.overview() });
export const useTrend = (api: HealthApi) => useQuery({ queryKey: healthKeys.trend(api.key), queryFn: () => api.trend() });
// The rules and the rubric only change with a new version of the app, so they are read once.
export const useMethodology = (api: HealthApi) => useQuery({ queryKey: healthKeys.methodology(api.key), queryFn: () => api.methodology(), staleTime: Infinity });
