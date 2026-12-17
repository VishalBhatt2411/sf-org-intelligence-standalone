import type { AccessGrant, UsageRef } from "../api/client";

// Pure helpers that turn the raw usage lists of the Components page into something a person can read.

const TYPE_LABELS: Record<string, [string, string]> = {
  ApexClass: ["Apex Class", "Apex Classes"],
  ApexTrigger: ["Trigger", "Triggers"],
  Flow: ["Flow", "Flows"],
  LightningWebComponent: ["Lightning Web Component", "Lightning Web Components"],
  SfObject: ["Object", "Objects"],
  SfField: ["Field", "Fields"],
  Profile: ["Profile", "Profiles"],
  PermissionSet: ["Permission Set", "Permission Sets"],
  ApexPage: ["Visualforce Page", "Visualforce Pages"],
  ApexComponent: ["Visualforce Component", "Visualforce Components"],
  WorkflowRule: ["Workflow Rule", "Workflow Rules"],
};

export function typeLabel(type: string, count: number): string {
  const [singular, plural] = TYPE_LABELS[type] || [type, `${type}s`];
  return count === 1 ? singular : plural;
}

export type RefGroup = { type: string; label: string; names: string[] };

// One group per component type, names de-duplicated and sorted, groups ordered by size then label.
export function groupRefs(refs: UsageRef[]): RefGroup[] {
  const byType = new Map<string, Set<string>>();
  for (const ref of refs) byType.set(ref.type, (byType.get(ref.type) ?? new Set()).add(ref.name));
  return [...byType.entries()]
    .map(([type, names]) => ({ type, label: typeLabel(type, names.size), names: [...names].sort((a, b) => a.localeCompare(b)) }))
    .sort((a, b) => b.names.length - a.names.length || a.label.localeCompare(b.label));
}

export type AccessGroup = { level: string; names: string[] };

// Who can touch a field, grouped by access level ("Read", "Edit"), profiles and permission sets together.
export function groupAccess(access: AccessGrant[]): AccessGroup[] {
  const byLevel = new Map<string, Set<string>>();
  for (const a of access) byLevel.set(a.level, (byLevel.get(a.level) ?? new Set()).add(a.name));
  return [...byLevel.entries()].map(([level, names]) => ({ level, names: [...names].sort((a, b) => a.localeCompare(b)) })).sort((a, b) => b.names.length - a.names.length);
}

export type DeleteRisk = { level: "low" | "medium" | "high"; label: string };

// Count-based: nothing uses it, a couple of things do, or many do.
export function deleteRiskFor(usedIn: UsageRef[]): DeleteRisk {
  if (usedIn.length === 0) return { level: "low", label: "Low risk to remove" };
  if (usedIn.length <= 2) return { level: "medium", label: "Medium risk to remove" };
  return { level: "high", label: "High risk to remove" };
}

export type FieldFilter = "all" | "used" | "unused";

export function filterFields<T extends { apiName: string; usedIn: UsageRef[] }>(fields: T[], search: string, filter: FieldFilter): T[] {
  const q = search.trim().toLowerCase();
  return fields.filter((f) => (!q || f.apiName.toLowerCase().includes(q)) && (filter === "all" || (filter === "used") === f.usedIn.length > 0));
}
