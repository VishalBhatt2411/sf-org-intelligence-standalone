import { failedOutcome, okOutcome, type LiveEvidence, type PrivilegedGrant, type PrivilegedPermission } from "./orgSource";
import type { ScanEvidence } from "./scanEvidence";

// Builders for the rule and engine tests: a quiet org by default, so each test states only what it is about.

export const NOW = new Date("2026-12-17T12:00:00Z");
const daysAgo = (n: number): Date => new Date(NOW.getTime() - n * 86_400_000);

const ALL_SCAN_CATEGORIES = ["apex_classes", "triggers", "flows", "workflow_rules", "permissions", "sharing_model", "sharing_rules", "lwc", "visualforce_pages"];

export function scanOf(over: Partial<ScanEvidence> = {}): ScanEvidence {
  return {
    scanId: "scan-1",
    scannedAt: NOW,
    classes: [],
    triggers: [],
    flows: [],
    workflowRules: [],
    profiles: [],
    orgWideDefaults: [],
    sharingRules: [],
    lwc: [],
    vfPages: [],
    coverage: Object.fromEntries(ALL_SCAN_CATEGORIES.map((c) => [c, { coverage: "complete" as const, itemCount: 1, detail: null }])),
    ...over,
  };
}

export function liveOf(over: Partial<LiveEvidence> = {}): LiveEvidence {
  return {
    healthCheck: okOutcome({ score: 90, risks: [] }),
    privileged: okOutcome({ grants: [], truncated: false }),
    userCounts: okOutcome({ Standard: 40 }),
    limits: okOutcome({ DataStorageMB: { max: 1000, remaining: 800 }, FileStorageMB: { max: 1000, remaining: 800 } }),
    ...over,
  };
}

export const unreadable = failedOutcome("not permitted");

export function grant(userId: string, permission: PrivilegedPermission, over: Partial<PrivilegedGrant> = {}): PrivilegedGrant {
  return { userId, userName: `User ${userId}`, lastLogin: daysAgo(2), created: daysAgo(400), permission, via: "System Administrator", viaIsProfile: true, ...over };
}

export const apexClass = (name: string, body: string) => ({ name, body });
export const daysBefore = daysAgo;
