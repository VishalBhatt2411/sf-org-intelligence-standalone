// Reading Apex source without a parser. Every detector works on text with comments and string contents blanked
// out (same length, so an index in one form is the same place in the other), which removes the two biggest sources
// of false findings: matching inside a comment, and matching inside a string literal such as a test fixture.
// What is left is still a heuristic, and the rules say so through their evidence level.

export type Range = [number, number];

// Comments become spaces. With keepStrings false the text between quotes is blanked too (quotes stay), so
// `'a + b'` can never look like code; with keepStrings true string contents are kept for rules that read them.
export function maskApex(src: string, keepStrings = false): string {
  const out: string[] = [];
  const n = src.length;
  let i = 0;
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === "/" && d === "/") {
      while (i < n && src[i] !== "\n") {
        out.push(" ");
        i++;
      }
      continue;
    }
    if (c === "/" && d === "*") {
      out.push("  ");
      i += 2;
      while (i < n && !(src[i] === "*" && src[i + 1] === "/")) {
        out.push(src[i] === "\n" ? "\n" : " ");
        i++;
      }
      if (i < n) {
        out.push("  ");
        i += 2;
      }
      continue;
    }
    if (c === "'") {
      out.push("'");
      i++;
      while (i < n && src[i] !== "'") {
        if (src[i] === "\\" && i + 1 < n) {
          out.push(keepStrings ? src.slice(i, i + 2) : "  ");
          i += 2;
          continue;
        }
        out.push(keepStrings || src[i] === "\n" ? src[i] : " ");
        i++;
      }
      if (i < n) {
        out.push("'");
        i++;
      }
      continue;
    }
    out.push(c);
    i++;
  }
  return out.join("");
}

// Characters outside comments: the figure Salesforce counts against the org's 6 MB Apex limit.
export function lengthWithoutComments(src: string): number {
  let count = 0;
  const n = src.length;
  let i = 0;
  while (i < n) {
    if (src[i] === "/" && src[i + 1] === "/") {
      while (i < n && src[i] !== "\n") i++;
      continue;
    }
    if (src[i] === "/" && src[i + 1] === "*") {
      i += 2;
      while (i < n && !(src[i] === "*" && src[i + 1] === "/")) i++;
      i += 2;
      continue;
    }
    if (src[i] === "'") {
      count++;
      i++;
      while (i < n && src[i] !== "'") {
        if (src[i] === "\\") {
          count++;
          i++;
        }
        count++;
        i++;
      }
      count++;
      i++;
      continue;
    }
    count++;
    i++;
  }
  return count;
}

export function lineOf(src: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < src.length; i++) if (src[i] === "\n") line++;
  return line;
}

// Index of the bracket closing the one at `open`, or -1.
export function matchClose(code: string, open: number, o: string, c: string): number {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === o) depth++;
    else if (code[i] === c && --depth === 0) return i;
  }
  return -1;
}

const space = (ch: string | undefined): boolean => ch !== undefined && /\s/.test(ch);

// A for-each whose variable is itself a collection and whose source is not a query: the code is walking a list of
// batches (`for (List<String> chunk : chunk(names, 200))`). Running one query per batch is how to stay inside the
// query-size and limit rules, so it is the fix for a query in a loop, not an instance of it. A SOQL for-loop in
// batch form (`for (List<Account> a : [SELECT ...])`) is not exempt: its batches are record batches, not a bounded list.
const BATCH_LOOP_HEADER_RE = /^\s*(?:final\s+)?(?:List|Set)\s*<[^:;]*>\s+\w+\s*:(?!\s*\[)/;
// The groups of a map (`byAccount.values()`) are not batches of a bounded list: there is one per key, so a statement
// per group is a statement per key.
const MAP_VALUES_SOURCE_RE = /\.\s*values\s*\(\s*\)\s*$/;
const isBatchHeader = (header: string): boolean => BATCH_LOOP_HEADER_RE.test(header) && !MAP_VALUES_SOURCE_RE.test(header);

const ELSE_RE = /\s*else\b/y;
const AFTER_BLOCK_RE = /\s*(?:else|catch|finally)\b/y;
const AFTER_DO_BLOCK_RE = /\s*(?:else|catch|finally|while)\b/y;

function followedBy(re: RegExp, code: string, from: number): boolean {
  re.lastIndex = from;
  return re.test(code);
}

// Where the statement that starts at `start` ends: after the first `;` outside any bracket, or after the brace that
// closes its block. An `else` after either still belongs to the statement, and so do `catch` and `finally` after a
// block, and the `while (...)` that closes a do-while.
function statementEnd(code: string, start: number): number {
  const isDo = /^do\b/.test(code.slice(start, start + 3));
  let depth = 0;
  for (let j = start; j < code.length; j++) {
    const ch = code[j];
    if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]") depth--;
    else if (ch === "}") {
      depth--;
      if (depth <= 0 && !followedBy(isDo ? AFTER_DO_BLOCK_RE : AFTER_BLOCK_RE, code, j + 1)) return j + 1;
    } else if (ch === ";" && depth <= 0 && !followedBy(ELSE_RE, code, j + 1)) return j + 1;
  }
  return code.length;
}

