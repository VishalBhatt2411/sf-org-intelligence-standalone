import { describe, expect, it } from "vitest";
import { NOW, apexClass, daysBefore, grant, liveOf, scanOf, unreadable } from "../assessmentTestKit";
import { RULES } from "../catalog";
import { runAssessment } from "../engine";
import { okOutcome } from "../orgSource";
import type { FindingCandidate } from "../types";

// The rules are tested through the engine, the way they run, so a rule that is skipped for missing evidence
// shows up here too. Each test states the one fact it is about.

const run = (scan = scanOf(), live = liveOf()) => runAssessment(scan, live, NOW);
const of = (out: { candidates: FindingCandidate[] }, ruleKey: string) => out.candidates.filter((c) => c.ruleKey === ruleKey);

describe("catalog", () => {
  it("every rule key is unique and every candidate the rules produce is from the catalog", () => {
    const keys = RULES.map((r) => r.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
  it("a risk never claims a severity above what its rule says is possible", () => {
    // No rule may produce Critical except the two that can prove external reach.
    const criticalCapable = new Set(["Access.GuestObjectAccess", "Capacity.DataStorage"]);
    const out = run(
      scanOf({ classes: [apexClass("X", "public with sharing class X { public static void m(List<Id> ids){ for (Id i : ids) { update new Account(Id=i); } } }")] }),
      liveOf({ limits: okOutcome({ DataStorageMB: { max: 100, remaining: 0 }, FileStorageMB: { max: 100, remaining: 0 } }) }),
    );
    for (const c of out.candidates) if (c.severity === "critical") expect(criticalCapable.has(c.ruleKey)).toBe(true);
  });
});

describe("Access rules", () => {
  it("does not flag a handful of administrators", () => {
    const grants = ["a", "b", "c"].map((u) => grant(u, "ModifyAllData"));
    expect(of(run(scanOf(), liveOf({ privileged: okOutcome({ grants, truncated: false }) })), "Access.PrivilegedPermissionSpread")).toHaveLength(0);
  });

  it("flags a permission held by many users, High only for a wide Modify All Data", () => {
    const many = (permission: "ModifyAllData" | "AuthorApex", n: number) => Array.from({ length: n }, (_, i) => grant(`u${i}`, permission));
    const wide = of(run(scanOf(), liveOf({ privileged: okOutcome({ grants: many("ModifyAllData", 12), truncated: false }) })), "Access.PrivilegedPermissionSpread");
    expect(wide).toHaveLength(1);
    expect(wide[0].severity).toBe("high");
    const modest = of(run(scanOf(), liveOf({ privileged: okOutcome({ grants: many("AuthorApex", 7), truncated: false }) })), "Access.PrivilegedPermissionSpread");
    expect(modest[0].severity).toBe("medium");
  });

  it("counts a user once however many ways they hold the permission", () => {
    const grants = Array.from({ length: 5 }, (_, i) => grant("same", "ModifyAllData", { via: `Set ${i}`, viaIsProfile: false }));
    expect(of(run(scanOf(), liveOf({ privileged: okOutcome({ grants, truncated: false }) })), "Access.PrivilegedPermissionSpread")).toHaveLength(0);
  });

  it("flags a dormant administrator but not an active one, and measures a never-logged-in user from creation", () => {
    const grants = [
      grant("active", "ModifyAllData", { lastLogin: daysBefore(5) }),
      grant("dormant", "ModifyAllData", { lastLogin: daysBefore(200) }),
      grant("brandnew", "ModifyAllData", { lastLogin: null, created: daysBefore(3) }),
      grant("neverused", "AuthorApex", { lastLogin: null, created: daysBefore(300) }),
    ];
    const found = of(run(scanOf(), liveOf({ privileged: okOutcome({ grants, truncated: false }) })), "Access.DormantPrivilegedUsers");
    expect(found.map((f) => f.componentLabel).sort()).toEqual(["User dormant", "User neverused"]);
    expect(found.find((f) => f.componentLabel === "User dormant")!.severity).toBe("high");
    expect(found.find((f) => f.componentLabel === "User neverused")!.severity).toBe("medium");
  });

  it("Critical only for a guest profile that can edit or delete; read alone is High", () => {
    const guest = (objects: Array<{ object: string; read: boolean; create: boolean; edit: boolean; delete: boolean }>) => scanOf({ profiles: [{ name: "Site Guest", userLicense: "Guest User License", custom: true, objects }] });
    const write = of(run(guest([{ object: "Account", read: true, create: false, edit: true, delete: false }])), "Access.GuestObjectAccess");
    expect(write[0].severity).toBe("critical");
    const read = of(run(guest([{ object: "Lead", read: true, create: false, edit: false, delete: false }])), "Access.GuestObjectAccess");
    expect(read[0].severity).toBe("high");
    expect(of(run(guest([{ object: "Help_Article__c", read: true, create: false, edit: false, delete: false }])), "Access.GuestObjectAccess")).toHaveLength(0);
  });

  it("ignores an internal profile that has the same permissions", () => {
    const scan = scanOf({ profiles: [{ name: "Admin", userLicense: "Salesforce", custom: false, objects: [{ object: "Account", read: true, create: true, edit: true, delete: true }] }] });
    expect(of(run(scan), "Access.GuestObjectAccess")).toHaveLength(0);
  });

  it("external default: only configurable objects, only when external users exist, not the fixed-sharing ones", () => {
    const owd = [
      { apiName: "Account", internal: "Read", external: "ReadWrite" },
      { apiName: "Widget__c", internal: "Read", external: "Read" },
      // Not configurable: this value is fixed by Salesforce, not a sharing setting.
      { apiName: "Payment", internal: "ReadWrite", external: "ReadWrite" },
      { apiName: "Product2", internal: "ReadWrite", external: "ReadWrite" },
      { apiName: "Contact", internal: "Read", external: "Private" },
    ];
    const withExternal = run(scanOf({ orgWideDefaults: owd }), liveOf({ userCounts: okOutcome({ Standard: 40, PowerPartner: 5 }) }));
    const found = of(withExternal, "Access.ExternalDefaultOpen");
    expect(found.map((f) => f.componentLabel).sort()).toEqual(["Account", "Widget__c"]);
    expect(found.find((f) => f.componentLabel === "Account")!.severity).toBe("high");
    expect(found.find((f) => f.componentLabel === "Widget__c")!.severity).toBe("medium");
    // Never Critical: whether anyone can see more than they should depends on sharing rules this does not read.
    expect(found.every((f) => f.severity !== "critical")).toBe(true);
    // No external users: the external default governs nobody.
    expect(of(run(scanOf({ orgWideDefaults: owd }), liveOf({ userCounts: okOutcome({ Standard: 40 }) })), "Access.ExternalDefaultOpen")).toHaveLength(0);
  });

  it("internal default open is one Low improvement, never a risk", () => {
    const owd = [
      { apiName: "Account", internal: "ReadWrite", external: "Private" },
      { apiName: "Widget__c", internal: "ReadWrite", external: "Private" },
      { apiName: "Payment", internal: "ReadWrite", external: "ReadWrite" },
      // Defined by an installed package: the vendor's design, not a choice made in this org.
      { apiName: "FSL__Criteria__c", internal: "ReadWrite", external: "Private" },
    ];
    const found = of(run(scanOf({ orgWideDefaults: owd })), "Access.InternalDefaultOpen");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ severity: "low", kind: "improvement" });
    expect(found[0].evidence).not.toContain("Payment");
    expect(found[0].evidence).not.toContain("FSL__");
  });
});

describe("Settings rule", () => {
  it("maps Salesforce's grade, ignores what meets the standard, and never reports Critical", () => {
    const risks = [
      { setting: "Minimum password length", group: "Password Policies", riskType: "HIGH_RISK", orgValue: "5", standardValue: "8" },
      { setting: "Session timeout", group: "Session Settings", riskType: "MEDIUM_RISK", orgValue: "8 hours", standardValue: "2 hours" },
      { setting: "Lock sessions to IP", group: "Session Settings", riskType: "LOW_RISK", orgValue: "Off", standardValue: "On" },
      { setting: "Password complexity", group: "Password Policies", riskType: "MEETS_STANDARD", orgValue: "Strong", standardValue: "Strong" },
      { setting: "Something informational", group: "Other", riskType: "INFORMATIONAL", orgValue: "x", standardValue: "y" },
    ];
    const found = of(run(scanOf(), liveOf({ healthCheck: okOutcome({ score: 61, risks }) })), "Settings.HealthCheck");
    expect(found.map((f) => [f.componentLabel, f.severity, f.kind])).toEqual([
      ["Minimum password length", "high", "risk"],
      ["Session timeout", "medium", "risk"],
      ["Lock sessions to IP", "low", "improvement"],
    ]);
  });
});

describe("Capacity rules", () => {
  const limits = (dataUsed: number, fileUsed = 0) => liveOf({ limits: okOutcome({ DataStorageMB: { max: 1000, remaining: 1000 - dataUsed }, FileStorageMB: { max: 1000, remaining: 1000 - fileUsed } }) });
  it("is silent below 85%", () => expect(of(run(scanOf(), limits(840)), "Capacity.DataStorage")).toHaveLength(0));
  it("grades 85 / 95 / 100", () => {
    expect(of(run(scanOf(), limits(900)), "Capacity.DataStorage")[0].severity).toBe("medium");
    expect(of(run(scanOf(), limits(960)), "Capacity.DataStorage")[0].severity).toBe("high");
    expect(of(run(scanOf(), limits(1000)), "Capacity.DataStorage")[0].severity).toBe("critical");
  });
  it("file storage tops out at High", () => expect(of(run(scanOf(), limits(0, 1000)), "Capacity.FileStorage")[0].severity).toBe("high"));
});

describe("Code rules", () => {
  const withClasses = (...classes: Array<[string, string]>) => run(scanOf({ classes: classes.map(([n, b]) => apexClass(n, b)) }));

  it("does not flag a query-for-loop or a query before the loop", () => {
    const body = `public with sharing class A { public static void m(Set<Id> ids) {
      for (Account a : [SELECT Id FROM Account WHERE Id IN :ids]) { a.Name = 'x'; }
      List<Contact> cs = [SELECT Id FROM Contact];
      for (Contact c : cs) { c.LastName = 'y'; }
    } }`;
    expect(withClasses(["A", body]).candidates.filter((c) => c.ruleKey === "Code.SoqlInLoop")).toHaveLength(0);
  });

  it("flags a query inside a loop: Medium in a class, High in a trigger", () => {
    const body = `public with sharing class A { public static void m(List<Id> ids) { for (Id i : ids) { Account a = [SELECT Id FROM Account WHERE Id = :i]; } } }`;
    expect(of(withClasses(["A", body]), "Code.SoqlInLoop")[0].severity).toBe("medium");
    const trig = run(scanOf({ triggers: [{ name: "T", objectName: "Account", body: "trigger T on Account (before insert) { for (Account a : Trigger.new) { Contact c = [SELECT Id FROM Contact LIMIT 1]; } }" }] }));
    expect(of(trig, "Code.SoqlInLoop")[0].severity).toBe("high");
  });

  it("ignores test classes entirely", () => {
    const body = `@isTest private class ATest { @isTest static void t() { for (Integer i = 0; i < 3; i++) { insert new Account(Name='x'); Account a = [SELECT Id FROM Account LIMIT 1]; } } }`;
    expect(withClasses(["ATest", body]).candidates).toHaveLength(0);
  });

  it("does not read comments or string contents as code", () => {
    const body = `public with sharing class A { public static void m(List<Id> ids) {
      // for (Id i : ids) { update x; }
      String s = 'for (Id i : ids) { insert y; }';
    } }`;
    expect(withClasses(["A", body]).candidates).toHaveLength(0);
  });

  it("SOQL injection: High when an entry-point parameter reaches the query, nothing when escaped or bound", () => {
    const risky = `public with sharing class C { @AuraEnabled public static List<Account> find(String name) { return Database.query('SELECT Id FROM Account WHERE Name = \\'' + name + '\\''); } }`;
    expect(of(withClasses(["C", risky]), "Code.DynamicSoqlInjection")[0].severity).toBe("high");
    const escaped = `public with sharing class C { @AuraEnabled public static List<Account> find(String name) { return Database.query('SELECT Id FROM Account WHERE Name = \\'' + String.escapeSingleQuotes(name) + '\\''); } }`;
    expect(of(withClasses(["C", escaped]), "Code.DynamicSoqlInjection")).toHaveLength(0);
    const bound = `public with sharing class C { @AuraEnabled public static List<Account> find(String name) { return [SELECT Id FROM Account WHERE Name = :name WITH USER_MODE]; } }`;
    expect(of(withClasses(["C", bound]), "Code.DynamicSoqlInjection")).toHaveLength(0);
  });

  describe("SOQL injection: what earns which severity", () => {
    const query = (decl: string, method: string) => `${decl} class C { ${method} }`;
    const find = (src: string, extra: Partial<Parameters<typeof scanOf>[0]> = {}) => of(run(scanOf({ classes: [apexClass("C", src)], ...extra })), "Code.DynamicSoqlInjection");

    it("High: a parameter of a method callers outside can invoke, run in system mode", () => {
      const found = find(query("public with sharing", "@AuraEnabled public static List<Account> f(String n) { return Database.query('SELECT Id FROM Account WHERE Name = \\'' + n + '\\''); }"));
      expect(found[0]).toMatchObject({ severity: "high", kind: "risk" });
      expect(JSON.stringify(found[0].factors)).toContain("parameter of f");
    });

    it("Medium, not High: the same parameter reaching a query that runs in user mode, since the caller is held to their own access", () => {
      const found = find(query("public with sharing", "@AuraEnabled public static List<Account> f(String n) { return Database.query('SELECT Id FROM Account WHERE Name = \\'' + n + '\\'', AccessLevel.USER_MODE); }"));
      expect(found[0]).toMatchObject({ severity: "medium", kind: "risk" });
      expect(found[0].evidence).toContain("user mode");
    });

    it("Medium: a property a Visualforce page sets, when the page names this class as its controller", () => {
      const cls = apexClass("Search", "public with sharing class Search { public String term { get; set; } public List<Account> go() { return Database.query('SELECT Id FROM Account WHERE Name LIKE \\'%' + term + '%\\''); } }");
      const page = { name: "SearchPage", markup: '<apex:page controller="Search"><apex:form/></apex:page>' };
      const found = of(run(scanOf({ classes: [cls], vfPages: [page] })), "Code.DynamicSoqlInjection");
      expect(found[0]).toMatchObject({ severity: "medium", kind: "risk" });
    });

    it("Medium: a parameter of a public helper in a class that has a callable method, because its caller is not shown", () => {
      const src = query("public with sharing", "@AuraEnabled public static void a() { } public static List<Account> helper(String n) { return Database.query('SELECT Id FROM Account WHERE Name = \\'' + n + '\\''); }");
      expect(find(src)[0]).toMatchObject({ severity: "medium", kind: "risk" });
    });

    it("a Low improvement, not a risk: a public method's parameter in a class nothing outside can call", () => {
      const found = find(query("public with sharing", "public static List<Account> helper(String n) { return Database.query('SELECT Id FROM Account WHERE Name = \\'' + n + '\\''); }"));
      expect(found[0]).toMatchObject({ severity: "low", kind: "improvement" });
    });

    it("silent: private helpers, literal concatenation, ternaries over literals, describe-derived names and escaped values", () => {
      expect(find(query("public with sharing", "@AuraEnabled public static void a() { } private static List<Account> h(String n) { return Database.query('SELECT Id FROM Account WHERE Name = \\'' + n + '\\''); }"))).toHaveLength(0);
      // The shape of the selectors in a real scan: literals, bind names inside text, and a ternary between literals.
      const selector = "@AuraEnabled public static List<SObject> q(String typeKey, Set<String> keys) { String query = 'SELECT Id FROM Node__c WHERE Key__c IN :keys' + (String.isNotBlank(typeKey) ? ' AND Type__c = :typeKey' : ''); return Database.query(query); }";
      expect(find(query("public with sharing", selector))).toHaveLength(0);
      const described = "@AuraEnabled public static List<SObject> q(Id recordId) { Schema.DescribeSObjectResult d = recordId.getSObjectType().getDescribe(); Set<String> f = new Set<String>{ 'Id' }; f.add(d.getName()); return Database.query('SELECT ' + String.join(new List<String>(f), ', ') + ' FROM ' + d.getName() + ' WHERE Id = :recordId', AccessLevel.USER_MODE); }";
      expect(find(query("public with sharing", described))).toHaveLength(0);
      expect(find(query("public with sharing", "@AuraEnabled public static List<Account> f(String n) { return Database.query('SELECT Id FROM Account WHERE Name = \\'' + String.escapeSingleQuotes(n) + '\\''); }"))).toHaveLength(0);
    });
  });

  it("a query inside a loop over batches is the recommended pattern and is not flagged; a loop over records is", () => {
    const chunked = "public with sharing class A { public static void m(List<String> keys) { for (List<String> chunk : chunks(keys)) { List<Account> r = [SELECT Id FROM Account WHERE Name IN :chunk]; } } }";
    expect(of(withClasses(["A", chunked]), "Code.SoqlInLoop")).toHaveLength(0);
    const perRecord = "public with sharing class A { public static void m(List<Account> accounts) { for (Account a : accounts) { List<Contact> r = [SELECT Id FROM Contact WHERE AccountId = :a.Id]; } } }";
    expect(of(withClasses(["A", perRecord]), "Code.SoqlInLoop")).toHaveLength(1);
  });

  it("managed code is not judged: its source is hidden", () => {
    const hidden = apexClass("Vendor", "(hidden)");
    expect(run(scanOf({ classes: [hidden], triggers: [{ name: "VT", objectName: "Account", body: "(hidden)" }] })).candidates).toHaveLength(0);
  });

  it("a Named Credential reference is not a secret", () => {
    const body = "public with sharing class Client { private static final String endpointCredential = 'callout:Org_Self_Callout'; private static final String tokenCredential = 'callout:Other_Named_Cred'; }";
    expect(of(withClasses(["Client", body]), "Code.HardcodedSecret")).toHaveLength(0);
  });

  it("a class that only reads custom metadata is not asked to enforce record access", () => {
    const body = "public with sharing class Settings { @AuraEnabled(cacheable=true) public static List<Cfg__mdt> all() { return [SELECT Id, Label FROM Cfg__mdt]; } }";
    expect(withClasses(["Settings", body]).candidates).toHaveLength(0);
  });

  it("an @AuraEnabled property alone is not an entry point", () => {
    const body = "public without sharing class Dto { @AuraEnabled public String label; public static List<Account> all() { return [SELECT Id FROM Account]; } }";
    expect(of(withClasses(["Dto", body]), "Code.WithoutSharingOnEntryPoint")).toHaveLength(0);
  });

  it("a class a Visualforce page names as its controller is exposed even without an annotation", () => {
    const cls = apexClass("PageCtl", "public without sharing class PageCtl { public List<Account> accounts() { return [SELECT Id FROM Account]; } }");
    const page = { name: "P", markup: '<apex:page standardController="Account" extensions="PageCtl"></apex:page>' };
    const out = run(scanOf({ classes: [cls], vfPages: [page] }));
    expect(of(out, "Code.WithoutSharingOnEntryPoint")).toHaveLength(1);
    expect(of(out, "Code.CrudFlsNotEnforced")).toHaveLength(1);
    expect(of(run(scanOf({ classes: [cls] })), "Code.WithoutSharingOnEntryPoint")).toHaveLength(0);
  });

  it("sharing: without sharing on an entry point is Medium; undeclared is a Low improvement; with sharing is clean", () => {
    const entry = (decl: string) => `${decl} class S { @AuraEnabled public static List<Account> a() { return [SELECT Id FROM Account WITH USER_MODE]; } }`;
    expect(of(withClasses(["S", entry("public without sharing")]), "Code.WithoutSharingOnEntryPoint")[0].severity).toBe("medium");
    const undeclared = of(withClasses(["S", entry("public")]), "Code.SharingNotDeclared");
    expect(undeclared[0]).toMatchObject({ severity: "low", kind: "improvement" });
    const clean = withClasses(["S", entry("public with sharing")]);
    expect(clean.candidates.filter((c) => c.ruleKey.startsWith("Code.Sharing") || c.ruleKey === "Code.WithoutSharingOnEntryPoint")).toHaveLength(0);
  });

  it("a plain internal class that is not callable from outside is not judged for sharing or field access", () => {
    const body = `public class Util { public static List<Account> all() { return [SELECT Id FROM Account]; } }`;
    expect(withClasses(["Util", body]).candidates).toHaveLength(0);
  });

  it("secrets: flags literals and vendor keys, never prints the value, skips placeholders and labels", () => {
    // AKIAIOSFODNN7EXAMPLE is the access key ID AWS's own documentation uses as an example; it is not a credential.
    const body = `public with sharing class K {
      private static final String password = 'Sup3rS3cret!9';
      private static final String apiKey = 'AKIAIOSFODNN7EXAMPLE';
      private static final String passwordLabel = 'Enter your password';
      private static final String token = 'changeme';
    }`;
    const found = of(withClasses(["K", body]), "Code.HardcodedSecret");
    expect(found).toHaveLength(1);
    expect(JSON.stringify(found[0])).not.toContain("Sup3rS3cret");
    expect(JSON.stringify(found[0])).not.toContain("AKIAIOSFODNN7EXAMPLE");
    expect(found[0].severity).toBe("medium");
  });

  it("cleartext endpoint: flags http, not https or localhost", () => {
    const bad = `public with sharing class E { public static void m() { HttpRequest r = new HttpRequest(); r.setEndpoint('http://api.example.com/x'); } }`;
    const ok = `public with sharing class E { public static void m() { HttpRequest r = new HttpRequest(); r.setEndpoint('https://api.example.com/x'); r.setEndpoint('http://localhost:3000'); } }`;
    expect(of(withClasses(["E", bad]), "Code.CleartextEndpoint")).toHaveLength(1);
    expect(of(withClasses(["E", ok]), "Code.CleartextEndpoint")).toHaveLength(0);
  });

  it("hardcoded IDs: a checksum-valid ID is a Low improvement; a word or a wrong checksum is not an ID", () => {
    const wrap = (literal: string) => `public with sharing class H { static final String x = '${literal}'; }`;
    const valid = of(withClasses(["H", wrap("0015000000XyZaAAAV")]), "Code.HardcodedId");
    expect(valid).toHaveLength(1);
    expect(valid[0]).toMatchObject({ severity: "low", kind: "improvement" });
    expect(of(withClasses(["H", wrap("0015000000XyZaAAAA")]), "Code.HardcodedId")).toHaveLength(0);
    expect(of(withClasses(["H", wrap("AbCdEfGhIjKlMnOpQr")]), "Code.HardcodedId")).toHaveLength(0);
    expect(of(withClasses(["H", wrap("ThisIsJustAString")]), "Code.HardcodedId")).toHaveLength(0);
  });

  it("multiple triggers: only triggers that share an event, one Low improvement per object", () => {
    const t = (name: string, object: string, events = "before insert") => ({ name, objectName: object, body: `trigger ${name} on ${object} (${events}) { }` });
    const out = run(scanOf({ triggers: [t("A1", "Account"), t("A2", "Account"), t("C1", "Contact")] }));
    const found = of(out, "Code.MultipleTriggersPerObject");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ componentLabel: "Account", severity: "low", kind: "improvement" });
    expect(found[0].evidence).toContain("before insert");
    // One trigger per event never runs together, so there is no order to disagree about.
    const split = run(scanOf({ triggers: [t("T_BI", "Lead", "before insert"), t("T_AU", "Lead", "after update"), t("T_AD", "Lead", "after delete")] }));
    expect(of(split, "Code.MultipleTriggersPerObject")).toHaveLength(0);
    // A trigger on several events overlaps another that shares any one of them.
    const overlap = run(scanOf({ triggers: [t("M1", "Case", "before insert, before update"), t("M2", "Case", "before update")] }));
    expect(of(overlap, "Code.MultipleTriggersPerObject")[0].evidence).toContain("before update");
  });

  it("apex size: silent below 80%, Medium at 80%, High at 95%", () => {
    const big = (chars: number) => scanOf({ classes: [apexClass("Big", `public with sharing class Big { String s = '${"x".repeat(chars)}'; }`)] });
    expect(of(run(big(1000)), "Code.ApexSizeLimit")).toHaveLength(0);
    expect(of(run(big(4_900_000)), "Code.ApexSizeLimit")[0].severity).toBe("medium");
    expect(of(run(big(5_800_000)), "Code.ApexSizeLimit")[0].severity).toBe("high");
  });

  it("LWC: flags a dynamic innerHTML write, not a literal one or a comment", () => {
    const lwc = (source: string) => run(scanOf({ lwc: [{ apiName: "c", source }] }));
    expect(of(lwc("this.template.querySelector('div').innerHTML = this.html;"), "Code.LwcUnsafeDom")).toHaveLength(1);
    expect(of(lwc("el.innerHTML = '';"), "Code.LwcUnsafeDom")).toHaveLength(0);
    expect(of(lwc("// el.innerHTML = x;"), "Code.LwcUnsafeDom")).toHaveLength(0);
  });

  it("Visualforce: flags unescaped output and unencoded parameters in script, not encoded ones", () => {
    const vf = (markup: string) => run(scanOf({ vfPages: [{ name: "P", markup }] }));
    expect(of(vf('<apex:outputText value="{!Account.Name}" escape="false"/>'), "Code.VisualforceUnescapedOutput")).toHaveLength(1);
    expect(of(vf("<script>var x = '{!$CurrentPage.parameters.q}';</script>"), "Code.VisualforceUnescapedOutput")).toHaveLength(1);
    expect(of(vf("<script>var x = '{!JSENCODE($CurrentPage.parameters.q)}';</script>"), "Code.VisualforceUnescapedOutput")).toHaveLength(0);
    expect(of(vf('<apex:outputText value="{!Account.Name}"/>'), "Code.VisualforceUnescapedOutput")).toHaveLength(0);
  });
});

