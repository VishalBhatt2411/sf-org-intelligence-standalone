# Assessment: how findings, severity and the score are produced

The Dashboard, Org Health, the Findings queue, the downloadable report and the nav badge all read **one assessment**:
one rule catalog, one severity rubric, one finding store and one posture calculation. They cannot disagree because
there is nothing to disagree with; each screen is a different view of the same stored findings.

This replaces two earlier engines (a Tech Debt scanner and a separate Org Health scorer) that scored the same org 28
and 88 and raised different findings for the same code. Why each part of the old design was dropped is in
[What was removed](#what-was-removed).

The same text is shown in the app, generated from the code: **Org Health > Methodology**. If this document and that
tab ever differ, the tab (and `backend/src/health/catalog.ts`) is right.

## Principles

1. **A finding must be a real, explainable condition.** Every finding carries its evidence, why it matters, how to fix
   it and how to check the fix. A check that cannot say what it saw does not raise a finding.
2. **Severity is derived, not chosen.** A rule states three facts (impact, reach, evidence) and one table rates them.
   Two findings with the same facts always get the same severity, and each finding shows its three facts under
   "Why this severity".
3. **Critical is rare and earned.** It needs a *confirmed* condition that *people outside the company* can reach.
   Nothing detected by a pattern can be Critical, and nothing only administrators can reach can be Critical.
4. **Risk and improvement are different things.** A *risk* is something that could hurt and lowers the score. An
   *improvement* is housekeeping or a retired feature: it is listed, never scored, and never coloured as a threat.
5. **Not assessed is not passed.** A check whose evidence could not be read is reported as *not assessed*, says what it
   needed, and can never clear an existing finding. A score is shown with how many checks it rests on.
6. **No finding exists to make the list longer.** Unused components, metadata "debt" and dependency scoring were
   removed because they are not risks. Every remaining rule has a reason to exist (see the catalog).

## How an assessment runs

```
last completed scan ─┐                                           ┌─► OrgHealthFinding (the finding store)
  (Apex, LWC, VF,    ├─► engine: each rule runs only if ALL of ──┤
   flows, profiles,  │   its evidence was read                   └─► OrgHealthSnapshot (coverage, facts, skipped rules)
   sharing, ...)     │
live reads (Health  ─┘                                      posture = computePosture(stored findings), on every read
 Check, permissions,
 user types, limits)
```

- **Scan evidence** comes from the latest completed scan (`scanEvidence.ts`). **Live evidence** is read when the
  assessment runs (`orgSource.ts`), read-only:
  - Tooling API: `SecurityHealthCheck` (the score) and `SecurityHealthCheckRisks` (each graded setting);
  - SOQL: `PermissionSetAssignment` for active Standard users holding six powerful permissions, and a `GROUP BY
    UserType` count of active users;
  - REST: `/limits` (data and file storage).
- An assessment runs **after every scan** and on demand (**Re-assess**, or **Assess now** before the first). Re-assess
  reads the live settings again and re-applies every check to the latest scan; no new scan is needed.
- One assessment runs at a time per connection; a second request joins the one in flight.
- The assessment never fails a scan: errors after a scan are logged and the previous assessment stays.

### Coverage: what ran and what could not

Each rule declares what it `requires` (`scan:apex`, `scan:flows`, `live:healthCheck`, and so on; see
`REQUIREMENT_LABEL`). `engine.ts` then applies one rule:

| Evidence state | Rule runs? | May it auto-resolve findings it no longer raises? |
|---|---|---|
| all `ok` | yes | yes |
| some `partial` (read, but cut short) | yes | no |
| any `missing` (could not be read) | **no, reported as not assessed** | no |

So a Salesforce permission problem, a failed Tooling call or a scan section that errored never turns into "all clear".
A live read counts as read only if it carries the figures the rules use: a call that succeeds but returns nothing (no
Health Check results, no user counts, no storage limits) is `missing`, and one that returns only some of them (one of the
two storage figures) is `partial`. An empty answer is never read as a clean result. An empty list of permission holders
is a real answer (nobody holds the permission) and counts as read. A rule lists every scan section it reads: the
Visualforce pages (a controller is recognised through the page that names it) and the triggers (the secret, endpoint and
ID checks read them too) are requirements, so a section that failed switches off exactly the rules that would have
judged it blind.
The overview returns `skipped` (each rule that did not run and what it needed), `areaCoverage` (checks that ran per
area) and `coverage` (the state of every piece of evidence). The UI and the report show:

- "Based on N of M checks" on the score;
- "Not assessed" (never "Healthy") for an area none of whose checks ran, and "N of M checks ran" for a partly read one;
- which evidence was missing, in words.

## Findings

| Field | Meaning |
|---|---|
| `kind` | `risk` (scored) or `improvement` (never scored) |
| `severity` | `critical`, `high`, `medium`, `low` (see the rubric) |
| `confidence` | `high` for confirmed/strong evidence, `medium` for a pattern |
| `section` | `access`, `settings`, `code`, `automation`, `capacity` |
| `evidence`, `measured`, `expected` | what was seen, against what was expected |
| `explanation`, `risk`, `impact`, `remediation`, `validation`, `reference` | why it matters, how to fix, how to check, Salesforce guidance |
| `factors` | the rubric inputs shown as "Why this severity" |
| `fingerprint` | `sha256(section::ruleKey::componentKey)`: the finding's identity across assessments |

**Lifecycle** (`findings/findingSync.ts`):

- A new condition is stored as `open`. A condition seen again is refreshed in place; **triage fields are never
  overwritten** by an assessment.
- A finding the assessment no longer raises is auto-resolved only if its rule ran with complete evidence (or the rule no
  longer exists). `false_positive` stays as it is. Nothing is deleted.
- A resolved finding detected again reopens, with a note.
- An **accepted risk whose expiry date has passed reopens** (the stale date is cleared) on the next read, so a lapsed
  decision can never keep hiding a risk from the score or the queue.

**Triage** (`findings/findingTriage.ts`): status (`open`, `acknowledged`, `in_progress`, `risk_accepted`, `resolved`,
`false_positive`), owner, due date, notes, compensating control, risk-acceptance expiry (must be in the future) and a
mandatory reason for a false positive. Text is length-limited and unknown fields are rejected. Every change is an
audit event (who, when, old value, new value), shown as the finding's history.

## Severity

`backend/src/health/severity.ts` is the only place a severity is decided.

**Impact** (what goes wrong if the condition is real): `data_exposure`, `privilege`, `availability` ("severe");
`integrity`; `supportability`; `maintainability`.

**Reach** (who can trigger it): `external` (people outside the company), `user` (any signed-in user, by normal use),
`internal` (administrators or developers).

**Evidence** (how directly the facts demonstrate the problem):
`confirmed` (read directly from Salesforce, and the condition itself is the problem), `strong` (precisely identified,
but whether it is harmful depends on context the assessment cannot see) and `heuristic` (a pattern that usually, but
not always, indicates the problem).

| Impact | Reach | Evidence | Severity |
|---|---|---|---|
| maintainability | any | any | Low |
| supportability | any | confirmed | Medium |
| supportability | any | strong or heuristic | Low |
| severe | external | confirmed | **Critical** |
| severe | any | heuristic | Medium |
| severe | external or user | confirmed or strong | High |
| severe | internal | confirmed | High |
| severe | internal | strong | Medium |
| integrity | external or user | confirmed or strong | Medium |
| integrity | internal | confirmed or strong | Low |
| integrity | any | heuristic | Low |

(Rows are read top to bottom within an impact; the first that matches applies.)

**Fixed grades.** For a condition Salesforce itself already grades (Health Check), Salesforce's grade is the evidence and
is mapped, not re-derived: High Risk is High, Medium Risk is Medium, Low Risk is Low and is an improvement.
Informational and Meets Standard settings are not reported. A baseline deviation alone is never Critical.

**Worked examples**

| Condition | Impact / reach / evidence | Severity |
|---|---|---|
| Guest profile can edit or delete an object | data exposure / external / confirmed | Critical |
| Guest profile can read Account | data exposure / external / strong | High |
| Request value concatenated into a system-mode query | data exposure / user / strong | High |
| Same, but the query runs in user mode | integrity / user / strong | Medium |
| Query in a loop inside a trigger | availability / user / strong | High |
| Same in a regular class (volume depends on callers) | availability / user / heuristic | Medium |
| `without sharing` on an externally callable class | data exposure / user / heuristic | Medium |
| Hard-coded record ID | maintainability | Low (improvement) |

## Score and status (`health/posture.ts`)

The posture reads only stored findings, on every request, so triage moves it immediately.

1. Only **risks** count; improvements never do.
2. Only **active** findings count (`open`, `acknowledged`, `in_progress`). Resolved, accepted and false-positive findings
   do not.
3. Each rule deducts the points of its worst active finding, plus half of that again for every doubling of the number
   of findings: `points × (1 + log2(n) / 2)`. Repeating one problem 100 times cannot hide the other rules, and the
   tenth identical code finding does not count as much as the first.
4. Score = `100 − Σ deductions`, rounded, never below 0.

| Severity | Points |
|---|---|
| Critical | 25 |
| High | 10 |
| Medium | 4 |
| Low | 1 |

**Bands:** Healthy 80 or more, Needs attention 55 to 79, At risk below 55.

**Severity adjusts the label:** any open critical means *At risk* whatever the score; an open high keeps the org from
being *Healthy*; medium and low findings alone never make it *At risk* (a long list of moderate items is "Needs
attention", not an emergency). The reason is shown when a rule, not the number, decided the status.

**Per-area status** is the worst open risk in the area, not an average: Critical for a critical, Needs attention for a
high or medium, Healthy otherwise.

**Dashboard groups** are exactly one Findings-queue filter each, so a count always opens the list it counts:

| Group | Meaning | Filter |
|---|---|---|
| Act now | open critical and high risks | `kind=risk`, severity critical or high |
| Plan | open medium and low risks | `kind=risk`, severity medium or low |
| Improve | active improvements, never scored | `kind=improvement` |

## Rule catalog (28 rules)

Authoritative source: `backend/src/health/catalog.ts` (each rule's "looks at", "why it matters", "severity" and
"needs" text is shown in the Methodology tab).

| Area | Rule | Kind | Needs |
|---|---|---|---|
| **Access & Sharing** | Powerful permission held by many users | risk | live permission holders, user types |
| | Powerful permission on an inactive account | risk | live permission holders |
| | Guest user can read business data | risk | profiles |
| | External default access is open | risk | sharing defaults, user types |
| | Every internal user can edit every record | improvement | sharing defaults |
| **Org Security Settings** | Setting below Salesforce's security baseline | risk | live Health Check |
| **Apex, LWC & Visualforce** | Possible SOQL injection | risk | Apex classes, Visualforce pages |
| | Externally callable class ignores record sharing | risk | Apex classes, Visualforce pages |
| | Externally callable class does not check field access | risk | Apex classes, Visualforce pages |
| | Credential or key written into code | risk | Apex classes, triggers |
| | Callout over unencrypted HTTP | risk | Apex classes, triggers |
| | Query / data change / callout / email send inside a loop (4 rules) | risk | Apex classes, triggers |
| | Apex code approaching the org limit | risk | Apex classes, triggers |
| | Component writes unsanitised HTML | risk | Lightning components |
| | Visualforce page outputs unescaped values | risk | Visualforce pages |
| | Externally callable class has no sharing keyword | improvement | Apex classes, Visualforce pages |
| | Record ID written into code | improvement | Apex classes, triggers |
| | More than one trigger for the same event | improvement | Apex triggers |
| **Automation** | Flow queries or changes data inside a loop | risk | flows |
| | Screen flow ignores sharing | risk | flows |
| | Active Workflow Rules / Active Process Builder processes | improvement | workflow rules / flows |
| | Flow has no fault path | improvement | flows |
| **Capacity** | Data storage nearly full | risk | live limits |
| | File storage nearly full | risk | live limits |

Why some familiar checks are absent: *unused* objects, fields, classes and flows, metadata counts, dependency fan-in and
fan-out, and complexity were removed because none of them is a risk (see below). Workflow Rules and Process Builder
are improvements, not risks, because Salesforce ended support on 31 December 2025 but they keep running.

### How the code checks are limited, on purpose

`rules/apexSource.ts` reads source text, per class; it does not run or fully parse Apex. To keep false positives low it:

- ignores **test code**: a class annotated `@isTest`, the legacy `testMethod`, and an `@isTest` inner class or method
  inside an ordinary class (that part is blanked, the production code around it is still judged). It ignores
  **managed-package code** (Salesforce hides that source, and the Dashboard says how many classes could be read) and
  **deactivated classes and triggers** (their status is read from the scan's graph; one whose status is unknown counts as
  active). A deactivated class that never runs is not judged for loops, injection, sharing or field access; a credential
  in its source is still reported, because the text is readable by everyone who can read code;
- treats a **query for-loop** and a **loop over batches** as safe (the values of a map are one group per key, not
  batches), a loop with or without braces as a loop (a statement that merely follows a braceless loop is not inside
  it), and a query whose **object is chosen at run time** (`'SELECT Id FROM ' + describe.getName()`) as not a query per
  record: SOQL reads one object per statement, so a loop that visits object types needs one query each and cannot be
  rewritten as a single query before the loop. The cost is a per-record loop that also builds its `FROM` at run time
  would be missed. It does not flag `callout:` Named Credentials as secrets, nor a value that is plainly a placeholder
  (a run of `x` or `*`, `<password>`, `your-key-here`); a real value that only begins like one (`xK9#mP2...`) is still
  flagged;
- reports SOQL injection only where a *caller-supplied* value (a public method's text parameter, a settable property,
  an `ApexPages`/`RestContext` request value) is concatenated into a dynamic query without `escapeSingleQuotes` or a
  bind. Not flagged: literals, numbers, lists or sets of Ids or numbers, a collection's size, an Id read from a record,
  schema-derived names, parameters of private helpers, a value reassigned from `String.escapeSingleQuotes` before the
  query (`n = String.escapeSingleQuotes(n);`), and an identifier that is checked against an allow-list or the schema's
  field map before it is used. The `WithBinds` query forms are checked like the others;
- treats a class as **externally callable** only through an `@AuraEnabled` method, `@RemoteAction`, REST or `webservice`
  method, an inbound-email handler, or a controller/extension named by a Visualforce page (an `@AuraEnabled` property
  only carries a value, and an `@InvocableMethod` is called by a flow, so neither is an entry point). Field access
  counts as enforced by `WITH USER_MODE`, `WITH SECURITY_ENFORCED`, `AccessLevel.USER_MODE`, DML `as user`,
  `stripInaccessible` or an `isAccessible`-style check;
- rates the weaker patterns Medium or Low and says on the finding that it is a pattern.

A figure that decides a threshold (data and file storage, the Apex size limit) is cut to one decimal, never rounded up,
so 99.96% is reported as 99.9% and High, not as full and Critical.

## What was removed

| Removed | Why |
|---|---|
| Tech Debt score (28) and Org Health Metadata/Code scores (88/92) | Two scores for one org, from two engines with different rules. Replaced by the one posture. |
| `unused_*` findings (1273 on the reference org) | An unreferenced component is not a risk and the usage index is incomplete (dynamic references, packages, reports). Noise that buried real findings. |
| Metadata size, dependency and "complexity" scoring | Measured how big the org is, not whether anything is wrong. |
| Data tab (completeness, duplicates, staleness) | Sampled record quality is not a security or configuration finding, and a 200-record sample is not evidence. |
| Per-finding AI "Explain" | Findings now carry their own evidence, impact and remediation. (Component-level Explain on the Components page remains, and needs an AI key.) |
| Criticals from heuristics | Severity is derived; a pattern is at most Medium. |

On upgrade, a migration (`20261217120000_unified_assessment`) deletes the stored findings and snapshots of the earlier
design and drops the legacy `findings`, `ai_recommendations` and `org_health_runs` tables. Triage made on those old
findings (owners, notes, accepted risks) is **not carried over**: their rules no longer exist and their severities
were not trustworthy. The first assessment recreates findings from the current scan.

## Known limits and what is not verified

- Code checks are text heuristics, **per class**: input passed from one class to another is not followed. A finding says
  whether it is a precise match or a pattern; heuristics can still be wrong in both directions, which is why none of
  them is above High and none above Medium unless the structure is precisely matched.
- The allow-list and in-place-escape recognition for SOQL injection looks for the check and the reassignment inside the
  same method; it does not follow the code's control flow, so a check that does not actually guard the use would still be
  taken as a guard. It errs toward reporting less, which is the stated trade-off of this rule.
- Visualforce controllers are recognised only through the pages that name them.
- Managed-package Apex is hidden by Salesforce and is not assessed.
- Live settings and permissions are read when an assessment runs; a change made afterwards is seen at the next one.
- Permission holders are capped at 20,000 rows; if the cap is hit the check runs as *partial* and says so.
- **The live Salesforce field names (`SecurityHealthCheckRisks`, `PermissionSetAssignment` joins, `/limits` keys) are
  written from Salesforce's documentation and have not yet been run against a real org by this project.** If a read
  fails, the dependent checks report *not assessed*, never "passed" (that behaviour is tested). Run **Assess now** once
  against a real org and check the Org Health coverage panel to confirm every check ran.
- Not a substitute for a security review of your code or for Salesforce's own Health Check.

## API

All under `/connections/:connectionId/health` and behind the session cookie:

| Route | Purpose |
|---|---|
| `GET /overview` | posture, counts, coverage, skipped rules, facts, findings summary |
| `GET /trend` | score over time (up to 60 assessments) |
| `GET /methodology` | the rules, rubric, score formula and limits (what the Methodology tab renders) |
| `POST /assess` | read live settings and re-apply every check to the latest scan |
| `GET /findings`, `GET /findings/:id`, `/related`, `/history`, `/navigate` | the queue, one finding, same-component findings, audit history, the graph node |
| `PATCH /findings/:id` | triage |
| `GET /remediation`, `/remediation/summary`, `/remediation/export` | filtered, sorted, paged queue, its counts and a CSV |

Outside this prefix: `GET /scans/:scanId/export?format=pdf|xlsx` (the report reads the same findings and posture),
`/scans/:id/components`, `/scans/:id/explain-component`, `/scans/:id/setup-link`.

## Changing or adding a rule

1. Add it to `RULES` in `catalog.ts` with its `kind`, `requires`, plain-language `looks at`, `why`, `severity` text and
   Salesforce guidance link. The Methodology view and the coverage logic pick it up from there.
2. Implement it under `rules/`, raising candidates with `judge({ impact, reach, evidence })`. Never pass a severity.
   State the evidence honestly: `confirmed` only when the data read proves the condition is the problem.
3. Give it a test for a positive, a clean case, and the edge that would be a false positive. Rules are pure functions
   of `ScanEvidence` and `LiveEvidence`, so they need no database.
4. If its severity text in the catalog and its rubric inputs disagree, fix the catalog: it is the user-facing contract.
