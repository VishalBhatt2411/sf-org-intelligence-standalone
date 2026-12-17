import { namespaceFromApiName, nodeKeyFor } from "../../graph/keys";
import type { PrivilegedGrant, PrivilegedPermission } from "../orgSource";
import { judge } from "../severity";
import type { FindingCandidate } from "../types";
import { candidate, listOf, orgKey, percent, plural, type RuleContext } from "./build";

const PERMISSION_LABEL: Record<PrivilegedPermission, string> = {
  ModifyAllData: "Modify All Data",
  ViewAllData: "View All Data",
  ManageUsers: "Manage Users",
  ManageProfilesPermissionsets: "Manage Profiles and Permission Sets",
  AuthorApex: "Author Apex",
  CustomizeApplication: "Customize Application",
};

// The permissions that read or change data without regard to sharing, or change who can: an inactive account
// holding one is a High; Author Apex and Customize Application are administrative but narrower.
const CORE: readonly PrivilegedPermission[] = ["ModifyAllData", "ViewAllData", "ManageUsers", "ManageProfilesPermissionsets"];

export const HOLDER_GUIDELINE = 5;
export const WIDE_HOLDER_COUNT = 10;
export const WIDE_HOLDER_SHARE = 0.25;
export const DORMANT_DAYS = 90;
const DAY_MS = 86_400_000;

// Which user types are people outside the company.
const EXTERNAL_USER_TYPES = ["Guest", "PowerPartner", "PowerCustomerSuccess", "CustomerSuccess", "CspLitePortal"];

// Objects whose sharing default an administrator can change: every custom object, plus these standard ones. Any
// other standard object reports a fixed value that is not a sharing setting at all (Product2 and Payment read
// "Public Read/Write" for everyone), so a finding about it would be noise nobody can act on.
const CONFIGURABLE_STANDARD = ["Account", "Contact", "Lead", "Opportunity", "Case", "Contract", "Order", "Asset", "Campaign"];
export const isConfigurableObject = (apiName: string): boolean => /__c$/i.test(apiName) || CONFIGURABLE_STANDARD.includes(apiName);

const GUEST_SENSITIVE = ["Account", "Contact", "Lead", "Case", "Opportunity", "Contract", "Order", "User"];
const GUEST_LICENSE = "Guest User License";

// The graph node of an object, so a finding about its sharing default opens it in the Explorer.
const objectKeyOf = (apiName: string): string => nodeKeyFor("CustomObject", namespaceFromApiName(apiName), apiName);

const uniqueUsers = (grants: PrivilegedGrant[]) => [...new Map(grants.map((g) => [g.userId, g])).values()];

function bySource(grants: PrivilegedGrant[]): string {
  const counts = new Map<string, Set<string>>();
  for (const g of grants) counts.set(g.via, (counts.get(g.via) ?? new Set()).add(g.userId));
  const parts = [...counts.entries()].sort((a, b) => b[1].size - a[1].size).map(([via, users]) => `${via} (${users.size})`);
  return listOf(parts, 5);
}

function privilegedSpread(ctx: RuleContext): FindingCandidate[] {
  const privileged = ctx.live?.privileged;
  const counts = ctx.live?.userCounts;
  if (!privileged?.ok || !counts?.ok) return [];
  const standard = counts.value.Standard ?? 0;
  const out: FindingCandidate[] = [];
  for (const permission of Object.keys(PERMISSION_LABEL) as PrivilegedPermission[]) {
    const grants = privileged.value.grants.filter((g) => g.permission === permission);
    const users = uniqueUsers(grants);
    if (users.length <= HOLDER_GUIDELINE) continue;
    const share = standard > 0 ? users.length / standard : 1;
    // Widespread Modify All Data is a confirmed privilege problem; anything less is a judgement call.
    const wide = permission === "ModifyAllData" && (users.length > WIDE_HOLDER_COUNT || share >= WIDE_HOLDER_SHARE);
    const label = PERMISSION_LABEL[permission];
    const rated = judge(
      { impact: permission === "ViewAllData" ? "data_exposure" : "privilege", reach: "internal", evidence: wide ? "confirmed" : "strong" },
      [{ factor: "Holders", value: `${users.length} of ${standard} active users (${percent(users.length, standard)}%), against a guideline of ${HOLDER_GUIDELINE} or fewer` }],
    );
    out.push(
      candidate("Access.PrivilegedPermissionSpread", {
        componentKey: orgKey("permission", permission),
        componentType: "Permission",
        componentLabel: label,
        title: `${label} is held by ${users.length} active users`,
        rated,
        evidence: `${plural(users.length, "active user")} (${percent(users.length, standard)}% of ${standard}) hold ${label}, through: ${bySource(grants)}.${privileged.value.truncated ? " The list was cut at its ceiling, so the real number may be higher." : ""}`,
        measured: `${users.length} holders (${percent(users.length, standard)}%)`,
        expected: `${HOLDER_GUIDELINE} or fewer holders`,
        risk: `Each holder can ${permission === "ViewAllData" ? "read every record in the org" : permission === "ModifyAllData" ? "read, change and delete every record in the org" : permission === "AuthorApex" || permission === "CustomizeApplication" ? "change the org's code and configuration" : "change who can access what"}, regardless of sharing.`,
        impact: `Taking over any one of ${users.length} accounts gives that access.`,
        remediation: `Keep ${label} on a small administrator group. Review which of these users need it, remove it from profiles that carry it, and grant it through a narrowly assigned permission set where it is needed.`,
        validation: "Run the assessment again; the holder count should fall to the guideline or below.",
      }),
    );
  }
  return out;
}