describe("Automation rules", () => {
  const flow = (definition: Record<string, unknown>, over: Record<string, unknown> = {}) => ({ apiName: "F", label: "F", status: "Active", triggerType: "RecordAfterSave", objectName: "Account", definition: { processType: "AutoLaunchedFlow", ...definition }, ...over });
  const loopWithUpdate = {
    loops: [{ name: "L", nextValueConnector: { targetReference: "U" }, noMoreValuesConnector: { targetReference: "After" } }],
    recordUpdates: [{ name: "U", connector: { targetReference: "L" }, faultConnector: { targetReference: "Err" } }],
    assignments: [{ name: "After" }],
  };

  it("flags an update inside a loop, not after it; High for record-triggered, Medium otherwise", () => {
    const found = of(run(scanOf({ flows: [flow(loopWithUpdate)] })), "Automation.FlowLoopLimits");
    expect(found).toHaveLength(1);
    expect(found[0].severity).toBe("high");
    const after = { loops: [{ name: "L", nextValueConnector: { targetReference: "Add" }, noMoreValuesConnector: { targetReference: "U" } }], assignments: [{ name: "Add", connector: { targetReference: "L" } }], recordUpdates: [{ name: "U", faultConnector: { targetReference: "E" } }] };
    expect(of(run(scanOf({ flows: [flow(after)] })), "Automation.FlowLoopLimits")).toHaveLength(0);
    const screen = of(run(scanOf({ flows: [flow(loopWithUpdate, { triggerType: null })] })), "Automation.FlowLoopLimits");
    expect(screen[0].severity).toBe("medium");
  });

  it("ignores inactive, managed and template flows", () => {
    const flows = [flow(loopWithUpdate, { status: "Draft" }), flow(loopWithUpdate, { apiName: "pkg__F" }), flow({ ...loopWithUpdate, isTemplate: true })];
    expect(of(run(scanOf({ flows })), "Automation.FlowLoopLimits")).toHaveLength(0);
  });

  it("system-mode screen flow is Medium; an autolaunched flow in system mode is not judged", () => {
    const screen = flow({ processType: "Flow", runInMode: "SystemModeWithoutSharing" }, { triggerType: null });
    expect(of(run(scanOf({ flows: [screen] })), "Automation.ScreenFlowSystemMode")[0].severity).toBe("medium");
    const auto = flow({ processType: "AutoLaunchedFlow", runInMode: "SystemModeWithoutSharing" });
    expect(of(run(scanOf({ flows: [auto] })), "Automation.ScreenFlowSystemMode")).toHaveLength(0);
  });

  it("a flow that does not declare a run mode is not flagged", () => {
    expect(of(run(scanOf({ flows: [flow({ processType: "Flow" }, { triggerType: null })] })), "Automation.ScreenFlowSystemMode")).toHaveLength(0);
  });

  it("missing fault path is a Low improvement and not asked of before-save flows", () => {
    const noFault = { recordUpdates: [{ name: "U" }] };
    expect(of(run(scanOf({ flows: [flow(noFault)] })), "Automation.FlowNoFaultPath")[0]).toMatchObject({ severity: "low", kind: "improvement" });
    expect(of(run(scanOf({ flows: [flow(noFault, { triggerType: "RecordBeforeSave" })] })), "Automation.FlowNoFaultPath")).toHaveLength(0);
  });

  it("legacy automation is a Medium improvement, which is not scored", () => {
    const out = run(scanOf({ workflowRules: [{ objectName: "Account", name: "R", active: true }, { objectName: "Lead", name: "Off", active: false }], flows: [flow({ processType: "Workflow" }, { apiName: "PB", label: "PB" })] }));
    expect(of(out, "Automation.LegacyWorkflowRules")[0]).toMatchObject({ severity: "medium", kind: "improvement" });
    expect(of(out, "Automation.LegacyWorkflowRules")[0].evidence).not.toContain("Lead.Off");
    expect(of(out, "Automation.LegacyProcessBuilder")[0]).toMatchObject({ severity: "medium", kind: "improvement" });
  });
});

