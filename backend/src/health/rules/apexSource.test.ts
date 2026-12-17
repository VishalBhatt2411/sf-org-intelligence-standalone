import { describe, expect, it } from "vitest";
import {
  CALLOUT_RE,
  DML_RE,
  ENFORCES_ACCESS_RE,
  SOQL_RE,
  blankRanges,
  callableEntries,
  callableMethods,
  dynamicQueries,
  enclosingMethod,
  entryPoints,
  exposedMethods,
  findHardcodedIds,
  isHiddenSource,
  isTestSource,
  isValidId18,
  lengthWithoutComments,
  loopBodies,
  maskApex,
  matchesInLoops,
  settableTextFields,
  sharingOf,
  testRegions,
  touchesRecords,
  triggerHeader,
} from "./apexSource";

const inLoop = (src: string, re: RegExp) => {
  const masked = maskApex(src);
  return matchesInLoops(masked, loopBodies(masked), re).length;
};

describe("maskApex", () => {
  it("blanks comments and string contents but keeps length and line breaks", () => {
    const src = "// hi\nString s = 'a [SELECT] b'; /* x\ny */ Integer n;";
    const masked = maskApex(src);
    expect(masked).toHaveLength(src.length);
    expect(masked.split("\n")).toHaveLength(src.split("\n").length);
    expect(masked).not.toMatch(/SELECT|hi/);
    expect(masked).toContain("Integer n;");
  });

  it("keeps string contents when asked, still dropping comments", () => {
    const masked = maskApex("String s = 'abc'; // secret", true);
    expect(masked).toContain("'abc'");
    expect(masked).not.toContain("secret");
  });

  it("handles an escaped quote inside a string", () => {
    expect(maskApex("String s = 'it\\'s'; Integer n;")).toContain("Integer n;");
  });
});

describe("loop detection", () => {
  it("does not treat a query-for-loop as a query in a loop", () => {
    expect(inLoop("for (Account a : [SELECT Id FROM Account]) { a.Name = 'x'; }", SOQL_RE)).toBe(0);
  });

  it("flags a query inside a loop body", () => {
    expect(inLoop("for (Id i : ids) { List<Contact> c = [SELECT Id FROM Contact WHERE AccountId = :i]; }", SOQL_RE)).toBe(1);
  });

  it("flags dynamic queries and Database DML in a loop", () => {
    expect(inLoop("while (x) { Database.query(q); Database.insert(a); }", SOQL_RE)).toBe(1);
    expect(inLoop("for (A a : l) { Database.insert(a); }", DML_RE)).toBe(1);
  });

  it("flags DML statements in a loop but not method names or variables", () => {
    expect(inLoop("for (A a : l) { update a; }", DML_RE)).toBe(1);
    expect(inLoop("for (A a : l) { helper.update(a); String update2 = 'x'; }", DML_RE)).toBe(0);
  });

  it("handles a loop without braces and a do-while", () => {
    expect(inLoop("for (A a : l) update a;", DML_RE)).toBe(1);
    expect(inLoop("do { insert a; } while (more);", DML_RE)).toBe(1);
    expect(inLoop("do { x++; } while (more); insert a;", DML_RE)).toBe(0);
  });

  it("does not see loops or queries that only appear in strings and comments", () => {
    expect(inLoop("for (A a : l) { String s = '[SELECT Id FROM Account]'; // [SELECT Id FROM B]\n }", SOQL_RE)).toBe(0);
  });

  it("ignores code outside a loop", () => {
    expect(inLoop("List<A> l = [SELECT Id FROM A]; for (A a : l) { a.X = 1; }", SOQL_RE)).toBe(0);
  });

  it("finds callouts in nested loops", () => {
    expect(inLoop("for (A a : l) { for (B b : m) { HttpResponse r = new Http().send(req); } }", CALLOUT_RE)).toBe(1);
  });
});

