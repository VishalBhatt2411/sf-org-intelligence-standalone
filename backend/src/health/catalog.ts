import type { FindingKind, FindingSection } from "./types";

// Every rule the assessment can raise, in one place: what it looks for, why that matters, how its severity is
// decided and what evidence it needs. The rules in rules/ look their metadata up here, and the Methodology view
// in the app is generated from this list, so what a person reads is what the code does.

// Evidence a rule depends on. A rule whose evidence could not be read is "not assessed": it neither reports
// nor clears findings, so a failed read is never mistaken for a clean org.
export type Requirement =
  | "scan:apex"
  | "scan:triggers"
  | "scan:flows"
  | "scan:workflow"
  | "scan:profiles"
  | "scan:sharing"
  | "scan:lwc"
  | "scan:vf"
  | "live:healthCheck"
  | "live:privileged"
  | "live:userCounts"
  | "live:limits";

export const REQUIREMENT_LABEL: Record<Requirement, string> = {
  "scan:apex": "Apex classes (from the scan)",
  "scan:triggers": "Apex triggers (from the scan)",
  "scan:flows": "Flows (from the scan)",
  "scan:workflow": "Workflow rules (from the scan)",
  "scan:profiles": "Profiles (from the scan)",
  "scan:sharing": "Sharing defaults (from the scan)",
  "scan:lwc": "Lightning components (from the scan)",
  "scan:vf": "Visualforce pages (from the scan)",
  "live:healthCheck": "Salesforce Health Check (read live)",
  "live:privileged": "Holders of powerful permissions (read live)",
  "live:userCounts": "User types (read live)",
  "live:limits": "Org limits (read live)",
};

// The scan sections each scan requirement reads; all of them must have completed for the rule to clear findings.
export const SCAN_CATEGORIES: Record<Extract<Requirement, `scan:${string}`>, string[]> = {
  "scan:apex": ["apex_classes"],
  "scan:triggers": ["triggers"],
  "scan:flows": ["flows"],
  "scan:workflow": ["workflow_rules"],
  "scan:profiles": ["permissions"],
  "scan:sharing": ["sharing_model", "sharing_rules"],
  "scan:lwc": ["lwc"],
  "scan:vf": ["visualforce_pages"],
};

// What the assessment cannot see, stated plainly. Shown on the Methodology view next to the rules, so nobody
// mistakes a clean result for a guarantee.
export const ASSESSMENT_LIMITS: string[] = [
  "Code checks read source text; they do not run it. They follow values inside one class at a time, so input passed from one class to another is not followed. Each finding says whether it is a precise match or only a pattern.",
  "Apex from managed packages is hidden by Salesforce and cannot be read, so it is not checked. The Apex figure on the Dashboard says how many classes could be read.",
  "Test code and deactivated classes and triggers are not judged for how they behave when run. A credential written into deactivated code is still reported, because its source can still be read.",
  "A Visualforce controller is recognised only through the pages that name it.",
  "Live settings and permissions are read when an assessment runs. A change made afterwards is not seen until the next one.",
  "A check that could not read what it needs is reported as not assessed. It is never counted as passed.",
  "This is not a substitute for a security review of your code or for Salesforce's own Health Check.",
];

export type RuleDefinition = {
  key: string;
  version: number;
  section: FindingSection;
  kind: FindingKind;
  title: string;
  checks: string;
  why: string;
  severity: string;
  requires: Requirement[];
  reference: string | null;
};

const SECURE_CODING = "https://developer.salesforce.com/docs/platform/secure-coding/guide/secure-coding-guide.html";
const LIMITS = "https://developer.salesforce.com/docs/atlas.en-us.salesforce_app_limits_cheatsheet.meta/salesforce_app_limits_cheatsheet/salesforce_app_limits_platform_apexgov.htm";