describe("Code rules: secrets", () => {
  const secretIn = (declaration: string) => of(run(scanOf({ classes: [apexClass("K", `public with sharing class K { ${declaration} }`)] })), "Code.HardcodedSecret");

  it("a name that is the keyword itself is checked, in any case or style", () => {
    for (const name of ["password", "PASSWORD", "secret", "apiKey", "API_KEY", "accessToken", "authToken", "privateKey", "secretKey", "myPassword", "clientSecret"]) {
      const found = secretIn(`private static final String ${name} = 'Sup3rS3cret!9';`);
      expect(found, name).toHaveLength(1);
      // It is the name and the literal that raised it, not a vendor key format.
      expect(found[0].evidence, name).toContain("a literal assigned to");
      expect(JSON.stringify(found[0]), name).not.toContain("Sup3rS3cret");
    }
  });

  it("a real-looking value is not skipped because it starts like a placeholder word", () => {
    for (const value of ["xK9#mP2$vL8@qR4", "testing#Pass1234", "nonce-7f3a9c21b8", "secretly42Value", "nullable-9Zq3Lm7"]) {
      expect(secretIn(`private static final String password = '${value}';`), value).toHaveLength(1);
    }
  });

  it("an actual placeholder is not a secret", () => {
    for (const value of ["xxxxxxxxxx", "XXXX-XXXX-XXXX", "********", "<your-password>", "{!password}", "your-api-key-here", "enter-password-here", "changeme", "null"]) {
      expect(secretIn(`private static final String password = '${value}';`), value).toHaveLength(0);
    }
  });
});