describe("class facts", () => {
  it("recognises test code: a class annotated @isTest, or one using the legacy testMethod keyword", () => {
    expect(isTestSource(maskApex("@isTest private class T { }"))).toBe(true);
    expect(isTestSource(maskApex("@IsTest(SeeAllData=true)\npublic class T { }"))).toBe(true);
    expect(isTestSource(maskApex("public class T { static testMethod void m() {} }"))).toBe(true);
    expect(isTestSource(maskApex("// @isTest\npublic class T { }"))).toBe(false);
  });

  it("a production class that only contains an @isTest inner class or method is not test code as a whole", () => {
    expect(isTestSource(maskApex("public class P { @isTest private class Inner { } }"))).toBe(false);
    expect(isTestSource(maskApex("public class P { @isTest static void m() {} }"))).toBe(false);
  });

  it("reads the sharing keyword of the first class", () => {
    expect(sharingOf(maskApex("public with sharing class A {}"))).toBe("with");
    expect(sharingOf(maskApex("global without sharing class A {}"))).toBe("without");
    expect(sharingOf(maskApex("@AuraEnabled\npublic inherited sharing class A {}"))).toBe("inherited");
    expect(sharingOf(maskApex("public class A { class Inner with sharing {} }"))).toBeNull();
    expect(sharingOf(maskApex("public interface I {}"))).toBe("n/a");
  });

  it("lists the entry points that let outsiders in", () => {
    const masked = maskApex("@RestResource(urlMapping='/x/*') global class A { @AuraEnabled public static void m() {} }");
    expect(entryPoints(masked).sort()).toEqual(["@AuraEnabled", "@RestResource"]);
    expect(entryPoints(maskApex("public class A { void m() {} }"))).toEqual([]);
  });

  it("extracts exposed methods with their parameters and body", () => {
    const src = "public class A {\n  @AuraEnabled(cacheable=true)\n  public static List<Account> find(String name, Map<String,Object> opts) { return null; }\n  public static void other(String z) {}\n}";
    const methods = exposedMethods(maskApex(src));
    expect(methods).toHaveLength(1);
    expect(methods[0].name).toBe("find");
    expect(methods[0].params).toEqual(["name", "opts"]);
    expect(src.slice(methods[0].bodyStart, methods[0].bodyEnd)).toContain("return null");
  });
});