function dormantPrivileged(ctx: RuleContext): FindingCandidate[] {
  const privileged = ctx.live?.privileged;
  if (!privileged?.ok) return [];
  const cutoff = ctx.now.getTime() - DORMANT_DAYS * DAY_MS;
  const byUser = new Map<string, PrivilegedGrant[]>();
  for (const g of privileged.value.grants) {
    // A user who has never logged in is measured from when the account was created.
    const lastSeen = g.lastLogin ?? g.created;
    if (!lastSeen || lastSeen.getTime() >= cutoff) continue;
    byUser.set(g.userId, [...(byUser.get(g.userId) ?? []), g]);
  }
  const out: FindingCandidate[] = [];
  for (const [userId, grants] of byUser) {
    const permissions = [...new Set(grants.map((g) => g.permission))];
    const core = permissions.some((p) => CORE.includes(p));
    const { userName, lastLogin, created } = grants[0];
    const lastSeen = (lastLogin ?? created)!;
    const days = Math.floor((ctx.now.getTime() - lastSeen.getTime()) / DAY_MS);
    const since = lastLogin ? `last logged in ${lastLogin.toISOString().slice(0, 10)} (${days} days ago)` : `has never logged in (created ${days} days ago)`;
    const rated = judge({ impact: "privilege", reach: "internal", evidence: core ? "confirmed" : "strong" }, [{ factor: "Inactivity", value: `${days} days without a login, against a ${DORMANT_DAYS}-day limit` }]);
    out.push(
      candidate("Access.DormantPrivilegedUsers", {
        componentKey: orgKey("user", userId),
        componentType: "User",
        componentLabel: userName,
        title: `${userName} holds powerful permissions but has been inactive for ${days} days`,
        rated,
        evidence: `${userName} ${since} and holds ${permissions.map((p) => PERMISSION_LABEL[p]).join(", ")} through ${listOf([...new Set(grants.map((g) => g.via))], 4)}.`,
        measured: `${days} days inactive`,
        expected: `Powerful permissions only on accounts used in the last ${DORMANT_DAYS} days`,
        risk: "An unused account with administrator-level access is easy to take over unnoticed.",
        impact: `Whoever gets into this account inherits ${permissions.map((p) => PERMISSION_LABEL[p]).join(", ")}.`,
        // Freezing an account blocks the login but leaves it active, and this rule lists active users, so freezing would
        // not make the finding go away. Deactivating, removing the permission or a fresh login does.
        remediation: "Deactivate the account if the person has left, or remove the permission if the account is still needed. If it is, have the owner log in, or review whether it should hold the permission at all.",
        validation: "Run the assessment again; the user should no longer be listed once the account is deactivated, the permission is removed or the user has logged in.",
      }),
    );
  }
  return out;
}

function guestAccess(ctx: RuleContext): FindingCandidate[] {
  const out: FindingCandidate[] = [];
  for (const profile of ctx.scan!.profiles.filter((p) => p.userLicense === GUEST_LICENSE)) {
    const writes = profile.objects.filter((o) => o.edit || o.delete).map((o) => o.object);
    // Create alone is not listed: a contact-us or web-to-lead form needs it, and a record a guest creates is not one
    // they can read back, so it exposes nothing that exists.
    const reads = profile.objects.filter((o) => o.read && GUEST_SENSITIVE.includes(o.object)).map((o) => o.object);
    if (writes.length === 0 && reads.length === 0) continue;
    // Edit and Delete on a guest profile are read straight from the profile and reachable by anyone on the internet.
    // Read on a business object is an exposure only if a sharing rule lets guests see records, so it is a strong
    // indication rather than proof.
    const rated = writes.length > 0 ? judge({ impact: "data_exposure", reach: "external", evidence: "confirmed" }) : judge({ impact: "data_exposure", reach: "external", evidence: "strong" });
    const parts = [writes.length > 0 ? `can edit or delete records of ${listOf(writes)}` : "", reads.length > 0 ? `can read ${listOf(reads)}` : ""].filter(Boolean);
    out.push(
      candidate("Access.GuestObjectAccess", {
        componentKey: orgKey("profile", profile.name),
        componentType: "Guest Profile",
        componentLabel: profile.name,
        title: writes.length > 0 ? `Guest profile ${profile.name} can change records` : `Guest profile ${profile.name} can read business data`,
        rated,
        evidence: `The guest profile "${profile.name}" ${parts.join(" and ")}. Guest users are unauthenticated.`,
        measured: parts.join("; "),
        expected: "Guests limited to the minimum the site needs, with no Edit or Delete",
        risk: "Guest users need no login, so anything their profile can reach is reachable from the internet.",
        impact: "Records of these objects that guest sharing rules or the site expose can be read, or changed, by anyone.",
        remediation: "Remove Edit and Delete from the guest profile, remove Read on objects the site does not need, and review guest sharing rules for the rest.",
        validation: "Run a scan and the assessment again; the profile should no longer list these objects.",
      }),
    );
  }
  return out;
}