// The bodies of for / while / do loops. The header of a loop is not part of its body, so the query of a
// query-for-loop (`for (Account a : [SELECT ...])`, which Salesforce recommends) is evaluated once and is not "in" it.
// With `skipBatchLoops`, loops that walk a list of batches are left out (their inner loops are still returned).
export function loopBodies(code: string, options: { skipBatchLoops?: boolean } = {}): Range[] {
  const ranges: Range[] = [];
  const re = /\b(for|while|do)\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code))) {
    const kw = m[1];
    let i = m.index + kw.length;
    let batch = false;
    if (kw !== "do") {
      while (space(code[i])) i++;
      if (code[i] !== "(") continue;
      const close = matchClose(code, i, "(", ")");
      if (close < 0) continue;
      batch = kw === "for" && isBatchHeader(code.slice(i + 1, close));
      i = close + 1;
    }
    if (batch && options.skipBatchLoops) continue;
    while (space(code[i])) i++;
    if (code[i] === "{") {
      const end = matchClose(code, i, "{", "}");
      if (end > 0) ranges.push([i + 1, end]);
    } else if (kw !== "do" && code[i] !== ";" && i < code.length) {
      // A loop without braces owns the next statement, whatever shape it has. A trailing `while (...);` of a
      // do-while owns nothing.
      ranges.push([i, statementEnd(code, i)]);
    }
  }
  return ranges;
}