describe("dynamic query injection", () => {
  const analyse = (src: string) => {
    const raw = maskApex(src, true);
    return dynamicQueries(raw, maskApex(src));
  };
  const names = (src: string) => analyse(src).flatMap((q) => q.unsafe.map((u) => `${u.origin}:${u.name}`));

  it("flags a text parameter of a method others can call, concatenated straight into a query", () => {
    const found = analyse("public class A { public void m(String n) { Database.query('SELECT Id FROM Account WHERE Name = \\'' + n + '\\''); } }");
    expect(found).toHaveLength(1);
    expect(found[0].unsafe).toEqual([{ name: "n", origin: "parameter" }]);
    expect(found[0].method).toBe("m");
  });

  it("follows a local variable back to what is assigned to it", () => {
    expect(names("public class A { public void m(String n) { String q = 'SELECT Id FROM Account'; q += ' WHERE Name = ' + n; Database.query(q); } }")).toEqual(["parameter:n"]);
  });

  it("follows a value taken out of a map or wrapper parameter, through a cast and a trim", () => {
    expect(names("public class A { public void m(Map<String, Object> p) { String f = (String) p.get('filter'); Database.query('SELECT Id FROM A WHERE N = \\'' + f.trim() + '\\''); } }")).toEqual(["parameter:p"]);
    expect(names("public class A { public void m(Request req) { Database.query('SELECT Id FROM A WHERE N = \\'' + req.name + '\\''); } }")).toEqual(["parameter:req"]);
  });

  it("follows what is added to a collection and the elements of a loop", () => {
    expect(names("public class A { public void m(List<String> cols) { List<String> f = new List<String>(); for (String c : cols) { f.add(c); } Database.query('SELECT ' + String.join(f, ',') + ' FROM Account'); } }")).toEqual(["parameter:cols"]);
  });

  it("treats a public settable property as input, and a read-only or private one as not", () => {
    const withProperty = "public class C { public String term { get; set; } public String ro { get; private set; } public void go() { Database.query('SELECT Id FROM A WHERE N LIKE \\'%' + term + '%\\''); Database.query('SELECT Id FROM A WHERE N = \\'' + ro + '\\''); } }";
    expect(names(withProperty)).toEqual(["field:term"]);
    expect(settableTextFields(maskApex(withProperty))).toEqual(new Set(["term"]));
  });

  it("treats a request value as input", () => {
    expect(names("public class A { public A() { Database.query('SELECT Id FROM A WHERE Id = \\'' + ApexPages.currentPage().getParameters().get('id') + '\\''); } }")).toEqual(["request:ApexPages"]);
  });

  it("ignores a parameter of a method only its own class can call", () => {
    expect(analyse("public class A { private void m(String n) { Database.query('SELECT Id FROM A WHERE N = \\'' + n + '\\''); } void k(String n) { Database.query('SELECT Id FROM A WHERE N = \\'' + n + '\\''); } }")).toHaveLength(0);
  });

  it("accepts escaped values, numbers, typed values and literals", () => {
    expect(analyse("public class A { public void m(String n, Integer l) { Database.query('SELECT Id FROM A WHERE N = \\'' + String.escapeSingleQuotes(n) + '\\' LIMIT ' + Integer.valueOf(l)); } }")).toHaveLength(0);
    expect(analyse("public class A { public void m(Integer l, Id r, Date d) { Database.query('SELECT Id FROM A WHERE X = ' + l + ' AND R = \\'' + r + '\\' AND D = ' + d); } }")).toHaveLength(0);
    expect(analyse("public class A { void m() { Database.query('SELECT Id FROM Account'); } }")).toHaveLength(0);
  });

  it("String.valueOf is only as safe as its argument", () => {
    expect(names("public class A { public void m(String n, Integer l) { Database.query('SELECT Id FROM A WHERE N = \\'' + String.valueOf(n) + '\\' LIMIT ' + String.valueOf(l)); } }")).toEqual(["parameter:n"]);
  });

  it("reads only the branches of a ternary, so a bind name inside its literal text is not a value", () => {
    const src = "public class S { public static List<SObject> q(String typeKey, Set<String> keys) { String query = 'SELECT Id FROM Node WHERE Key IN :keys' + (String.isNotBlank(typeKey) ? ' AND Type = :typeKey' : ''); return Database.query(query); } }";
    expect(analyse(src)).toHaveLength(0);
    // ...but a value in a branch counts.
    expect(names("public class S { public static List<SObject> q(String t) { return Database.query('SELECT Id FROM N' + (t != null ? ' WHERE T = \\'' + t + '\\'' : '')); } }")).toEqual(["parameter:t"]);
  });

  it("does not treat values derived from schema describes, constants or calls as input", () => {
    const src = `public class R {
      private static final String BASE = 'SELECT Id';
      public static List<SObject> q(Schema.DescribeSObjectResult describe, Set<String> selected) {
        Set<String> fields = new Set<String>{ 'Id', 'Name' };
        fields.addAll(selectedFromDescribe(describe));
        return Database.query(BASE + ', ' + String.join(new List<String>(fields), ', ') + ' FROM ' + describe.getName() + ' LIMIT 5', AccessLevel.USER_MODE);
      }
    }`;
    expect(analyse(src)).toHaveLength(0);
  });

  it("an object name looked up in the global describe first is validated", () => {
    expect(analyse("public class A { public void m(String obj) { Schema.SObjectType t = Schema.getGlobalDescribe().get(obj); Database.query('SELECT Id FROM ' + obj); } }")).toHaveLength(0);
    expect(names("public class A { public void m(String obj) { Database.query('SELECT Id FROM ' + obj); } }")).toEqual(["parameter:obj"]);
  });

  it("reads the query from the first argument and notices user mode", () => {
    const src = "public class A { public void m(String n) { Database.queryWithBinds('SELECT Id FROM A WHERE N = \\'' + n + '\\'', new Map<String,Object>(), AccessLevel.USER_MODE); Database.query('SELECT Id FROM A WHERE N = \\'' + n + '\\''); } }";
    const found = analyse(src);
    expect(found.map((f) => [f.call, f.userMode])).toEqual([["Database.queryWithBinds", true], ["Database.query", false]]);
  });

  it("does not flag a call that is only in a comment or string", () => {
    expect(analyse("public class A { // Database.query(x + y);\n String s = 'Database.query(x + y)'; }")).toHaveLength(0);
  });

  it("does not flag bind-variable queries", () => {
    expect(analyse("public class A { public void m(String n) { List<Account> a = [SELECT Id FROM Account WHERE Name = :n]; } }")).toHaveLength(0);
  });
});