function hasExternalUsers(counts: Record<string, number>): { count: number; types: string[] } {
  const types = EXTERNAL_USER_TYPES.filter((t) => (counts[t] ?? 0) > 0);
  return { count: types.reduce((a, t) => a + (counts[t] ?? 0), 0), types };
}

function externalDefaultOpen(ctx: RuleContext): FindingCandidate[] {
  const counts = ctx.live?.userCounts;
  if (!counts?.ok) return [];
  const external = hasExternalUsers(counts.value);
  // No external users means the external default governs nobody; reporting it would be a finding about nothing.
  if (external.count === 0) return [];
  const out: FindingCandidate[] = [];
  for (const owd of ctx.scan!.orgWideDefaults) {
    if (!isConfigurableObject(owd.apiName) || !owd.external) continue;
    if (owd.external !== "Read" && owd.external !== "ReadWrite") continue;
    const writable = owd.external === "ReadWrite";
    const rated = judge({ impact: "data_exposure", reach: "external", evidence: writable ? "strong" : "heuristic" }, [{ factor: "Applies because", value: `${plural(external.count, "active external user")} (${external.types.join(", ")})` }]);
    const label = writable ? "Public Read/Write" : "Public Read Only";
    out.push(
      candidate("Access.ExternalDefaultOpen", {
        componentKey: objectKeyOf(owd.apiName),
        componentType: "Object sharing default",
        componentLabel: owd.apiName,
        title: `${owd.apiName} external default is ${label}`,
        rated,
        evidence: `The external sharing default for ${owd.apiName} is ${label} and the org has ${plural(external.count, "active external user")}. Internal default: ${owd.internal}.`,
        measured: label,
        expected: "Private (grant access with sharing rules)",
        risk: writable ? "Every external user can read and edit every record of this object." : "Every external user can read every record of this object.",
        impact: "Community, partner and portal users see records belonging to other customers unless something narrows access.",
        remediation: "Set the external default to Private and share records with external users through sharing sets, share groups or sharing rules.",
        validation: "Run a scan and the assessment again; the external default should read Private.",
      }),
    );
  }
  return out;
}

function internalDefaultOpen(ctx: RuleContext): FindingCandidate[] {
  // Objects a package defines (`ns__Thing__c`) are the vendor's design, not a choice made in this org, so they are not
  // listed here; the external-default rule still covers them, because outsiders are affected whoever chose it. A
  // namespace may itself contain an underscore (`mkto_si__Lead_Score__c`), so it is told from an object's own name by
  // the number of `__` separators, as everywhere else in the app.
  const open = ctx.scan!.orgWideDefaults.filter((o) => isConfigurableObject(o.apiName) && namespaceFromApiName(o.apiName) === null && (o.internal === "ReadWrite" || o.internal === "ReadWriteTransfer"));
  if (open.length === 0) return [];
  const names = open.map((o) => o.apiName).sort();
  return [
    candidate("Access.InternalDefaultOpen", {
      componentKey: orgKey("owd", "internal-open"),
      componentType: "Sharing default",
      componentLabel: `${open.length} objects`,
      title: `${plural(open.length, "object")} let every internal user edit every record`,
      rated: judge({ impact: "maintainability", reach: "internal", evidence: "confirmed" }),
      evidence: `Internal default is Public Read/Write on: ${listOf(names, 12)}.`,
      measured: `${open.length} objects`,
      expected: "A deliberate choice for each object that holds customer or financial data",
      risk: "The most open default: no record is hidden from any internal user.",
      impact: "Only matters if some of these objects hold data not every employee should see.",
      remediation: "For objects that hold sensitive data, set the internal default to Private or Public Read Only and open access back up with sharing rules or roles.",
      validation: "Run a scan and the assessment again; the objects you changed should drop out of the list.",
    }),
  ];
}

export function evaluateAccess(ctx: RuleContext, only: ReadonlySet<string>): FindingCandidate[] {
  return [
    ...(only.has("Access.PrivilegedPermissionSpread") ? privilegedSpread(ctx) : []),
    ...(only.has("Access.DormantPrivilegedUsers") ? dormantPrivileged(ctx) : []),
    ...(only.has("Access.GuestObjectAccess") ? guestAccess(ctx) : []),
    ...(only.has("Access.ExternalDefaultOpen") ? externalDefaultOpen(ctx) : []),
    ...(only.has("Access.InternalDefaultOpen") ? internalDefaultOpen(ctx) : []),
  ];
}