export const RULES: RuleDefinition[] = [
  // ---- Access & Sharing ----
  {
    key: "Access.PrivilegedPermissionSpread",
    version: 1,
    section: "access",
    kind: "risk",
    title: "Powerful permission held by many users",
    checks: "How many active users hold Modify All Data, View All Data, Manage Users, Manage Profiles and Permission Sets, Author Apex or Customize Application, whether through a profile or a permission set.",
    why: "These permissions bypass sharing or change who can do what. Every extra holder is another account that, if taken over or misused, exposes the whole org.",
    severity: "Raised only when more than five active users hold the permission. Modify All Data is High when more than ten users (or a quarter of all active users) hold it, otherwise Medium; the other permissions are Medium. Never Critical: holding a permission is not proof of misuse.",
    requires: ["live:privileged", "live:userCounts"],
    reference: "https://help.salesforce.com/s/articleView?id=sf.admin_userperms.htm",
  },
  {
    key: "Access.DormantPrivilegedUsers",
    version: 2,
    section: "access",
    kind: "risk",
    title: "Powerful permission on an inactive account",
    checks: "Active users who hold a powerful permission but have not logged in for 90 days (or never have). A frozen account is still an active account, so it stays listed until it is deactivated or its owner logs in.",
    why: "An unused account with administrator-level access is the easiest one to take over unnoticed, and nobody is watching it.",
    severity: "High when the permission is Modify All Data, View All Data, Manage Users or Manage Profiles and Permission Sets; Medium for Author Apex and Customize Application. Read directly from Salesforce, reachable only by someone who gets into the account.",
    requires: ["live:privileged"],
    reference: "https://help.salesforce.com/s/articleView?id=sf.users_freeze.htm",
  },
  {
    key: "Access.GuestObjectAccess",
    version: 2,
    section: "access",
    kind: "risk",
    title: "Guest user can read business data",
    checks: "Site guest profiles (user license Guest User License) that can read records on Account, Contact, Lead, Case, Opportunity, Contract, Order or User, or that hold Edit or Delete on any object. Create alone is not reported: a contact-us or web-to-lead form needs it and it exposes no record.",
    why: "Guest users are unauthenticated. Anything their profile can read is reachable by anyone on the internet who finds the site.",
    severity: "Edit or Delete for guests is Critical (Salesforce no longer allows it, so it indicates an exposed legacy setting). Read on the listed business objects is High. Read directly from the profile.",
    requires: ["scan:profiles"],
    reference: "https://help.salesforce.com/s/articleView?id=sf.sites_guest_user_security.htm",
  },
  {
    key: "Access.ExternalDefaultOpen",
    version: 1,
    section: "access",
    kind: "risk",
    title: "External default access is open",
    checks: "Objects whose sharing default is configurable (custom objects and the standard objects Account, Contact, Lead, Opportunity, Case, Contract, Order, Asset, Campaign) and whose external default is Public Read Only or Public Read/Write, in an org that has active external users.",
    why: "The external default is the baseline for community, partner and guest users. Open means every external user can see (or edit) every record unless something narrows it.",
    severity: "High for Public Read/Write, Medium for Public Read Only. Skipped entirely when the org has no active external users, and for system objects whose access is not set by a sharing default.",
    requires: ["scan:sharing", "live:userCounts"],
    reference: "https://help.salesforce.com/s/articleView?id=sf.security_sharing_owd_about.htm",
  },
  {
    key: "Access.InternalDefaultOpen",
    version: 2,
    section: "access",
    kind: "improvement",
    title: "Every internal user can edit every record",
    checks: "Objects defined in this org (not by a package, whatever its namespace looks like) whose internal default is Public Read/Write.",
    why: "A common, valid design choice, but the least restrictive one. Worth a conscious decision for objects that hold customer or financial data.",
    severity: "Always Low and never counted in the score: an open default is not a vulnerability by itself. Reported as one finding listing the objects. Objects defined by installed packages are left out, because their defaults are the vendor's design.",
    requires: ["scan:sharing"],
    reference: "https://help.salesforce.com/s/articleView?id=sf.security_sharing_owd_about.htm",
  },

  // ---- Org Security Settings ----
  {
    key: "Settings.HealthCheck",
    version: 1,
    section: "settings",
    kind: "risk",
    title: "Setting below Salesforce's security baseline",
    checks: "Every password, session, network access and identity setting that Salesforce's own Health Check grades as a risk.",
    why: "Salesforce publishes a baseline and grades each deviation. Using its grade means the severity is Salesforce's judgement, not ours.",
    severity: "Salesforce's High Risk is High, Medium Risk is Medium, Low Risk is Low (an improvement, not scored). Informational and Meets Standard settings are not reported. Never Critical.",
    requires: ["live:healthCheck"],
    reference: "https://help.salesforce.com/s/articleView?id=sf.security_health_check.htm",
  },

  // ---- Code ----
  {
    key: "Code.DynamicSoqlInjection",
    version: 4,
    section: "code",
    kind: "risk",
    title: "Possible SOQL injection",
    checks: "Dynamic queries (Database.query, countQuery, getQueryLocator and their WithBinds forms, Search.query) whose text concatenates a value a caller can supply (a text parameter of a public method, a public settable property, or a request value from ApexPages or RestContext) without String.escapeSingleQuotes or a bind variable. Not flagged: literals, numbers, constants, lists or sets of Ids or numbers, a collection's size, an Id read from a record, values derived from schema describes, a value reassigned from String.escapeSingleQuotes before the query, a name checked against an allow-list or the schema's field map (or looked up in the global describe) before it is used, and parameters of private helpers. Input that reaches a query through another class is not followed.",
    why: "Concatenating input into a query lets whoever supplies it rewrite the query and read records or fields they should not.",
    severity: "High when a request value, or a parameter of a method callable from outside (Aura, remote, REST, SOAP), reaches a query that runs in system mode. Medium when that same input reaches a query run in user mode, because user mode keeps the caller to their own access. The weaker pattern (a property a page or component can set, a public helper's parameter, or the parameter of an invocable method, which a flow calls, in a class that has a callable method) is Medium in system mode and Low in user mode. A public method's parameter in a class that nothing outside can call is an improvement (Low, not scored): whether input reaches it depends on callers elsewhere. Test classes (including test classes and methods inside an ordinary class), managed code and deactivated classes are ignored.",
    requires: ["scan:apex", "scan:vf"],
    reference: SECURE_CODING,
  },
  {
    key: "Code.WithoutSharingOnEntryPoint",
    version: 2,
    section: "code",
    kind: "risk",
    title: "Externally callable class ignores record sharing",
    checks: "Classes declared `without sharing` that are reachable from outside (an @AuraEnabled, @RemoteAction, REST or webservice method, an inbound-email handler, or a controller or extension named by a Visualforce page) and read or write records. An @AuraEnabled property only carries a value and is not an entry point; reading only custom metadata is not reading records.",
    why: "Code that ignores sharing returns every record to whoever calls it, whatever the caller is allowed to see.",
    severity: "Medium: the declaration alone does not prove records are exposed (the class may deliberately read configuration), so it is a pattern to review. Test classes and deactivated classes are ignored.",
    requires: ["scan:apex", "scan:vf"],
    reference: SECURE_CODING,
  },
  {
    key: "Code.CrudFlsNotEnforced",
    version: 2,
    section: "code",
    kind: "risk",
    title: "Externally callable class does not check field access",
    checks: "Classes reachable from outside (as above) that read or write records and nowhere use WITH USER_MODE, WITH SECURITY_ENFORCED, AccessLevel.USER_MODE, DML run `as user`, stripInaccessible or an isAccessible/isCreateable/isUpdateable/isDeletable check. Custom metadata (__mdt) has no field security to enforce and is not counted.",
    why: "Without it the code reads and writes fields the calling user has no permission for.",
    severity: "Medium: a class-level pattern; enforcement may exist in a form the scan cannot see. Test classes and deactivated classes are ignored.",
    requires: ["scan:apex", "scan:vf"],
    reference: SECURE_CODING,
  },
  {
    key: "Code.HardcodedSecret",
    version: 2,
    section: "code",
    kind: "risk",
    title: "Credential or key written into code",
    checks: "String literals assigned to names such as password, secret, apiKey or accessToken (the bare word, or a name containing it); Authorization headers with a literal value; AWS access keys, GitHub and Slack tokens and PEM private keys. A `callout:` Named Credential reference is not a secret and is not flagged, nor is a value that is plainly a placeholder (a run of x or *, `<password>`, `your-key-here`). Classes and triggers are both read.",
    why: "A secret in source is readable by everyone who can see the code and is copied into every sandbox and backup.",
    severity: "Medium: the value is in the code, but the scan cannot tell whether it is a live secret. The value is never shown here. Test classes are ignored; deactivated code is not, because its source is still readable.",
    requires: ["scan:apex", "scan:triggers"],
    reference: "https://help.salesforce.com/s/articleView?id=sf.named_credentials_about.htm",
  },
  {
    key: "Code.CleartextEndpoint",
    version: 2,
    section: "code",
    kind: "risk",
    title: "Callout over unencrypted HTTP",
    checks: "setEndpoint calls with a literal http:// address (localhost excluded), in classes and triggers.",
    why: "Anything sent over plain HTTP can be read or changed in transit.",
    severity: "Medium: the address is certain, but what is sent over it is not known. Test classes and deactivated code are ignored.",
    requires: ["scan:apex", "scan:triggers"],
    reference: SECURE_CODING,
  },
  {
    key: "Code.SoqlInLoop",
    version: 3,
    section: "code",
    kind: "risk",
    title: "Query inside a loop",
    checks: "Inline SOQL or Database.query (and its WithBinds form) inside the body of a for, while or do loop, with or without braces. A query-for-loop (`for (X x : [SELECT ...])`) is not flagged, neither is a query inside a loop over a list of batches, nor a query whose object is chosen at run time (its FROM clause is built from a variable).",
    why: "Each pass issues a query. A transaction is limited to 100 synchronous SOQL queries, so it fails once enough records are processed.",
    severity: "High in a trigger (it receives up to 200 records at a time, so a large enough batch reaches the limit); Medium in other classes, where the volume depends on callers. A loop over a list of batches (for example chunks of a collection) is the recommended way to stay within limits and is not flagged; the values of a map, which are one group per key, are not batches. A query that names its object at run time is one statement per object type, which cannot be rewritten as a single query before the loop and is bounded by the number of types, so it is not flagged; the cost is that a per-record loop that also builds its FROM clause at run time would be missed. Test classes (including test classes and methods inside an ordinary class), managed code and deactivated code are ignored.",
    requires: ["scan:apex", "scan:triggers"],
    reference: LIMITS,
  },
  {
    key: "Code.DmlInLoop",
    version: 2,
    section: "code",
    kind: "risk",
    title: "Data change inside a loop",
    checks: "insert, update, upsert, delete, undelete or merge (including the Database methods) inside a loop body, with or without braces. A data change that only follows a braceless loop is not inside it.",
    why: "A transaction is limited to 150 DML statements, so it fails once enough records are processed.",
    severity: "High in a trigger; Medium in other classes. Test classes, managed code and deactivated code are ignored.",
    requires: ["scan:apex", "scan:triggers"],
    reference: LIMITS,
  },
  {
    key: "Code.CalloutInLoop",
    version: 2,
    section: "code",
    kind: "risk",
    title: "Callout inside a loop",
    checks: "An HTTP or web service callout inside a loop body, with or without braces.",
    why: "A transaction is limited to 100 callouts, and callouts from a trigger are not allowed synchronously.",
    severity: "High in a trigger; Medium in other classes. Test classes and deactivated code are ignored.",
    requires: ["scan:apex", "scan:triggers"],
    reference: LIMITS,
  },
  {
    key: "Code.EmailInLoop",
    version: 2,
    section: "code",
    kind: "risk",
    title: "Email send inside a loop",
    checks: "Messaging.sendEmail inside a loop body, with or without braces.",
    why: "A transaction may call sendEmail only 10 times, so any batch of more than ten records fails.",
    severity: "High in a trigger; Medium in other classes. Test classes and deactivated code are ignored.",
    requires: ["scan:apex", "scan:triggers"],
    reference: LIMITS,
  },
  {
    key: "Code.ApexSizeLimit",
    version: 2,
    section: "code",
    kind: "risk",
    title: "Apex code approaching the org limit",
    checks: "Characters of unmanaged, non-test Apex (comments excluded, deactivated code included) against the 6,000,000-character org limit.",
    why: "At the limit no further Apex can be saved or deployed.",
    severity: "Medium from 80% of the limit, High from 95%. The percentage is cut to one decimal, never rounded up, so a value just under a threshold is not reported as having reached it.",
    requires: ["scan:apex", "scan:triggers"],
    reference: "https://developer.salesforce.com/docs/atlas.en-us.salesforce_app_limits_cheatsheet.meta/salesforce_app_limits_cheatsheet/salesforce_app_limits_platform_apexgov.htm",
  },
  {
    key: "Code.LwcUnsafeDom",
    version: 2,
    section: "code",
    kind: "risk",
    title: "Component writes unsanitised HTML",
    checks: "Lightning web components that assign or append (`=`, `+=`) a non-literal value to innerHTML or outerHTML, or call insertAdjacentHTML or document.write. A comparison (`===`) is not a write.",
    why: "Writing untrusted text as HTML lets an attacker run script in another user's session.",
    severity: "Medium: whether the value is attacker-controlled cannot be decided from the source.",
    requires: ["scan:lwc"],
    reference: SECURE_CODING,
  },
  {
    key: "Code.VisualforceUnescapedOutput",
    version: 1,
    section: "code",
    kind: "risk",
    title: "Visualforce page outputs unescaped values",
    checks: "apex:outputText with escape=\"false\" on a merge field, and URL parameters merged into markup without HTMLENCODE, JSENCODE or URLENCODE.",
    why: "Unescaped values let an attacker run script in another user's session.",
    severity: "Medium: whether the value is attacker-controlled cannot be decided from the markup.",
    requires: ["scan:vf"],
    reference: SECURE_CODING,
  },
  {
    key: "Code.SharingNotDeclared",
    version: 2,
    section: "code",
    kind: "improvement",
    title: "Externally callable class has no sharing keyword",
    checks: "Classes reachable from outside (as above) that read or write records and declare none of with, without or inherited sharing.",
    why: "Salesforce recommends declaring the sharing behaviour explicitly so it is a decision, not an accident.",
    severity: "Always Low and not scored. Test classes and deactivated classes are ignored.",
    requires: ["scan:apex", "scan:vf"],
    reference: "https://developer.salesforce.com/docs/atlas.en-us.apexcode.meta/apexcode/apex_classes_keywords_sharing.htm",
  },
  {
    key: "Code.HardcodedId",
    version: 2,
    section: "code",
    kind: "improvement",
    title: "Record ID written into code",
    checks: "String literals that are valid Salesforce IDs (18-character IDs are verified by their checksum), in classes and triggers.",
    why: "IDs differ between sandboxes and production, so the code breaks or acts on the wrong record after a deployment.",
    severity: "Always Low and not scored. Test classes and deactivated code are ignored.",
    requires: ["scan:apex", "scan:triggers"],
    reference: null,
  },
  {
    key: "Code.MultipleTriggersPerObject",
    version: 3,
    section: "code",
    kind: "improvement",
    title: "More than one trigger for the same event",
    checks: "Objects with two or more unmanaged, active Apex triggers that run for the same event (for example two on before insert). Object names are compared without regard to case. Triggers split by event never run together, and a deactivated trigger never runs, so neither is reported.",
    why: "Salesforce does not guarantee the order in which triggers for the same event run, so logic that depends on order is unreliable.",
    severity: "Always Low and not scored.",
    requires: ["scan:triggers"],
    reference: "https://developer.salesforce.com/docs/atlas.en-us.apexcode.meta/apexcode/apex_triggers_order_of_execution.htm",
  },

  // ---- Automation ----
  {
    key: "Automation.FlowLoopLimits",
    version: 2,
    section: "automation",
    kind: "risk",
    title: "Flow queries or changes data inside a loop",
    checks: "Active flows where Get Records, Create, Update, Delete Records or an Apex action sits on the path inside a Loop element. A fault path (the route taken only when an element fails, usually to log the failure) is not part of the loop.",
    why: "Each pass counts against the same 100-query and 150-DML limits as code, so the flow fails once enough records are processed.",
    severity: "High for record-triggered flows (they run in bulk); Medium for other flows.",
    requires: ["scan:flows"],
    reference: "https://help.salesforce.com/s/articleView?id=sf.flow_bestpractices.htm",
  },
  {
    key: "Automation.ScreenFlowSystemMode",
    version: 1,
    section: "automation",
    kind: "risk",
    title: "Screen flow ignores sharing",
    checks: "Active screen flows set to run in system context without sharing.",
    why: "A screen flow in that mode lets the person using it reach records they could not otherwise see.",
    severity: "Medium: the setting is certain, but what the flow exposes depends on its contents.",
    requires: ["scan:flows"],
    reference: "https://help.salesforce.com/s/articleView?id=sf.flow_distribute_run_context.htm",
  },
  {
    key: "Automation.LegacyWorkflowRules",
    version: 1,
    section: "automation",
    kind: "improvement",
    title: "Active Workflow Rules",
    checks: "Workflow Rules that are still active.",
    why: "Salesforce ended support for Workflow Rules on 31 December 2025. They keep running but are no longer fixed or extended.",
    severity: "Medium, not scored: nothing is broken, but the tooling is unsupported.",
    requires: ["scan:workflow"],
    reference: "https://help.salesforce.com/s/articleView?id=sf.process_migrate_to_flow.htm",
  },
  {
    key: "Automation.LegacyProcessBuilder",
    version: 1,
    section: "automation",
    kind: "improvement",
    title: "Active Process Builder processes",
    checks: "Process Builder processes that are still active.",
    why: "Salesforce ended support for Process Builder on 31 December 2025. They keep running but are no longer fixed or extended.",
    severity: "Medium, not scored: nothing is broken, but the tooling is unsupported.",
    requires: ["scan:flows"],
    reference: "https://help.salesforce.com/s/articleView?id=sf.process_migrate_to_flow.htm",
  },
  {
    key: "Automation.FlowNoFaultPath",
    version: 2,
    section: "automation",
    kind: "improvement",
    title: "Flow has no fault path",
    checks: "Active flows with Create, Update, Delete, Get Records or Apex action elements that have no fault connector. Process Builder processes are left out: they cannot have one, and the Process Builder rule already covers them.",
    why: "Without a fault path a failure shows the user a raw error and no one is told what failed.",
    severity: "Always Low and not scored.",
    requires: ["scan:flows"],
    reference: "https://help.salesforce.com/s/articleView?id=sf.flow_build_extend_faults.htm",
  },

  // ---- Capacity ----
  {
    key: "Capacity.DataStorage",
    version: 2,
    section: "capacity",
    kind: "risk",
    title: "Data storage nearly full",
    checks: "Data storage used against the org's limit.",
    why: "When data storage is full, creating and often editing records fails for every user.",
    severity: "Medium from 85%, High from 95%, Critical only when nothing is left (record creation is failing now for everyone, including external users). The percentage is cut to one decimal, never rounded up, so 99.96% is reported as 99.9% and High. Measured by Salesforce.",
    requires: ["live:limits"],
    reference: "https://help.salesforce.com/s/articleView?id=sf.admin_monitorresources.htm",
  },
  {
    key: "Capacity.FileStorage",
    version: 2,
    section: "capacity",
    kind: "risk",
    title: "File storage nearly full",
    checks: "File storage used against the org's limit.",
    why: "When file storage is full, files and attachments can no longer be uploaded.",
    severity: "Medium from 85%, High from 95%. The percentage is cut to one decimal, never rounded up. Measured by Salesforce.",
    requires: ["live:limits"],
    reference: "https://help.salesforce.com/s/articleView?id=sf.admin_monitorresources.htm",
  },
];

const BY_KEY = new Map(RULES.map((r) => [r.key, r]));

export function ruleOf(key: string): RuleDefinition {
  const rule = BY_KEY.get(key);
  if (!rule) throw new Error(`Unknown assessment rule: ${key}`);
  return rule;
}