describe("where a position sits", () => {
  it("finds the innermost method, its parameters and whether others can call it", () => {
    const src = "public class A {\n public void outer(String a) { if (a != null) { run(a); } }\n private void inner(Integer b) { run(b); }\n}";
    const masked = maskApex(src);
    const at = (needle: string) => enclosingMethod(masked, masked.indexOf(needle));
    expect(at("run(a)")).toMatchObject({ name: "outer", params: ["a"], callable: true });
    expect(at("run(b)")).toMatchObject({ name: "inner", params: ["b"], callable: false });
    expect(enclosingMethod(masked, masked.indexOf("public class"))).toBeNull();
  });
});

describe("callable entries", () => {
  it("counts a method someone outside can call, not a property or an invocable method", () => {
    expect(callableEntries(maskApex("public class A { @AuraEnabled public String label; }"))).toEqual([]);
    expect(callableEntries(maskApex("public class A { @InvocableMethod public static void go(List<Id> ids) { } }"))).toEqual([]);
    expect(callableEntries(maskApex("public class A { @AuraEnabled(cacheable=true) public static List<Account> a() { return null; } }"))).toEqual(["@AuraEnabled"]);
    expect(callableEntries(maskApex("@RestResource(urlMapping='/x/*') global class A { @HttpGet global static String g() { return ''; } }"))).toEqual(["@RestResource"]);
  });
});

describe("class and trigger facts", () => {
  it("touchesRecords: custom metadata alone is not records", () => {
    expect(touchesRecords(maskApex("List<Cfg__mdt> c = [SELECT Id FROM Cfg__mdt];"))).toBe(false);
    expect(touchesRecords(maskApex("List<Account> a = [SELECT Id FROM Account];"))).toBe(true);
    expect(touchesRecords(maskApex("insert new Account(Name = 'x');"))).toBe(true);
    expect(touchesRecords(maskApex("Database.query(q);"))).toBe(true);
    expect(touchesRecords(maskApex("Integer n = 1;"))).toBe(false);
  });

  it("triggerHeader reads the object and the events", () => {
    expect(triggerHeader(maskApex("trigger T on Account (before insert, after Update) { }"))).toEqual({ object: "Account", events: ["before insert", "after update"] });
    expect(triggerHeader(maskApex("// trigger X on A (before insert)\nPlain text"))).toBeNull();
  });

  it("recognises the placeholder Salesforce returns for managed code", () => {
    expect(isHiddenSource("(hidden)")).toBe(true);
    expect(isHiddenSource("public class A { }")).toBe(false);
  });
});

