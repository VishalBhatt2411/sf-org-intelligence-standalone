import { Alert, Box, Button, Chip, CircularProgress, Paper, Stack, Typography } from "@mui/material";
import { useQuery } from "@tanstack/react-query";
import { errorMessage } from "../explorer/nodeStyle";
import type { HealthApi, Overview, RuleInfo, SectionKey } from "./healthApi";
import { ACTIVE_STATUSES, POSTURE_STYLE, SECTION_LABEL, areaState, partialText, remediationParams, type FindingsFilter } from "./healthFormat";
import { FindingsTable } from "./FindingsTable";
import { FactsGrid, StatusPill } from "./healthParts";
import { healthKeys, useMethodology, useOverview } from "./healthQueries";

type Props = { api: HealthApi; section: SectionKey; onOpenFinding: (id: string) => void; onOpenFindings: (filter: FindingsFilter) => void };

// A short preview is enough here; the Findings page is the place to work through a long list.
const PREVIEW = 10;

function FindingsPreview({ api, section, kind, onOpenFinding, onOpenFindings, empty }: Props & { kind: "risk" | "improvement"; empty: string }) {
  const filters = { statuses: ACTIVE_STATUSES, sections: [section], kind, sort: "severity", direction: "desc" as const, limit: PREVIEW, offset: 0 };
  const page = useQuery({ queryKey: healthKeys.list(api.key, filters), queryFn: () => api.findings(remediationParams(filters)) });
  if (page.isLoading) return <CircularProgress size={20} />;
  if (page.isError) return <Alert severity="error">{errorMessage(page.error)}</Alert>;
  const data = page.data;
  return (
    <>
      <FindingsTable rows={data?.rows ?? []} onOpen={onOpenFinding} showSection={false} empty={empty} />
      {data && data.total > data.rows.length && (
        <Box sx={{ mt: 1 }}>
          <Button size="small" onClick={() => onOpenFindings({ sections: [section], kind })}>
            Show all {data.total} in Findings
          </Button>
        </Box>
      )}
    </>
  );
}

function CheckRow({ rule, overview }: { rule: RuleInfo; overview: Overview }) {
  const skipped = overview.skipped.find((s) => s.ruleKey === rule.key);
  const open = overview.findings.activeByRule[rule.key] ?? 0;
  return (
    <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "minmax(0, 1fr) 120px minmax(160px, 260px)" }, gap: 1.5, alignItems: "center", py: 1.25, borderTop: "1px solid", borderColor: "divider" }}>
      <Typography variant="body2">{rule.title}</Typography>
      <Box>
        <Chip size="small" variant="outlined" label={rule.kind === "risk" ? "Risk" : "Improvement"} />
      </Box>
      <Typography variant="body2" color={skipped ? "warning.main" : "text.secondary"}>
        {skipped ? `Not assessed · needs ${skipped.missing.join(", ")}` : open > 0 ? `${open} open` : overview.assessed ? "No open findings" : "Not assessed"}
      </Typography>
    </Box>
  );
}

// One area of the org: what was measured, the risks and improvements found, and every check that ran, including
// the ones that found nothing and the ones that could not run.
export function AreaView(props: Props) {
  const { api, section } = props;
  const overview = useOverview(api);
  const methodology = useMethodology(api);
  if (overview.isLoading) return <CircularProgress size={24} />;
  if (overview.isError || !overview.data) return <Alert severity="error">{errorMessage(overview.error)}</Alert>;
  const data = overview.data;
  const area = data.posture.areas.find((a) => a.section === section);
  const state = areaState(data, section);
  const notAssessed = state.none;
  // An empty list only says "none" for the checks that ran; for an area nothing ran in, it says so instead.
  const noneOpen = (what: string) => (notAssessed ? "Not assessed." : state.partial ? `No open ${what} among the checks that ran.` : `No open ${what}.`);
  const rules = (methodology.data?.rules ?? []).filter((r) => r.section === section);
  const blurb = methodology.data?.sections.find((s) => s.key === section)?.blurb ?? "";
  const didNotRun = data.skipped.filter((s) => s.section === section);
  const facts = data.facts.filter((f) => f.section === section);

  return (
    <Stack gap={2.5}>
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" gap={2}>
        <Box>
          <Typography variant="h6">{SECTION_LABEL[section]}</Typography>
          <Typography variant="body2" color="text.secondary">
            {blurb}
          </Typography>
        </Box>
        {area && (
          <Stack alignItems="flex-end" gap={0.5}>
            {notAssessed ? <Chip size="small" variant="outlined" label="Not assessed" /> : <StatusPill status={area.status} size="medium" />}
            {state.partial && (
              <Typography variant="caption" sx={{ color: POSTURE_STYLE.warning.fg }}>
                {partialText(state)}
              </Typography>
            )}
          </Stack>
        )}
      </Stack>

      {data.assessed && didNotRun.length > 0 && (
        <Alert severity="warning">
          {notAssessed ? "None of this area's checks could run, so nothing here says the area is healthy." : "Some checks in this area could not run, so their results are missing, not clean."}{" "}
          {didNotRun.map((s) => `${s.title} (needs ${s.missing.join(", ")})`).join("; ")}.
        </Alert>
      )}

      <FactsGrid facts={facts} />

      <Paper sx={{ p: 3 }}>
        <Typography variant="subtitle1" gutterBottom>
          Risks
        </Typography>
        <FindingsPreview {...props} kind="risk" empty={noneOpen("risks")} />
      </Paper>

      <Paper sx={{ p: 3 }}>
        <Typography variant="subtitle1">Improvements</Typography>
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
          Housekeeping and retired features. Not threats, and never part of the score.
        </Typography>
        <FindingsPreview {...props} kind="improvement" empty={noneOpen("improvements")} />
      </Paper>

      <Paper sx={{ p: 3 }}>
        <Typography variant="subtitle1" gutterBottom>
          Checks in this area
        </Typography>
        {rules.length === 0 ? <CircularProgress size={20} /> : rules.map((r) => <CheckRow key={r.key} rule={r} overview={data} />)}
      </Paper>
    </Stack>
  );
}