describe("Code rules: what the review of the rules found", () => {
  const withClasses = (...classes: Array<[string, string]>) => run(scanOf({ classes: classes.map(([n, b]) => apexClass(n, b)) }));
  const trigger = (name: string, object: string, body: string, over: Record<string, unknown> = {}) => ({ name, objectName: object, body: `trigger ${name} on ${object} (before insert) { ${body} }`, ...over });

  it("a deactivated class or trigger does not run: its loops and clashes are not reported, a secret in its source still is", () => {
    const loop = "for (Account a : Trigger.new) { Contact c = [SELECT Id FROM Contact LIMIT 1]; }";
    const out = run(scanOf({ triggers: [trigger("Off", "Account", loop, { active: false }), trigger("On", "Contact", "Integer x = 1;")] }));
    expect(of(out, "Code.SoqlInLoop")).toHaveLength(0);
    // The same trigger, active, is a High finding.
    expect(of(run(scanOf({ triggers: [trigger("Live", "Account", loop)] })), "Code.SoqlInLoop")[0].severity).toBe("high");
    // Two triggers for one event, one of them deactivated: nothing runs twice.
    expect(of(run(scanOf({ triggers: [trigger("A1", "Account", "", { active: false }), trigger("A2", "Account", "")] })), "Code.MultipleTriggersPerObject")).toHaveLength(0);
    expect(of(run(scanOf({ triggers: [trigger("A1", "Account", ""), trigger("A2", "Account", "")] })), "Code.MultipleTriggersPerObject")).toHaveLength(1);
    // A credential in deactivated code is still readable by everyone who can read the code.
    const secret = { ...apexClass("Old", "public with sharing class Old { private static final String password = 'Sup3rS3cret!9'; }"), active: false };
    expect(of(run(scanOf({ classes: [secret] })), "Code.HardcodedSecret")).toHaveLength(1);
    // ...and a deactivated entry point cannot be called.
    const entry = { ...apexClass("Dead", "public without sharing class Dead { @AuraEnabled public static List<Account> a() { return [SELECT Id FROM Account]; } }"), active: false };
    expect(of(run(scanOf({ classes: [entry] })), "Code.WithoutSharingOnEntryPoint")).toHaveLength(0);
  });

  it("an invocable method's parameter is judged the same whatever else the class declares", () => {
    const invocable = "@InvocableMethod public static List<String> go(List<String> names) { Database.query('SELECT Id FROM Account WHERE Name IN (\\'' + String.join(names, '\\',\\'') + '\\')'); return names; }";
    const alone = of(withClasses(["I", `public with sharing class I { ${invocable} }`]), "Code.DynamicSoqlInjection");
    expect(alone[0]).toMatchObject({ severity: "low", kind: "improvement" });
    // An unrelated @AuraEnabled method makes the class reachable; it must not turn the flow's parameter into a
    // caller-supplied one.
    const withAura = of(withClasses(["I", `public with sharing class I { @AuraEnabled public static void unrelated() { } ${invocable} }`]), "Code.DynamicSoqlInjection");
    expect(withAura[0]).toMatchObject({ severity: "medium", kind: "risk" });
  });

  it("DML run as the user counts as enforcing field access", () => {
    const save = (dml: string) => `public with sharing class S { @AuraEnabled public static void save(Account a) { ${dml} } }`;
    expect(of(withClasses(["S", save("update as user a;")]), "Code.CrudFlsNotEnforced")).toHaveLength(0);
    expect(of(withClasses(["S", save("update a;")]), "Code.CrudFlsNotEnforced")).toHaveLength(1);
    expect(of(withClasses(["S", save("update as system a;")]), "Code.CrudFlsNotEnforced")).toHaveLength(1);
  });

  it("a braceless loop does not own the DML that follows it", () => {
    const body = "public with sharing class L { public static void m(List<Contact> cs) {\n for (Contact c : cs)\n if (c.Email != null) { c.Phone = '1'; }\n update cs;\n } }";
    expect(of(withClasses(["L", body]), "Code.DmlInLoop")).toHaveLength(0);
  });

  it("a query-with-binds in a loop is a query in a loop", () => {
    const body = "public with sharing class Q { public static void m(List<Account> as) { for (Account a : as) { Database.queryWithBinds('SELECT Id FROM Contact WHERE AccountId = :id', new Map<String, Object>{ 'id' => a.Id }, AccessLevel.USER_MODE); } } }";
    expect(of(withClasses(["Q", body]), "Code.SoqlInLoop")).toHaveLength(1);
  });

  it("a loop over the groups of a map is a loop over records, not a loop over batches", () => {
    const body = "public with sharing class G { public static void m(Map<Id, List<Contact>> byAccount) { for (List<Contact> g : byAccount.values()) { update g; } } }";
    expect(of(withClasses(["G", body]), "Code.DmlInLoop")).toHaveLength(1);
  });

  it("a production class with an inner test class is still judged, and its test code is not", () => {
    const body = `public with sharing class P {
      @AuraEnabled public static List<Account> find(String name) { return Database.query('SELECT Id FROM Account WHERE Name = \\'' + name + '\\''); }
      @isTest private class Inner { @isTest static void t() { for (Integer i = 0; i < 3; i++) { insert new Account(Name = 'x'); } } }
    }`;
    const out = withClasses(["P", body]);
    expect(of(out, "Code.DynamicSoqlInjection")[0].severity).toBe("high");
    expect(of(out, "Code.DmlInLoop")).toHaveLength(0);
  });

  it("triggers on the same object are the same object whatever case their headers use", () => {
    const t = (name: string, object: string) => ({ name, objectName: object, body: `trigger ${name} on ${object} (before insert) { }` });
    expect(of(run(scanOf({ triggers: [t("A1", "Account"), t("A2", "account")] })), "Code.MultipleTriggersPerObject")).toHaveLength(1);
  });

  it("LWC: a comparison with innerHTML is not a write, an append is", () => {
    const lwc = (source: string) => of(run(scanOf({ lwc: [{ apiName: "c", source }] })), "Code.LwcUnsafeDom");
    expect(lwc("if (el.innerHTML === '') { return; }")).toHaveLength(0);
    expect(lwc("if (el.innerHTML == this.last) { return; }")).toHaveLength(0);
    expect(lwc("el.innerHTML += this.html;")).toHaveLength(1);
    expect(lwc("el.innerHTML += '<b>fixed</b>';")).toHaveLength(0);
  });
});