describe("loops over batches", () => {
  const inBatch = (src: string, re: RegExp) => {
    const masked = maskApex(src);
    return matchesInLoops(masked, loopBodies(masked, { skipBatchLoops: true }), re).length;
  };

  it("skips a for-each over a list of batches, which is how limits are respected", () => {
    expect(inBatch("for (List<String> chunk : chunks(keys)) { List<A> r = [SELECT Id FROM A WHERE K IN :chunk]; }", SOQL_RE)).toBe(0);
    expect(inBatch("for (Set<Id> part : parts) { Database.query(q); }", SOQL_RE)).toBe(0);
  });

  it("still flags a loop over records and a loop inside a batch loop", () => {
    expect(inBatch("for (Account a : accounts) { Contact c = [SELECT Id FROM Contact WHERE AccountId = :a.Id]; }", SOQL_RE)).toBe(1);
    expect(inBatch("for (List<String> chunk : chunks) { for (String k : chunk) { Database.query(k); } }", SOQL_RE)).toBe(1);
  });

  it("a query-for-loop is not a batch loop: a query in its body is still a query per pass", () => {
    expect(inBatch("for (List<Account> page : [SELECT Id FROM Account]) { x(); }", SOQL_RE)).toBe(0);
    expect(inBatch("for (List<Account> page : [SELECT Id FROM Account]) { Database.query(q); }", SOQL_RE)).toBe(1);
  });

  it("the groups of a map are not batches: one statement per group is one statement per key", () => {
    expect(inBatch("for (List<Contact> g : byAccount.values()) { update g; }", DML_RE)).toBe(1);
    // A list of batches held in a variable is still the recommended pattern.
    expect(inBatch("for (List<Contact> g : batches) { update g; }", DML_RE)).toBe(0);
  });
});

describe("loops without braces", () => {
  it("a braceless loop owns one statement: an if block, both branches of an if/else, a try, a nested loop or a do-while", () => {
    expect(inLoop("for (Contact c : cs)\n if (c.Email != null) { c.Phone = '1'; }\n update cs;", DML_RE)).toBe(0);
    expect(inLoop("for (A a : l) if (a.X) update a; else delete a;", DML_RE)).toBe(2);
    expect(inLoop("for (A a : l) try { insert a; } catch (Exception e) { log(e); }\n update l;", DML_RE)).toBe(1);
    expect(inLoop("for (A a : l) for (B b : m) { insert b; }\n update l;", DML_RE)).toBe(1);
    expect(inLoop("for (A a : l) do { insert a; } while (more);\n update l;", DML_RE)).toBe(1);
    expect(inLoop("for (A a : l) if (x) { y(); } else if (z) { insert a; } else { w(); }\n update l;", DML_RE)).toBe(1);
  });

  it("a braceless loop is not stretched across the statements that follow its block", () => {
    expect(inLoop("for (A a : l) if (x) { y(); }\n insert z;\n while (c) { go(); }", DML_RE)).toBe(0);
  });
});

describe("the WithBinds query forms", () => {
  it("count as queries, in a loop as anywhere", () => {
    for (const call of ["queryWithBinds", "countQueryWithBinds", "getQueryLocatorWithBinds"]) {
      expect(inLoop(`for (A a : l) { Database.${call}(q, b, AccessLevel.USER_MODE); }`, SOQL_RE), call).toBe(1);
    }
  });
});

describe("access enforcement in user mode", () => {
  it("DML run `as user` enforces object and field access; `as system` and plain DML do not", () => {
    expect(ENFORCES_ACCESS_RE.test(maskApex("update as user acc;"))).toBe(true);
    expect(ENFORCES_ACCESS_RE.test(maskApex("insert as user new Account(Name = 'x');"))).toBe(true);
    expect(ENFORCES_ACCESS_RE.test(maskApex("delete as user old;"))).toBe(true);
    expect(ENFORCES_ACCESS_RE.test(maskApex("update as system acc;"))).toBe(false);
    expect(ENFORCES_ACCESS_RE.test(maskApex("update acc;"))).toBe(false);
  });
});

