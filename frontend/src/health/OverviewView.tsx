import { Alert, Box, CircularProgress, Grid, Paper, Stack, Typography } from "@mui/material";
import { errorMessage } from "../explorer/nodeStyle";
import type { AreaPosture, Fact, HealthApi, Overview, SectionKey } from "./healthApi";
import { POSTURE_STYLE, SECTION_LABEL, areaState, openRiskText, partialText, type AreaState } from "./healthFormat";
import { AssessButton, CoveragePanel, PostureCard, StatusPill } from "./healthParts";
import { useMethodology, useOverview, useTrend } from "./healthQueries";

type Props = { api: HealthApi; onOpenArea: (section: SectionKey) => void; onOpenMethodology: () => void };

function AreaCard({ area, blurb, state, facts, onOpen }: { area: AreaPosture; blurb: string; state: AreaState; facts: Fact[]; onOpen: () => void }) {
  return (
    <Box
      component="button"
      onClick={onOpen}
      sx={{ textAlign: "left", font: "inherit", color: "inherit", bgcolor: "background.paper", border: 1, borderColor: "divider", borderRadius: 3, p: 2, cursor: "pointer", "&:hover": { borderColor: "primary.main" }, display: "flex", flexDirection: "column", gap: 1 }}
    >
      <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1}>
        <Typography variant="subtitle1" fontWeight={600}>
          {SECTION_LABEL[area.section]}
        </Typography>
        {state.none ? (
          <Typography variant="caption" color="text.secondary">
            Not assessed
          </Typography>
        ) : (
          <StatusPill status={area.status} />
        )}
      </Stack>
      <Typography variant="caption" color="text.secondary">
        {blurb}
      </Typography>
      <Typography variant="body2">
        {state.none ? `None of this area's checks could run. Needs ${state.needs.join(", ") || "a scan or a live read"}.` : openRiskText(area.open)}
        {!state.none && area.improvements > 0 ? ` · ${area.improvements} improvement${area.improvements === 1 ? "" : "s"}` : ""}
      </Typography>
      {state.partial && (
        <Typography variant="caption" sx={{ color: POSTURE_STYLE.warning.fg }}>
          {partialText(state)}
        </Typography>
      )}
      {facts.slice(0, 3).map((f) => (
        <Typography key={f.label} variant="caption" color="text.secondary">
          {f.label}: <b>{f.value}</b>
        </Typography>
      ))}
    </Box>
  );
}

function Body({ api, overview, onOpenArea, onOpenMethodology }: Props & { overview: Overview }) {
  const trend = useTrend(api);
  const methodology = useMethodology(api);
  const blurbs = new Map((methodology.data?.sections ?? []).map((s) => [s.key, s.blurb]));
  return (
    <Stack gap={2.5}>
      <Grid container spacing={3}>
        <Grid item xs={12} md={4}>
          <PostureCard overview={overview} points={trend.data ?? []} onMethodology={onOpenMethodology} />
        </Grid>
        <Grid item xs={12} md={8}>
          <CoveragePanel overview={overview} />
        </Grid>
      </Grid>
      <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))", gap: 2 }}>
        {overview.posture.areas.map((area) => (
          <AreaCard key={area.section} area={area} blurb={blurbs.get(area.section) ?? ""} state={areaState(overview, area.section)} facts={overview.facts.filter((f) => f.section === area.section)} onOpen={() => onOpenArea(area.section)} />
        ))}
      </Box>
    </Stack>
  );
}

// Org Health overview: the same posture the Dashboard shows (both read one overview), plus what was and was not
// assessed and a card for each area to open.
export function OverviewView(props: Props) {
  const overview = useOverview(props.api);
  if (overview.isLoading) return <CircularProgress size={24} />;
  if (overview.isError || !overview.data) return <Alert severity="error">{errorMessage(overview.error)}</Alert>;
  if (!overview.data.assessed) {
    return (
      <Paper sx={{ p: 4, textAlign: "center" }}>
        <Typography variant="h6" gutterBottom>
          Not assessed yet
        </Typography>
        <Typography color="text.secondary" sx={{ mb: 2 }}>
          Nothing has been checked against Salesforce security guidance yet. An assessment runs after every scan; you can also run one now.
        </Typography>
        <AssessButton api={props.api} label="Assess now" />
      </Paper>
    );
  }
  return <Body {...props} overview={overview.data} />;
}
