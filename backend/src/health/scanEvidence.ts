import type { PrismaClient } from "@prisma/client";
import { typeKeyOf } from "../graph/keys";

// What the latest completed scan stored, trimmed to what the rules read. The rules are pure functions of this
// and the live evidence, so they can be tested without a database.

export type ScanCoverage = "complete" | "partial" | "degraded";

export type ProfileEvidence = {
  name: string;
  // Salesforce user license behind the profile; "Guest User License" marks a site's guest profile.
  userLicense: string | null;
  custom: boolean;
  objects: Array<{ object: string; read: boolean; create: boolean; edit: boolean; delete: boolean }>;
};

export type ScanEvidence = {
  scanId: string;
  scannedAt: Date | null;
  // `active` is false for code Salesforce reports as Inactive or Deleted: it is still in the org but never runs.
  // Absent means active, which is also what is assumed when the status could not be read.
  classes: Array<{ name: string; body: string; active?: boolean }>;
  triggers: Array<{ name: string; objectName: string; body: string; active?: boolean }>;
  flows: Array<{ apiName: string; label: string; status: string; triggerType: string | null; objectName: string | null; definition: Record<string, unknown> | null }>;
  workflowRules: Array<{ objectName: string; name: string; active: boolean }>;
  profiles: ProfileEvidence[];
  orgWideDefaults: Array<{ apiName: string; internal: string; external: string | null }>;
  sharingRules: Array<{ name: string; objectName: string; ruleType: string; accessLevel: string }>;
  lwc: Array<{ apiName: string; source: string }>;
  vfPages: Array<{ name: string; markup: string }>;
  // How completely each scan section ran; a section that did not run completely cannot clear its findings.
  coverage: Record<string, { coverage: ScanCoverage | null; itemCount: number; detail: string | null }>;
};

const flag = (v: unknown): boolean => v === true || v === "true";
const asArray = <T>(v: T | T[] | undefined | null): T[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);

function profileOf(name: string, json: unknown): ProfileEvidence {
  const p = (json ?? {}) as { userLicense?: unknown; custom?: unknown; objectPermissions?: unknown };
  return {
    name: decodeURIComponent(name),
    userLicense: typeof p.userLicense === "string" ? p.userLicense : null,
    custom: flag(p.custom),
    objects: asArray(p.objectPermissions as Array<Record<string, unknown>> | undefined).map((o) => ({
      object: String(o.object ?? ""),
      read: flag(o.allowRead),
      create: flag(o.allowCreate),
      edit: flag(o.allowEdit),
      delete: flag(o.allowDelete),
    })),
  };
}

const safeDecode = (s: string): string => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

type ApexNode = { typeKey: string; label: string; namespace: string | null; attributes: unknown };

// The unmanaged classes and triggers whose status Salesforce reports as anything but Active (Inactive, Deleted). The
// status is not on the Apex tables; the scan's graph keeps it on each component. Packaged code is not judged either
// way, and a component whose status is unknown is left out, so it is treated as active.
export function inactiveApexNames(nodes: ApexNode[]): { classes: Set<string>; triggers: Set<string> } {
  const out = { classes: new Set<string>(), triggers: new Set<string>() };
  for (const n of nodes) {
    const target = n.typeKey === typeKeyOf("ApexClass") ? out.classes : n.typeKey === typeKeyOf("ApexTrigger") ? out.triggers : null;
    if (!target || n.namespace) continue;
    const status = n.attributes && typeof n.attributes === "object" ? (n.attributes as { status?: unknown }).status : undefined;
    if (typeof status === "string" && status.trim() !== "" && status.trim().toLowerCase() !== "active") target.add(n.label);
  }
  return out;
}

export async function loadScanEvidence(db: PrismaClient, connectionId: string): Promise<ScanEvidence | null> {
  const scan = await db.scan.findFirst({ where: { connectionId, status: { in: ["completed", "completed_with_errors"] } }, orderBy: { startedAt: "desc" } });
  if (!scan) return null;
  const scanId = scan.id;
  const [classes, triggers, apexNodes, flows, workflowRules, profiles, owd, sharingRules, lwc, vf, results] = await Promise.all([
    db.apexClass.findMany({ where: { scanId }, select: { name: true, body: true } }),
    db.apexTrigger.findMany({ where: { scanId }, select: { name: true, objectName: true, body: true } }),
    // Only components this scan saw: if the graph stage failed, nothing matches and everything is taken as active.
    db.graphNode.findMany({ where: { connectionId, lastSeenScanId: scanId, typeKey: { in: [typeKeyOf("ApexClass"), typeKeyOf("ApexTrigger")] } }, select: { typeKey: true, label: true, namespace: true, attributes: true } }),
    db.flow.findMany({ where: { scanId }, select: { apiName: true, label: true, status: true, triggerType: true, objectName: true, definition: true } }),
    db.workflowRule.findMany({ where: { scanId }, select: { objectName: true, name: true, active: true } }),
    db.profile.findMany({ where: { scanId }, select: { name: true, permJson: true } }),
    db.orgWideDefault.findMany({ where: { scanId }, select: { apiName: true, internalSharingModel: true, externalSharingModel: true } }),
    db.sharingRule.findMany({ where: { scanId }, select: { name: true, objectName: true, ruleType: true, accessLevel: true } }),
    db.lwcComponent.findMany({ where: { scanId }, select: { apiName: true, source: true } }),
    db.visualforcePage.findMany({ where: { scanId }, select: { name: true, markup: true } }),
    db.scanResult.findMany({ where: { scanId }, select: { category: true, itemCount: true, coverage: true, coverageDetail: true } }),
  ]);
  const inactive = inactiveApexNames(apexNodes);
  return {
    scanId,
    scannedAt: scan.finishedAt ?? scan.startedAt,
    classes: classes.map((c) => ({ ...c, active: !inactive.classes.has(c.name) })),
    triggers: triggers.map((t) => ({ ...t, active: !inactive.triggers.has(t.name) })),
    flows: flows.map((f) => ({ ...f, definition: (f.definition as Record<string, unknown> | null) ?? null })),
    workflowRules,
    profiles: profiles.map((p) => profileOf(p.name, p.permJson)),
    orgWideDefaults: owd.map((o) => ({ apiName: o.apiName, internal: o.internalSharingModel, external: o.externalSharingModel })),
    sharingRules,
    lwc,
    vfPages: vf,
    coverage: Object.fromEntries(
      results.map((r) => [r.category, { coverage: r.coverage === "complete" || r.coverage === "partial" || r.coverage === "degraded" ? r.coverage : null, itemCount: r.itemCount, detail: r.coverageDetail ? safeDecode(r.coverageDetail) : null }]),
    ),
  };
}