describe("test code inside a production class", () => {
  it("blanks an inner @isTest class and an @isTest method, in place, and keeps the production code", () => {
    const src = "public class P { public static void run() { for (A a : l) { insert a; } }\n @isTest private class T { @isTest static void t() { for (A a : l) { insert a; } } }\n @isTest static void m() { for (A a : l) { update a; } } }";
    const masked = maskApex(src);
    const regions = testRegions(masked);
    expect(regions).toHaveLength(2);
    const cleaned = blankRanges(masked, regions);
    expect(cleaned).toHaveLength(src.length);
    expect(cleaned.split("\n")).toHaveLength(src.split("\n").length);
    // Only the production loop's DML is left.
    expect(matchesInLoops(cleaned, loopBodies(cleaned), DML_RE)).toHaveLength(1);
    expect(cleaned).not.toContain("update");
  });

  it("finds an annotation that carries arguments", () => {
    const masked = maskApex("public class P { @isTest(SeeAllData=true) static void m() { insert a; } }");
    expect(blankRanges(masked, testRegions(masked))).not.toContain("insert");
  });
});

describe("callable methods", () => {
  it("leave out invocable methods, which a flow calls rather than a user", () => {
    const masked = maskApex("public class A { @AuraEnabled public static void a(String x) { } @InvocableMethod public static void b(List<String> y) { } }");
    expect(exposedMethods(masked).map((m) => m.name)).toEqual(["a", "b"]);
    expect(callableMethods(masked).map((m) => m.name)).toEqual(["a"]);
  });
});

describe("a value that is replaced by its escaped form", () => {
  const analyse = (src: string) => dynamicQueries(maskApex(src, true), maskApex(src));
  const names = (src: string) => analyse(src).flatMap((q) => q.unsafe.map((u) => `${u.origin}:${u.name}`));
  const q = (body: string) => `public class A { public void m(String n, String extra, Map<String, Object> p) { ${body} } }`;

  it("a parameter reassigned from String.escapeSingleQuotes before the query is no longer input", () => {
    expect(names(q("n = String.escapeSingleQuotes(n); Database.query('SELECT Id FROM A WHERE N = \\'' + n + '\\'');"))).toEqual([]);
  });

  it("neither is a local that took the raw value first", () => {
    expect(names(q("String f = (String) p.get('f'); f = String.escapeSingleQuotes(f); Database.query('SELECT Id FROM A WHERE N = \\'' + f + '\\'');"))).toEqual([]);
  });

  it("but the escape must come first, cover every path and be the whole value", () => {
    // After the query.
    expect(names(q("Database.query('SELECT Id FROM A WHERE N = \\'' + n + '\\''); n = String.escapeSingleQuotes(n);"))).toEqual(["parameter:n"]);
    // Only on one branch: the block that escaped it has closed by the time the query runs.
    expect(names(q("if (extra != null) { n = String.escapeSingleQuotes(n); } Database.query('SELECT Id FROM A WHERE N = \\'' + n + '\\'');"))).toEqual(["parameter:n"]);
    // More is added afterwards.
    expect(names(q("n = String.escapeSingleQuotes(n); n += extra; Database.query('SELECT Id FROM A WHERE N = \\'' + n + '\\'');"))).toEqual(["parameter:n"]);
    // The escaped value is joined to one that is not.
    expect(names(q("n = String.escapeSingleQuotes(n) + extra; Database.query('SELECT Id FROM A WHERE N = \\'' + n + '\\'');"))).toEqual(["parameter:n"]);
    // Escaping a different value does not clean this one.
    expect(names(q("extra = String.escapeSingleQuotes(extra); Database.query('SELECT Id FROM A WHERE N = \\'' + n + '\\'');"))).toEqual(["parameter:n"]);
  });
});