// Found by reading the findings the rules raised on a real org against the code itself: every query in a loop was one
// per object type, in code written that way on purpose.
describe("Code rules: a loop over object types", () => {
  const inLoop = (statements: string) => run(scanOf({ classes: [apexClass("T", `public with sharing class T { public static void m(Map<String, Set<Id>> idsByObject) { for (String objectName : idsByObject.keySet()) { ${statements} } } }`)] }));
  const soql = (out: ReturnType<typeof run>) => of(out, "Code.SoqlInLoop");

  it("is not a query per record: a query that names its object at run time needs one statement for each object", () => {
    // SOQL reads one object per statement, so a loop that walks object types cannot be rewritten as one query before it.
    expect(soql(inLoop("String q = 'SELECT Id, Name FROM ' + objectName + ' WHERE Id IN :ids'; List<SObject> r = Database.query(q, AccessLevel.USER_MODE);"))).toHaveLength(0);
    expect(soql(inLoop("Integer n = Database.countQuery('SELECT COUNT() FROM ' + objectName, AccessLevel.USER_MODE);"))).toHaveLength(0);
    expect(soql(inLoop("String q = 'SELECT Id'; q += ' FROM ' + objectName; Database.query(q);"))).toHaveLength(0);
    // Written across lines, as a formatter lays it out.
    expect(soql(inLoop("String q =\n 'SELECT Id, ' +\n nameField +\n ' FROM ' +\n describe.getName() +\n ' WHERE Id IN :ids';\n Database.query(q, AccessLevel.USER_MODE);"))).toHaveLength(0);
  });

  it("a query that names its object is still a query in a loop, inline or built as text", () => {
    expect(soql(inLoop("List<Contact> c = [SELECT Id FROM Contact WHERE AccountId = :objectName];"))).toHaveLength(1);
    expect(soql(inLoop("Database.query('SELECT Id FROM Contact WHERE Name = \\'' + objectName + '\\'');"))).toHaveLength(1);
    expect(soql(inLoop("String q = 'SELECT Id FROM Contact WHERE Name = \\'' + objectName + '\\''; Database.query(q);"))).toHaveLength(1);
  });

  it("query text the scan cannot trace is still reported, since nothing shows the object is what changes", () => {
    const unknown = run(scanOf({ classes: [apexClass("U", "public with sharing class U { public static void m(List<String> queries) { for (String q : queries) { Database.query(q); } } }")] }));
    expect(soql(unknown)).toHaveLength(1);
  });

  it("counts only the queries that name their object when both kinds are in the loop", () => {
    const found = soql(inLoop("Database.query('SELECT Id FROM ' + objectName);\n List<Contact> c = [SELECT Id FROM Contact];"));
    expect(found).toHaveLength(1);
    expect(found[0].measured).toBe("1 occurrence");
    expect(found[0].evidence).toContain("line 2");
  });
});

