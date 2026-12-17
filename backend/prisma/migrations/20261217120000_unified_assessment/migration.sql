-- One assessment, one finding store.
--
-- The app used to run two unrelated engines: a Tech Debt rule set that wrote per-scan rows into "findings", and
-- an Org Health engine that wrote fingerprinted rows into "org_health_findings". They scored the same org
-- differently and contradicted each other. Both are replaced by a single assessment whose findings live in
-- "org_health_findings" and carry the evidence behind their severity.
--
-- Findings from the retired rule sets were rated by rules that treated any non-standard setting as a risk, so
-- they are not carried over: keeping them would put unreliable severities next to the new, evidence-based ones.
-- The next assessment repopulates the table.

DELETE FROM "org_health_findings";
DELETE FROM "org_health_snapshots";

ALTER TABLE "org_health_findings" RENAME COLUMN "contributors" TO "factors";
ALTER TABLE "org_health_findings" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'risk';
ALTER TABLE "org_health_findings" ADD COLUMN "reference" TEXT;

DROP TABLE "ai_recommendations";
DROP TABLE "findings";
DROP TABLE "org_health_runs";