describe("values that cannot carry a quote or a clause", () => {
  const analyse = (src: string) => dynamicQueries(maskApex(src, true), maskApex(src));
  const names = (src: string) => analyse(src).flatMap((q) => q.unsafe.map((u) => `${u.origin}:${u.name}`));
  const method = (params: string, body: string) => `public class A { public void m(${params}) { ${body} } }`;

  it("a collection of ids or numbers is not text", () => {
    expect(analyse(method("List<Id> ids", "Database.query('SELECT Id FROM A WHERE Id IN (\\'' + String.join(ids, '\\',\\'') + '\\')');"))).toHaveLength(0);
    expect(analyse(method("Set<Id> ids", "Database.query('SELECT Id FROM A WHERE Id IN (\\'' + String.join(new List<Id>(ids), '\\',\\'') + '\\')');"))).toHaveLength(0);
    expect(analyse(method("List<Integer> sizes", "Database.query('SELECT Id FROM A LIMIT ' + sizes[0]);"))).toHaveLength(0);
    expect(analyse(method("Integer n", "List<Id> ids = new List<Id>(); Database.query('SELECT Id FROM A WHERE Id IN (\\'' + String.join(ids, '\\',\\'') + '\\')');"))).toHaveLength(0);
  });

  it("the size of a collection and the Id of a record are not text, whatever they are read from", () => {
    expect(analyse(method("List<String> names", "Database.query('SELECT Id FROM A LIMIT ' + names.size());"))).toHaveLength(0);
    expect(analyse(method("Account acc", "Database.query('SELECT Id FROM B WHERE AccountId = \\'' + acc.Id + '\\'');"))).toHaveLength(0);
  });

  it("a collection of strings and a text field of a record still are", () => {
    expect(names(method("List<String> names", "Database.query('SELECT Id FROM A WHERE N IN (\\'' + String.join(names, '\\',\\'') + '\\')');"))).toEqual(["parameter:names"]);
    expect(names(method("Account acc", "Database.query('SELECT Id FROM A WHERE N = \\'' + acc.Name + '\\'');"))).toEqual(["parameter:acc"]);
  });
});

describe("a name checked against a list of known names", () => {
  const analyse = (src: string) => dynamicQueries(maskApex(src, true), maskApex(src));
  const names = (src: string) => analyse(src).flatMap((q) => q.unsafe.map((u) => `${u.origin}:${u.name}`));
  const method = (body: string) => `public class A { private static final Set<String> ALLOWED = new Set<String>{ 'Name', 'Industry' }; @AuraEnabled public static List<Account> m(String f, String other) { ${body} } }`;

  it("an allow-list or a describe map consulted before the name is used validates it", () => {
    expect(analyse(method("if (!ALLOWED.contains(f)) { throw new AuraHandledException('no'); } return Database.query('SELECT Id FROM Account ORDER BY ' + f);"))).toHaveLength(0);
    expect(analyse(method("if (!Schema.SObjectType.Account.fields.getMap().containsKey(f)) { return null; } return Database.query('SELECT Id FROM Account ORDER BY ' + f);"))).toHaveLength(0);
  });

  it("checking some other name validates nothing", () => {
    expect(names(method("if (!ALLOWED.contains(other)) { return null; } return Database.query('SELECT Id FROM Account ORDER BY ' + f);"))).toEqual(["parameter:f"]);
    expect(names(method("return Database.query('SELECT Id FROM Account ORDER BY ' + f);"))).toEqual(["parameter:f"]);
  });
});

describe("hardcoded ids", () => {
  it("accepts only strings that are real IDs", () => {
    // 15-char account id with checksum suffix gives a valid 18-char form.
    expect(isValidId18("001000000000001AAA")).toBe(true);
    expect(isValidId18("001000000000001AAB")).toBe(false);
    const src = "String a = '001000000000001AAA'; String b = 'ApexTestAccount1'; String c = 'Opportunity_Stage'; Id d = '0125g000000AbCd';";
    const found = findHardcodedIds(maskApex(src), maskApex(src, true));
    expect(found).toContain("001000000000001AAA");
    expect(found).not.toContain("ApexTestAccount1");
    expect(found).not.toContain("Opportunity_Stage");
  });

  it("ignores IDs that are inside a comment", () => {
    const src = "// '001000000000001AAA'\nInteger n;";
    expect(findHardcodedIds(maskApex(src), maskApex(src, true))).toHaveLength(0);
  });
});

describe("lengthWithoutComments", () => {
  it("does not count comments", () => {
    expect(lengthWithoutComments("// c\nab/* xx */cd")).toBe("\nabcd".length);
  });
});