export function matchesInLoops(code: string, loops: Range[], pattern: RegExp): number[] {
  if (loops.length === 0) return [];
  const re = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`);
  const hits: number[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(code))) {
    if (m[0].length === 0) re.lastIndex++;
    if (loops.some(([a, b]) => m!.index >= a && m!.index < b)) hits.push(m.index);
  }
  return hits;
}

// The Database methods that run a query written as text, with and without bind maps.
const DATABASE_QUERY_METHODS = "query|countQuery|getQueryLocator|queryWithBinds|countQueryWithBinds|getQueryLocatorWithBinds";

const DATABASE_QUERY_CALL_RE = new RegExp(`\\bDatabase\\s*\\.\\s*(?:${DATABASE_QUERY_METHODS})\\s*\\(`, "i");
export const SOQL_RE = new RegExp(`\\[\\s*SELECT\\b|${DATABASE_QUERY_CALL_RE.source}`, "i");
export const DML_RE = /(?<![\w.])(?:insert|update|upsert|delete|undelete|merge)\s+[A-Za-z_[(]|\bDatabase\s*\.\s*(?:insert|update|upsert|delete|undelete|merge)\s*\(/i;
export const CALLOUT_RE = /\bWebServiceCallout\s*\.\s*invoke\s*\(|\.\s*send\s*\(\s*\w+\s*\)/i;
export const EMAIL_RE = /\bMessaging\s*\.\s*sendEmail\s*\(/i;

// Salesforce returns this in place of the body of managed-package code, which a subscriber cannot read or change.
export const isHiddenSource = (body: string): boolean => body.trim() === "(hidden)";

// A file is test code as a whole when its class is annotated @isTest (the annotation comes before the declaration) or
// it uses the legacy testMethod keyword. A production class that merely contains an @isTest inner class or method is
// not: see testRegions.
export function isTestSource(masked: string): boolean {
  if (/\btestMethod\b/i.test(masked)) return true;
  const firstType = /\b(?:class|interface|enum)\s+[A-Za-z_]\w*/i.exec(masked);
  return /@isTest\b/i.test(firstType ? masked.slice(0, firstType.index) : masked);
}

// The test-only parts of a file that is not test code itself: each `@isTest` inner class or method, from its annotation
// to the end of its body. Judged as production code they would be reported for loops and queries that only ever run in
// a test; left out, the production code around them is still judged.
export function testRegions(masked: string): Range[] {
  const ranges: Range[] = [];
  const re = /@isTest\b/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(masked))) {
    let i = m.index + m[0].length;
    while (space(masked[i])) i++;
    if (masked[i] === "(") {
      const close = matchClose(masked, i, "(", ")");
      if (close < 0) continue;
      i = close + 1;
    }
    while (i < masked.length && masked[i] !== "{" && masked[i] !== ";") i++;
    if (masked[i] === ";") ranges.push([m.index, i + 1]);
    else if (masked[i] === "{") {
      const end = matchClose(masked, i, "{", "}");
      if (end < 0) continue;
      ranges.push([m.index, end + 1]);
      // Anything inside belongs to the region already.
      re.lastIndex = end + 1;
    }
  }
  return ranges;
}

// The text with each range blanked to spaces (line breaks kept), so an index and a line number mean the same place.
export function blankRanges(text: string, ranges: Range[]): string {
  if (ranges.length === 0) return text;
  let out = "";
  let at = 0;
  for (const [from, to] of [...ranges].sort((a, b) => a[0] - b[0])) {
    if (from < at) continue;
    out += text.slice(at, from) + text.slice(from, to).replace(/[^\n]/g, " ");
    at = to;
  }
  return out + text.slice(at);
}

// Ways user input can reach this code: the entry points Salesforce itself documents as externally callable.
const ENTRY_POINTS: Array<[RegExp, string]> = [
  [/@AuraEnabled\b/i, "@AuraEnabled"],
  [/@RemoteAction\b/i, "@RemoteAction"],
  [/@RestResource\b/i, "@RestResource"],
  [/\bwebservice\s+static\b/i, "webservice"],
  [/Messaging\s*\.\s*InboundEmailHandler\b/i, "inbound email handler"],
  [/@InvocableMethod\b/i, "@InvocableMethod"],
];
export const entryPoints = (masked: string): string[] => ENTRY_POINTS.filter(([re]) => re.test(masked)).map(([, name]) => name);

// Ways code outside this code base can actually call into it: a method marked for Lightning, Visualforce, REST,
// SOAP or inbound email. An @AuraEnabled *property* only lets a value travel to a component, so it is not one.
export function callableEntries(masked: string): string[] {
  const methods = callableMethods(masked).map((m) => m.via.toLowerCase());
  const labels = new Map([["@auraenabled", "@AuraEnabled"], ["@remoteaction", "@RemoteAction"], ["@httpget", "@RestResource"], ["@httppost", "@RestResource"], ["@httpput", "@RestResource"], ["@httppatch", "@RestResource"], ["@httpdelete", "@RestResource"], ["webservice", "webservice"]]);
  const found = new Set(methods.map((v) => labels.get(v) ?? v));
  if (/\bMessaging\s*\.\s*InboundEmailHandler\b/i.test(masked)) found.add("inbound email handler");
  return [...found];
}

export type Sharing = "with" | "without" | "inherited" | null;
// The sharing keyword on the file's first class; null when it declares none. Interfaces and enums have none to declare.
export function sharingOf(masked: string): Sharing | "n/a" {
  const type = /\b(class|interface|enum)\s+[A-Za-z_]\w*/i.exec(masked);
  if (!type) return "n/a";
  if (type[1].toLowerCase() !== "class") return "n/a";
  const head = /(?:^|[;}\n])([^;{}]*?)\bclass\s+[A-Za-z_]\w*/i.exec(masked);
  const modifiers = head?.[1] ?? "";
  const k = /\b(with|without|inherited)\s+sharing\b/i.exec(modifiers);
  return k ? (k[1].toLowerCase() as Sharing) : null;
}

export const hasSoqlOrDml = (masked: string): boolean => SOQL_RE.test(masked) || DML_RE.test(masked);

// Whether the code reads or writes records that have object and field security to enforce. Custom metadata types
// (__mdt) are configuration every user of the code may read and have no field security to apply, so a class that
// only reads them is not reading anyone's records.
export function touchesRecords(masked: string): boolean {
  if (DML_RE.test(masked) || DATABASE_QUERY_CALL_RE.test(masked)) return true;
  for (const m of masked.matchAll(/\[\s*SELECT\b[^\]]*?\bFROM\s+(\w+)/gis)) if (!/__mdt$/i.test(m[1])) return true;
  return false;
}

// The object and the events a trigger runs on, from its header: `trigger T on Account (before insert, after update)`.
export function triggerHeader(masked: string): { object: string; events: string[] } | null {
  const m = /\btrigger\s+\w+\s+on\s+(\w+)\s*\(([^)]*)\)/i.exec(masked);
  if (!m) return null;
  return { object: m[1], events: m[2].split(",").map((e) => e.trim().toLowerCase().replace(/\s+/g, " ")).filter(Boolean) };
}

// Evidence that field- and object-level security is enforced somewhere in the file: a query or DML run in user mode
// (`WITH USER_MODE`, `AccessLevel.USER_MODE`, `update as user x;`), stripInaccessible, or an explicit permission check.
export const ENFORCES_ACCESS_RE = /\bWITH\s+(?:SECURITY_ENFORCED|USER_MODE)\b|\bAccessLevel\s*\.\s*(?:USER_MODE|withUserMode)\b|\b(?:insert|update|upsert|delete|undelete|merge)\s+as\s+user\b|\bstripInaccessible\s*\(|\.\s*(?:isAccessible|isCreateable|isUpdateable|isDeletable)\s*\(\s*\)/i;

export type ExposedMethod = { name: string; params: string[]; bodyStart: number; bodyEnd: number; via: string };

const METHOD_RE =
  /(@AuraEnabled[^\n(;{}]*(?:\([^)]*\))?|@RemoteAction|@Http(?:Get|Post|Put|Patch|Delete)|@InvocableMethod[^\n(;{}]*(?:\([^)]*\))?|\bwebservice)\s*(?:(?:public|global|private|protected|static|final|override|virtual)\s+)*[\w<>,.[\]? ]+?\s+(\w+)\s*\(([^)]*)\)\s*\{/gi;

type ParamDecl = { type: string; name: string };

function paramDecls(list: string): ParamDecl[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of list) {
    if (ch === "<") depth++;
    else if (ch === ">") depth--;
    if (ch === "," && depth === 0) {
      parts.push(current);
      current = "";
    } else current += ch;
  }
  parts.push(current);
  const decls: ParamDecl[] = [];
  for (const part of parts) {
    const text = part.trim().replace(/^final\s+/i, "");
    const at = text.search(/\s+[A-Za-z_]\w*$/);
    if (at > 0) decls.push({ type: text.slice(0, at).trim(), name: text.slice(at).trim() });
  }
  return decls;
}

const paramNames = (list: string): string[] => paramDecls(list).map((d) => d.name);

// Methods a caller outside the code base can invoke, with their parameter names and body range. This includes an
// invocable method, which a flow calls.
export function exposedMethods(masked: string): ExposedMethod[] {
  const out: ExposedMethod[] = [];
  const re = new RegExp(METHOD_RE.source, METHOD_RE.flags);
  let m: RegExpExecArray | null;
  while ((m = re.exec(masked))) {
    const open = m.index + m[0].length - 1;
    const close = matchClose(masked, open, "{", "}");
    out.push({ name: m[2], params: paramNames(m[3]), bodyStart: open, bodyEnd: close < 0 ? masked.length : close, via: m[1].trim().split(/[\s(]/)[0] });
  }
  return out;
}

// The exposed methods that someone outside the code base can call: not an invocable method, which a flow calls. One
// definition of "callable" for every rule, so a method is judged the same whatever else its class declares.
export const callableMethods = (masked: string): ExposedMethod[] => exposedMethods(masked).filter((m) => m.via.toLowerCase() !== "@invocablemethod");

// What a value in a query can be traced back to.
export type TaintOrigin = "parameter" | "field" | "request";
export type Tainted = { name: string; origin: TaintOrigin };

export type DynamicQuery = {
  index: number;
  call: string;
  // Concatenated values that trace back to something a caller can supply: a text parameter of the enclosing method,
  // a public settable property (how a Visualforce page or a component hands a value to Apex), or a request source
  // such as ApexPages or RestContext. A value that comes from a literal, a constant, a number or the schema is not
  // listed: nothing shows it carries input, and flagging every concatenation would bury the ones that do.
  unsafe: Tainted[];
  // The method the query sits in, when it can be told.
  method: string | null;
  // The call passes AccessLevel.USER_MODE: the platform applies the caller's object, field and sharing access to
  // the query whatever its text, so an injection cannot read more than the caller may already see.
  userMode: boolean;
};

// Splits `raw` at the characters of `masked` accepted by `isSep` that sit outside any bracket. `masked` and `raw`
// are the same text with and without string contents, so an index means the same place in both.
function splitTop(masked: string, raw: string, isSep: (i: number) => boolean): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < masked.length; i++) {
    const ch = masked[i];
    if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") depth--;
    else if (depth === 0 && isSep(i)) {
      parts.push(raw.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(raw.slice(start).trim());
  return parts.filter((p) => p.length > 0);
}

const splitPlus = (raw: string): string[] => {
  const masked = maskApex(raw);
  return splitTop(masked, raw, (i) => masked[i] === "+" && masked[i + 1] !== "+" && masked[i - 1] !== "+");
};
const splitComma = (raw: string): string[] => {
  const masked = maskApex(raw);
  return splitTop(masked, raw, (i) => masked[i] === ",");
};

// The two branches of `cond ? a : b`, or null when the expression is not a ternary. Only the branches can end up in
// the query; the condition decides which, so it is not part of the value.
function ternaryBranches(raw: string): [string, string] | null {
  const masked = maskApex(raw);
  let depth = 0;
  let q = -1;
  let nested = 0;
  for (let i = 0; i < masked.length; i++) {
    const ch = masked[i];
    if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") depth--;
    else if (depth === 0 && ch === "?" && masked[i + 1] !== "." && masked[i + 1] !== "?" && masked[i - 1] !== "?") {
      if (q < 0) q = i;
      else nested++;
    } else if (depth === 0 && ch === ":" && q >= 0) {
      if (nested > 0) nested--;
      else return [raw.slice(q + 1, i).trim(), raw.slice(i + 1).trim()];
    }
  }
  return null;
}

// `(expr)` as a whole, not `(a).b()`.
function unwrapParens(t: string): string | null {
  if (!t.startsWith("(")) return null;
  return matchClose(t, 0, "(", ")") === t.length - 1 ? t.slice(1, -1) : null;
}

const STRING_LITERAL_RE = /^'(?:[^'\\]|\\.)*'$/;
const ESCAPED_RE = /^String\s*\.\s*escapeSingleQuotes\s*\(/i;
// Conversions that produce a number, a date or a boolean (or fail), so they cannot carry a quote or a clause.
const NUMERIC_SAFE_RE = /^(?:Integer|Long|Double|Decimal|Boolean|Date|Datetime)\s*\.\s*valueOf\s*\(|^\(\s*(?:Integer|Long|Double|Decimal)\s*\)/i;
// String.valueOf(x) is x's own text, so what x is decides.
const VALUE_OF_RE = /^String\s*\.\s*valueOf\s*\(([\s\S]*)\)$/i;
const JOIN_RE = /^String\s*\.\s*join\s*\(/i;
// `new List<String>(source)` carries what its source carries; `new Set<String>{ a, b }` carries its elements.
const NEW_COLLECTION_RE = /^new\s+(?:List|Set)\s*<[^>]*>\s*(?:\(([\s\S]*)\)|\{([\s\S]*)\})$/i;
const CAST_RE = /^\(\s*[A-Za-z_][\w.<>,\s]*\)\s*(?=[A-Za-z_(])/;

// A call whose result is a number or a boolean, or an Id read from a record, cannot carry a quote or a clause: a
// collection's size, a string's length, a membership test, `account.Id`.
const SAFE_RESULT_RE = /\.\s*(?:size|length|indexOf|lastIndexOf|hashCode|compareTo|isEmpty|isBlank|isNotBlank|isNumeric|isAlpha|isAlphanumeric|contains|containsKey|containsIgnoreCase|startsWith|endsWith|equals|equalsIgnoreCase)\s*\([^()]*\)\s*$|\.\s*Id\s*$/i;

// Where a request value enters Apex without being a parameter.
const REQUEST_ROOTS = new Set(["ApexPages", "RestContext"]);

// What a name is followed through: the enclosing method's source with comments removed and strings kept (`file`), the
// same text with strings blanked (`masked`, the same length, so an index means the same place in both), the position
// of the query in it (`at`, null when the query is not inside a method), and which names a caller can set.
type TaintScope = { file: string; masked: string; at: number | null; params: ReadonlySet<string>; fields: ReadonlySet<string> };

// Types whose values cannot carry a quote or a clause: numbers, dates, booleans and Ids.
const SAFE_SCALARS = "Integer|Long|Double|Decimal|Boolean|Date|Datetime|Time|Id";

// A value of one of these types, or a list or set of them, cannot carry a quote or a clause whatever it was assigned from.
const isTypedSafe = (name: string, file: string): boolean => new RegExp(`\\b(?:${SAFE_SCALARS})\\s+${name}\\b|\\b(?:List|Set)\\s*<\\s*(?:${SAFE_SCALARS})\\s*>\\s+${name}\\b`).test(file);

// An identifier (an object, a field, a sort column) cannot be made safe by escaping it: it has to be one of a known
// set. A lookup in the org's schema, or an `if` on a list of allowed names (or on the schema's field map) before the
// name is used, is that check. It is not followed through the code, only looked for in the method, the same as the
// describe lookup always was.
const isCheckedAgainstKnownNames = (name: string, file: string): boolean =>
  new RegExp(
    `getGlobalDescribe\\s*\\(\\s*\\)\\s*\\.\\s*(?:get|containsKey)\\s*\\(\\s*${name}\\b|describeSObjects\\s*\\(\\s*new\\s+List<String>\\s*\\{\\s*${name}\\b|\\bif\\s*\\([^;{}]*\\.\\s*(?:contains|containsKey)\\s*\\(\\s*${name}\\s*\\)`,
  ).test(file);

// Whether the block that holds `from` is still open at `to`: no brace closes between them that opened before `from`.
function blockStillOpen(masked: string, from: number, to: number): boolean {
  let depth = 0;
  for (let i = from; i < to; i++) {
    if (masked[i] === "{") depth++;
    else if (masked[i] === "}" && --depth < 0) return false;
  }
  return true;
}

// The text with every String.escapeSingleQuotes(...) call blanked, to see what else an expression mentions.
function withoutEscapeCalls(masked: string): string {
  let out = masked;
  for (const m of masked.matchAll(/String\s*\.\s*escapeSingleQuotes\s*\(/gi)) {
    const close = matchClose(masked, m.index! + m[0].length - 1, "(", ")");
    if (close > 0) out = out.slice(0, m.index) + " ".repeat(close + 1 - m.index!) + out.slice(close + 1);
  }
  return out;
}

// `n = String.escapeSingleQuotes(n);` replaces what the name held, so at the query it carries the escaped value
// whatever it held before. Only an assignment still in force where the query runs counts: the last one before the
// query, in a block that is still open there, whose value does not depend on the name's old value and is not tainted
// itself, and after which nothing more is added to the name.
function reassignedSafely(name: string, scope: TaintScope, depth: number, seen: ReadonlySet<string>): boolean {
  if (scope.at === null || depth >= 2) return false;
  let last: { start: number; end: number; rhs: string; maskedRhs: string } | null = null;
  for (const m of scope.masked.matchAll(new RegExp(`(?<![\\w.])${name}\\s*=(?![=>])\\s*([^;]+);`, "g"))) {
    const start = m.index!;
    if (start >= scope.at) break;
    if (!blockStillOpen(scope.masked, start, scope.at)) continue;
    const rhsEnd = start + m[0].length - 1;
    const rhsStart = rhsEnd - m[1].length;
    last = { start, end: rhsEnd + 1, rhs: scope.file.slice(rhsStart, rhsEnd).trim(), maskedRhs: scope.masked.slice(rhsStart, rhsEnd) };
  }
  if (!last) return false;
  if (new RegExp(`(?<![\\w.])${name}\\s*(?:\\+?=(?![=>])|\\.\\s*(?:add|addAll|put|putAll)\\s*\\()`).test(scope.masked.slice(last.end, scope.at))) return false;
  // A new value built from the old one (`n = n.trim()`) is as safe as the old one was, which is the question.
  if (new RegExp(`(?<![\\w.])${name}\\b`).test(withoutEscapeCalls(last.maskedRhs))) return false;
  return taintOf(last.rhs, scope, depth + 1, seen).length === 0;
}

// Everything a local name is given in the method: assignments, elements added to a collection, and the source of a
// for-each that names it.
const assignmentsTo = (name: string, file: string): string[] => [
  ...[...file.matchAll(new RegExp(`(?<![\\w.])${name}\\s*\\+?=(?![=>])\\s*([^;]+);`, "g"))].map((a) => a[1].trim()),
  ...[...file.matchAll(new RegExp(`(?<![\\w.])${name}\\s*\\.\\s*(?:add|addAll)\\s*\\(([^;]*)\\)\\s*;`, "g"))].map((a) => a[1].trim()),
  ...[...file.matchAll(new RegExp(`\\bfor\\s*\\(\\s*[\\w.<>,\\s]+?\\s${name}\\s*:\\s*([^)]+)\\)`, "g"))].map((a) => a[1].trim()),
];

// The values in `expr` that can carry text a caller chose into the query, following a local name back to what it is
// given (two levels deep). `scope.file` is the enclosing method's source with comments removed and strings kept.
function taintOf(expr: string, scope: TaintScope, depth: number, seen: ReadonlySet<string>): Tainted[] {
  const out: Tainted[] = [];
  for (const term of splitPlus(expr)) {
    if (STRING_LITERAL_RE.test(term) || ESCAPED_RE.test(term) || NUMERIC_SAFE_RE.test(term) || SAFE_RESULT_RE.test(term)) continue;
    const inner = unwrapParens(term);
    if (inner !== null) {
      out.push(...taintOf(inner, scope, depth, seen));
      continue;
    }
    const branches = ternaryBranches(term);
    if (branches) {
      out.push(...branches.flatMap((b) => taintOf(b, scope, depth, seen)));
      continue;
    }
    const valueOf = VALUE_OF_RE.exec(term);
    if (valueOf) {
      out.push(...taintOf(valueOf[1], scope, depth, seen));
      continue;
    }
    if (JOIN_RE.test(term)) {
      // The separator is a literal in practice; what matters is the collection being joined.
      const [list] = splitComma(term.slice(term.indexOf("(") + 1, term.lastIndexOf(")")));
      if (list) out.push(...taintOf(list, scope, depth, seen));
      continue;
    }
    const created = NEW_COLLECTION_RE.exec(term);
    if (created) {
      const parts = created[1] !== undefined ? [created[1]] : splitComma(created[2] ?? "");
      out.push(...parts.flatMap((part) => taintOf(part, scope, depth, seen)));
      continue;
    }
    const root = /^([A-Za-z_]\w*)/.exec(term.replace(CAST_RE, ""))?.[1];
    if (!root) continue;
    if (REQUEST_ROOTS.has(root)) out.push({ name: root, origin: "request" });
    else if (isTypedSafe(root, scope.file) || isCheckedAgainstKnownNames(root, scope.file)) continue;
    else if (reassignedSafely(root, scope, depth, seen)) continue;
    else if (scope.params.has(root)) out.push({ name: root, origin: "parameter" });
    else if (scope.fields.has(root)) out.push({ name: root, origin: "field" });
    else if (depth < 2 && !seen.has(root)) {
      const next = new Set(seen).add(root);
      for (const assigned of assignmentsTo(root, scope.file)) out.push(...taintOf(assigned, scope, depth + 1, next));
    }
  }
  const unique = new Map(out.map((t) => [`${t.origin}:${t.name}`, t]));
  return [...unique.values()];
}

const NOT_A_METHOD = new Set(["if", "for", "while", "switch", "catch", "else", "try", "do", "when", "finally", "return", "new", "super", "this"]);

// `callable` is false for a method only its own class can call (private, or no access modifier, which Apex treats as private).
export type MethodSpan = { name: string; params: string[]; headerStart: number; bodyStart: number; bodyEnd: number; callable: boolean };

// The innermost method (or constructor) whose body contains `index`, read from declarations: a name and a
// parameter list followed by a block, outside the control-flow keywords.
export function enclosingMethod(masked: string, index: number): MethodSpan | null {
  let best: MethodSpan | null = null;
  const re = /\b([A-Za-z_]\w*)\s*\(([^()]*)\)\s*(?:throws\s+[\w.,\s]+)?\{/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(masked)) && m.index < index) {
    if (NOT_A_METHOD.has(m[1].toLowerCase())) continue;
    // A declaration has a type or modifier before its name; a call followed by a block does not.
    const before = masked.slice(Math.max(0, m.index - 60), m.index).trimEnd();
    if (!/[\w>\]]$/.test(before) && !/\b(?:public|private|protected|global)\s*$/i.test(before)) continue;
    const open = m.index + m[0].length - 1;
    const close = matchClose(masked, open, "{", "}");
    if (close >= 0 && index > open && index < close && (!best || open > best.bodyStart)) {
      const boundary = Math.max(masked.lastIndexOf(";", m.index), masked.lastIndexOf("{", m.index), masked.lastIndexOf("}", m.index));
      best = { name: m[1], params: paramNames(m[2]), headerStart: m.index, bodyStart: open, bodyEnd: close, callable: /\b(?:public|global|protected)\b/i.test(masked.slice(boundary + 1, m.index)) };
    }
  }
  return best;
}

// A parameter of any other type than these can hold text a caller chose (a string, a collection of strings, a wrapper
// object, a record). These cannot: a number, a date, an Id, a list or set of those, or a piece of schema.
const NON_TEXT_TYPE_RE = new RegExp(`^(?:${SAFE_SCALARS}|Type|Schema\\s*\\.\\s*\\w+|SObjectType|SObjectField|DescribeSObjectResult|DescribeFieldResult)\\b|^(?:List|Set)\\s*<\\s*(?:${SAFE_SCALARS})\\s*>`, "i");

function textParams(header: string): Set<string> {
  const open = header.indexOf("(");
  const close = header.lastIndexOf(")");
  if (open < 0 || close < open) return new Set();
  return new Set(paramDecls(header.slice(open + 1, close)).filter((d) => !NON_TEXT_TYPE_RE.test(d.type)).map((d) => d.name));
}

// Public properties and fields that a Visualforce page, a component or a flow can set from outside the class.
export function settableTextFields(masked: string): Set<string> {
  const out = new Set<string>();
  const re = /\b(?:public|global)\s+(?!static\b|final\b)(?:transient\s+)?(?:String|Object|List\s*<\s*String\s*>)\s+([A-Za-z_]\w*)\s*(\{[^}]*\}|;|=)/gi;
  for (const m of masked.matchAll(re)) {
    const accessors = m[2];
    if (accessors.startsWith("{") && (!/\bset\b/i.test(accessors) || /\b(?:private|protected)\s+set\b/i.test(accessors))) continue;
    out.add(m[1]);
  }
  return out;
}

const DYNAMIC_CALL_RE = new RegExp(`\\b(Database\\s*\\.\\s*(?:${DATABASE_QUERY_METHODS})|Search\\s*\\.\\s*query)\\s*\\(`, "gi");

// Dynamic SOQL/SOSL whose text is built with `+` from a value a caller can supply, without String.escapeSingleQuotes
// or a bind variable. `raw` is the source with comments removed and strings kept; `masked` is the same with strings
// blanked.
export function dynamicQueries(raw: string, masked: string): DynamicQuery[] {
  const out: DynamicQuery[] = [];
  const fields = settableTextFields(masked);
  const re = new RegExp(DYNAMIC_CALL_RE.source, DYNAMIC_CALL_RE.flags);
  let m: RegExpExecArray | null;
  while ((m = re.exec(masked))) {
    const open = m.index + m[0].length - 1;
    const close = matchClose(masked, open, "(", ")");
    if (close < 0) continue;
    // The query text is the first argument; the others are binds and the access level.
    const [query, ...rest] = splitComma(raw.slice(open + 1, close));
    if (!query) continue;
    const method = enclosingMethod(masked, m.index);
    // Names are followed within the method only, so another method's variables cannot colour this one.
    const scope: TaintScope = {
      file: method ? raw.slice(method.headerStart, method.bodyEnd + 1) : raw,
      masked: method ? masked.slice(method.headerStart, method.bodyEnd + 1) : masked,
      at: method ? m.index - method.headerStart : null,
      // The parameters of a method only its own class can call are not input: they hold whatever this class passes.
      params: method?.callable ? textParams(raw.slice(method.headerStart, method.bodyStart)) : new Set(),
      fields,
    };
    const tainted = taintOf(query, scope, 0, new Set());
    if (tainted.length > 0) out.push({ index: m.index, call: m[1].replace(/\s+/g, ""), unsafe: tainted, method: method?.name ?? null, userMode: rest.some((a) => /^AccessLevel\s*\.\s*USER_MODE$/i.test(a)) });
  }
  return out;
}

// ---- queries that choose their object at run time ----

const STRING_LITERAL_CONTENT_RE = /^'((?:[^'\\]|\\.)*)'$/;

// Whether the query run by the Database call that starts at `index` names the object it reads at run time
// (`'SELECT Id FROM ' + describe.getName()`) instead of in its text. SOQL reads one object per statement, so a loop that
// visits object types needs one query for each type and cannot be rewritten as one query before it: the usual remedy
// for a query in a loop does not apply, and the loop is bounded by how many types it visits, not by how many records
// there are. Only text that can be traced here is judged: text the code receives from elsewhere (a parameter, a field)
// says nothing about its object, so it is not. An inline `[SELECT ... FROM Object]` always names its object. `raw` and
// `masked` are the source with and without string contents.
export function queriesObjectChosenAtRunTime(raw: string, masked: string, index: number): boolean {
  const call = new RegExp(`^\\s*Database\\s*\\.\\s*(?:${DATABASE_QUERY_METHODS})\\s*\\(`, "i").exec(masked.slice(index, index + 120));
  if (!call) return false;
  const open = index + call[0].length - 1;
  const close = matchClose(masked, open, "(", ")");
  if (close < 0) return false;
  const [first] = splitComma(raw.slice(open + 1, close));
  if (!first) return false;
  let text = first;
  if (/^[A-Za-z_]\w*$/.test(first)) {
    // A variable: everything the method gave it before the call, in order.
    const from = enclosingMethod(masked, index)?.headerStart ?? 0;
    const given = [...raw.slice(from, index).matchAll(new RegExp(`(?<![\\w.])${first}\\s*\\+?=(?![=>])\\s*([^;]+);`, "g"))].map((a) => a[1].trim());
    if (given.length === 0) return false;
    text = given.join(" + ");
  }
  // The FROM that matters is the outermost one: a subquery's own FROM (inside parentheses) names a relationship.
  const terms = splitPlus(text);
  let depth = 0;
  for (let i = 0; i < terms.length; i++) {
    const literal = STRING_LITERAL_CONTENT_RE.exec(terms[i]);
    if (!literal) continue;
    const content = literal[1];
    for (let k = 0; k < content.length; k++) {
      if (content[k] === "(") depth++;
      else if (content[k] === ")") depth--;
      else if (depth <= 0 && (k === 0 || !/\w/.test(content[k - 1])) && /^FROM\b/i.test(content.slice(k))) {
        // `' FROM ' + x`: the object is the next term. `' FROM Account WHERE ...'`: it is written in the text.
        return /^\s*$/.test(content.slice(k + 4)) && i + 1 < terms.length && !STRING_LITERAL_RE.test(terms[i + 1]);
      }
    }
  }
  return false;
}

// ---- hardcoded IDs ----

const CHECKSUM_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ012345";

// A Salesforce 18-character ID ends in a three-character case-safe checksum of its first 15; a string that
// satisfies it is an ID, not a coincidence.
export function isValidId18(id: string): boolean {
  if (!/^[a-zA-Z0-9]{18}$/.test(id)) return false;
  let suffix = "";
  for (let block = 0; block < 3; block++) {
    let bits = 0;
    for (let k = 0; k < 5; k++) {
      const ch = id[block * 5 + k];
      if (ch >= "A" && ch <= "Z") bits += 1 << k;
    }
    suffix += CHECKSUM_ALPHABET[bits];
  }
  return suffix === id.slice(15);
}

// Key prefixes of the records people most often hardcode (record types, profiles, roles, queues, accounts, users).
const ID_PREFIXES = ["001", "003", "005", "006", "00Q", "00e", "00E", "00G", "012", "01p", "01q", "02i", "0PS", "0Hn", "00D", "500", "701", "a0", "a1", "a2", "a3", "a4"];

export function findHardcodedIds(masked: string, raw: string): string[] {
  const out: string[] = [];
  for (const m of raw.matchAll(/'([a-zA-Z0-9]{15}|[a-zA-Z0-9]{18})'/g)) {
    const id = m[1];
    if (masked[m.index!] !== "'") continue;
    const valid = id.length === 18 ? isValidId18(id) : ID_PREFIXES.some((p) => id.startsWith(p)) && /\d/.test(id) && /[a-z]/.test(id) && /[A-Z]/.test(id);
    if (valid) out.push(id);
  }
  return out;
}