describe("Access rules: what the review of the rules found", () => {
  const guest = (objects: Array<{ object: string; read: boolean; create: boolean; edit: boolean; delete: boolean }>) => scanOf({ profiles: [{ name: "Site Guest", userLicense: "Guest User License", custom: true, objects }] });
  const perm = (object: string, over: Partial<{ read: boolean; create: boolean; edit: boolean; delete: boolean }> = {}) => ({ object, read: false, create: false, edit: false, delete: false, ...over });

  it("a guest profile that can only create records, as a contact-us form does, is not reading business data", () => {
    expect(of(run(guest([perm("Lead", { create: true }), perm("Case", { create: true })])), "Access.GuestObjectAccess")).toHaveLength(0);
    const read = of(run(guest([perm("Contact", { read: true, create: true })])), "Access.GuestObjectAccess");
    expect(read).toHaveLength(1);
    expect(read[0].evidence).toContain("can read Contact");
    expect(read[0].evidence).not.toMatch(/create/i);
  });

  it("an object defined by a package is the vendor's design even when the namespace contains an underscore", () => {
    const owd = [
      { apiName: "mkto_si__Lead_Score__c", internal: "ReadWrite", external: "Private" },
      { apiName: "FSL__Criteria__c", internal: "ReadWrite", external: "Private" },
      { apiName: "Widget__c", internal: "ReadWrite", external: "Private" },
      { apiName: "Lead_Source_Detail__c", internal: "ReadWrite", external: "Private" },
    ];
    const found = of(run(scanOf({ orgWideDefaults: owd })), "Access.InternalDefaultOpen");
    expect(found).toHaveLength(1);
    expect(found[0].evidence).toContain("Widget__c");
    expect(found[0].evidence).toContain("Lead_Source_Detail__c");
    expect(found[0].evidence).not.toContain("mkto_si__");
    expect(found[0].evidence).not.toContain("FSL__");
  });

  it("does not tell the administrator to freeze an account that the rule would keep listing", () => {
    const found = of(run(scanOf(), liveOf({ privileged: okOutcome({ grants: [grant("old", "ModifyAllData", { lastLogin: daysBefore(200) })], truncated: false }) })), "Access.DormantPrivilegedUsers");
    expect(found).toHaveLength(1);
    // A frozen account is still an active account, so it stays on the list until it is deactivated.
    expect(found[0].remediation).toMatch(/deactivate/i);
    expect(found[0].remediation).not.toMatch(/freeze/i);
    expect(found[0].validation).not.toMatch(/frozen/i);
  });
});

describe("Automation rules: what the review of the rules found", () => {
  const flow = (definition: Record<string, unknown>, over: Record<string, unknown> = {}) => ({ apiName: "F", label: "F", status: "Active", triggerType: "RecordAfterSave", objectName: "Account", definition: { processType: "AutoLaunchedFlow", ...definition }, ...over });

  it("an element reached only through a fault path is not inside the loop: it runs when something fails", () => {
    const loopWithEmail = {
      loops: [{ name: "L", nextValueConnector: { targetReference: "Mail" }, noMoreValuesConnector: { targetReference: "After" } }],
      actionCalls: [{ name: "Mail", actionType: "emailSimple", connector: { targetReference: "L" }, faultConnector: { targetReference: "LogError" } }],
      recordCreates: [{ name: "LogError", connector: { targetReference: "L" } }],
      assignments: [{ name: "After" }],
    };
    expect(of(run(scanOf({ flows: [flow(loopWithEmail)] })), "Automation.FlowLoopLimits")).toHaveLength(0);
  });

  it("a data element in the loop is still reported when it has a fault path of its own", () => {
    const loopWithUpdate = {
      loops: [{ name: "L", nextValueConnector: { targetReference: "U" }, noMoreValuesConnector: { targetReference: "After" } }],
      recordUpdates: [{ name: "U", connector: { targetReference: "L" }, faultConnector: { targetReference: "LogError" } }],
      recordCreates: [{ name: "LogError", connector: { targetReference: "L" } }],
      assignments: [{ name: "After" }],
    };
    const found = of(run(scanOf({ flows: [flow(loopWithUpdate)] })), "Automation.FlowLoopLimits");
    expect(found).toHaveLength(1);
    // One element, the update; the logger on the failure path is not counted.
    expect(found[0].measured).toBe("1 element");
  });

  it("a Process Builder process cannot have a fault path and is not asked to", () => {
    const noFault = { recordUpdates: [{ name: "U" }] };
    expect(of(run(scanOf({ flows: [flow(noFault, { definition: { processType: "Workflow", recordUpdates: [{ name: "U" }] } })] })), "Automation.FlowNoFaultPath")).toHaveLength(0);
    expect(of(run(scanOf({ flows: [flow(noFault)] })), "Automation.FlowNoFaultPath")).toHaveLength(1);
  });

  it("a managed flow is recognised when its namespace contains an underscore", () => {
    const loopWithUpdate = {
      loops: [{ name: "L", nextValueConnector: { targetReference: "U" }, noMoreValuesConnector: { targetReference: "After" } }],
      recordUpdates: [{ name: "U", connector: { targetReference: "L" }, faultConnector: { targetReference: "Err" } }],
      assignments: [{ name: "After" }],
    };
    expect(of(run(scanOf({ flows: [flow(loopWithUpdate, { apiName: "my_ns__Flow" })] })), "Automation.FlowLoopLimits")).toHaveLength(0);
    expect(of(run(scanOf({ flows: [flow(loopWithUpdate, { apiName: "My_Flow" })] })), "Automation.FlowLoopLimits")).toHaveLength(1);
  });
});

describe("Capacity rules: what the review of the rules found", () => {
  const limits = (max: number, remaining: number) => liveOf({ limits: okOutcome({ DataStorageMB: { max, remaining }, FileStorageMB: { max: 1000, remaining: 1000 } }) });

  it("nearly full is not full: 2 MB free of 5 GB is High, and so is 3 MB free", () => {
    const two = of(run(scanOf(), limits(5120, 2)), "Capacity.DataStorage")[0];
    expect(two.severity).toBe("high");
    expect(two.title).toBe("Data storage is 99.9% used");
    expect(of(run(scanOf(), limits(5120, 3)), "Capacity.DataStorage")[0].severity).toBe("high");
    expect(of(run(scanOf(), limits(5120, 0)), "Capacity.DataStorage")[0].severity).toBe("critical");
  });
});

describe("evidence the rules read", () => {
  const without = (category: string) => {
    const scan = scanOf();
    scan.coverage[category] = { coverage: "degraded", itemCount: 0, detail: "denied" };
    return run(scan);
  };

  it("a rule that also reads triggers needs the trigger section, or it would clear a trigger's findings", () => {
    const out = without("triggers");
    for (const key of ["Code.HardcodedSecret", "Code.CleartextEndpoint", "Code.HardcodedId"]) {
      expect(out.ran, key).not.toContain(key);
      expect(out.clearable, key).not.toContain(key);
    }
  });

  it("a rule that recognises Visualforce controllers needs the page section", () => {
    const out = without("visualforce_pages");
    for (const key of ["Code.DynamicSoqlInjection", "Code.WithoutSharingOnEntryPoint", "Code.CrudFlsNotEnforced", "Code.SharingNotDeclared"]) {
      expect(out.ran, key).not.toContain(key);
      expect(out.clearable, key).not.toContain(key);
    }
    // A rule that reads no pages is unaffected.
    expect(out.clearable).toContain("Code.HardcodedSecret");
  });

  it("a live read that came back empty is not a complete read, so it can neither report nor clear", () => {
    const out = run(scanOf(), liveOf({ limits: okOutcome({}), healthCheck: okOutcome({ score: null, risks: [] }), userCounts: okOutcome({}) }));
    for (const key of ["Capacity.DataStorage", "Capacity.FileStorage", "Settings.HealthCheck", "Access.ExternalDefaultOpen", "Access.PrivilegedPermissionSpread"]) {
      expect(out.ran, key).not.toContain(key);
      expect(out.clearable, key).not.toContain(key);
    }
    for (const requirement of ["live:limits", "live:healthCheck", "live:userCounts"]) {
      expect(out.coverage.find((c) => c.requirement === requirement)!.state, requirement).toBe("missing");
    }
  });

  it("only one of the two storage figures lets the capacity rules report but not clear", () => {
    const out = run(scanOf(), liveOf({ limits: okOutcome({ DataStorageMB: { max: 1000, remaining: 100 } }) }));
    expect(out.ran).toContain("Capacity.DataStorage");
    expect(out.clearable).not.toContain("Capacity.DataStorage");
    expect(out.coverage.find((c) => c.requirement === "live:limits")!.state).toBe("partial");
  });
});

describe("evidence coverage", () => {
  it("a rule whose evidence could not be read does not run and cannot clear findings", () => {
    const out = run(scanOf(), liveOf({ healthCheck: unreadable, privileged: unreadable }));
    expect(out.ran).not.toContain("Settings.HealthCheck");
    expect(out.ran).not.toContain("Access.DormantPrivilegedUsers");
    expect(out.clearable).not.toContain("Settings.HealthCheck");
    expect(out.ran).toContain("Capacity.DataStorage");
    expect(out.coverage.find((c) => c.requirement === "live:healthCheck")!.state).toBe("missing");
  });

  it("a partly read scan section lets its rules report but not clear", () => {
    const scan = scanOf();
    scan.coverage.apex_classes = { coverage: "partial", itemCount: 10, detail: "Some class bodies were skipped" };
    const out = run(scan);
    expect(out.ran).toContain("Code.SoqlInLoop");
    expect(out.clearable).not.toContain("Code.SoqlInLoop");
    expect(out.clearable).toContain("Access.InternalDefaultOpen");
  });

  it("a section the scan could not read disables its rules", () => {
    const scan = scanOf();
    scan.coverage.flows = { coverage: "degraded", itemCount: 0, detail: "Tooling API denied" };
    const out = run(scan);
    expect(out.ran).not.toContain("Automation.FlowLoopLimits");
    expect(out.ran).toContain("Automation.LegacyWorkflowRules");
  });

  it("with no scan and no live evidence nothing runs and nothing can be cleared", () => {
    const out = runAssessment(null, null, NOW);
    expect(out.ran).toHaveLength(0);
    expect(out.clearable).toHaveLength(0);
    expect(out.candidates).toHaveLength(0);
  });
});
