import { useQuery } from "@tanstack/react-query";
import { Alert, Box, Button, Chip, CircularProgress, Grid, Paper, Stack, Typography } from "@mui/material";
import { CartesianGrid, Cell, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ExportReportButton } from "../components/ExportReportButton";
import { errorMessage } from "../explorer/nodeStyle";
import { SEVERITIES, healthApi, type Overview, type SectionKey, type Severity, type TrendPoint } from "../health/healthApi";
import { ACTIVE_STATUSES, BUCKET_FILTER, POSTURE_STYLE, SECTION_LABEL, SEVERITY_STYLE, formatDate, remediationParams, relativeTime, totalOpen, type FindingsFilter } from "../health/healthFormat";
import { AreaList, AssessButton, CountTile, CoveragePanel, FactsGrid, PostureCard, SeverityBadge } from "../health/healthParts";
import { healthKeys, useOverview, useTrend } from "../health/healthQueries";
import { SEVERITY_HEX } from "../severity";

// The Dashboard is a summary of the assessment. Every number on it comes from the same overview Org Health reads,
// and every count opens the Findings list filtered to exactly the findings it counted.

const MUTED_TEXT = "#5E6878";
const RADIAN = Math.PI / 180;

function renderSliceLabel(props: any) {
  const { cx, cy, midAngle, outerRadius, value } = props;
  const radius = outerRadius + 16;
  const x = cx + radius * Math.cos(-midAngle * RADIAN);
  const y = cy + radius * Math.sin(-midAngle * RADIAN);
  return (
    <text x={x} y={y} textAnchor={x > cx ? "start" : "end"} dominantBaseline="central" fontSize={13} fontWeight={700} fill="#11151B">
      {value}
    </text>
  );
}

function TrendTooltip({ active, payload }: any) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload as TrendPoint;
  return (
    <Paper sx={{ px: 1.5, py: 1 }} elevation={3}>
      <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
        {formatDate(p.at)}
      </Typography>
      <Typography variant="body2" sx={{ fontWeight: 700 }}>
        {p.score} / 100 · {POSTURE_STYLE[p.status].label}
      </Typography>
    </Paper>
  );
}

// Open risks by severity. Improvements are not threats and are not in this chart.
function SeveritySplit({ open, onOpen }: { open: Record<Severity, number>; onOpen: (s: Severity) => void }) {
  const data = SEVERITIES.map((s) => ({ name: s, value: open[s] })).filter((d) => d.value > 0);
  const total = totalOpen(open);
  if (total === 0) {
    return (
      <Typography color="text.secondary" sx={{ py: 2 }}>
        No open risks among the checks that ran.
      </Typography>
    );
  }
  return (
    // Side by side on a wide card; stacked on a phone, where the chart would otherwise be squeezed off the card.
    <Box sx={{ display: "flex", flexDirection: { xs: "column", sm: "row" }, alignItems: { xs: "stretch", sm: "center" }, gap: 2 }}>
      <Stack spacing={1} sx={{ minWidth: { sm: 130 }, flexShrink: 0 }}>
        {data.map((d) => (
          <Stack key={d.name} direction="row" spacing={1} alignItems="center" onClick={() => onOpen(d.name)} sx={{ cursor: "pointer", "&:hover": { opacity: 0.75 } }}>
            <Box sx={{ width: 10, height: 10, borderRadius: "50%", bgcolor: SEVERITY_HEX[d.name], flexShrink: 0 }} />
            <Typography variant="body2" sx={{ flexGrow: 1 }}>
              {SEVERITY_STYLE[d.name].label}
            </Typography>
            <Typography variant="body2" sx={{ fontWeight: 700 }}>
              {d.value}
            </Typography>
          </Stack>
        ))}
      </Stack>
      <Box sx={{ position: "relative", flexGrow: 1, minWidth: 0, height: 190 }}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={data} dataKey="value" nameKey="name" innerRadius={50} outerRadius={75} paddingAngle={2} onClick={(entry) => onOpen(entry.name as Severity)} cursor="pointer" label={renderSliceLabel} labelLine={{ stroke: "#D8DEE7" }}>
              {data.map((entry) => (
                <Cell key={entry.name} fill={SEVERITY_HEX[entry.name]} />
              ))}
            </Pie>
            <Tooltip />
          </PieChart>
        </ResponsiveContainer>
        <Box sx={{ position: "absolute", top: "50%", left: "50%", transform: "translate(-50%, -50%)", textAlign: "center", pointerEvents: "none" }}>
          <Typography variant="h5" sx={{ fontWeight: 700, lineHeight: 1.1 }}>
            {total}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            open risks
          </Typography>
        </Box>
      </Box>
    </Box>
  );
}

// One line with an ellipsis on a wide card; wrapped on a phone, where cutting a title short would hide what the
// finding is about.
const WRAP_ON_PHONE = { whiteSpace: { xs: "normal", sm: "nowrap" }, overflow: "hidden", textOverflow: "ellipsis", overflowWrap: "anywhere" } as const;

// The highest-severity open risks, the first things to look at.
function TopPriorities({ connectionId, overview, onOpenFinding, onOpenFindings }: { connectionId: string; overview: Overview; onOpenFinding: (id: string) => void; onOpenFindings: (filter: FindingsFilter) => void }) {
  const health = healthApi(connectionId);
  const filters = { statuses: ACTIVE_STATUSES, kind: "risk" as const, sort: "severity", direction: "desc" as const, limit: 5, offset: 0 };
  const top = useQuery({ queryKey: healthKeys.list(health.key, filters), queryFn: () => health.findings(remediationParams(filters)) });
  const rows = top.data?.rows ?? [];
  const notRun = overview.skipped.length;
  return (
    <Paper sx={{ p: 3, height: "100%" }}>
      <Typography variant="subtitle1">Top priorities</Typography>
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
        The most severe open risks.
      </Typography>
      {top.isLoading && <CircularProgress size={20} />}
      {top.isError && <Alert severity="error">{errorMessage(top.error)}</Alert>}
      {top.data && rows.length === 0 && (
        <Typography color="text.secondary" sx={{ py: 1 }}>
          No open risks among the checks that ran.
          {notRun > 0 ? ` ${notRun} check${notRun === 1 ? "" : "s"} could not run; see Coverage below.` : ""}
        </Typography>
      )}
      {rows.map((row, i) => (
        <Box key={row.id} onClick={() => onOpenFinding(row.id)} sx={{ display: "grid", gridTemplateColumns: "auto minmax(0, 1fr)", gap: 1.5, alignItems: "center", py: 1.25, borderTop: i === 0 ? "none" : "1px solid", borderColor: "divider", cursor: "pointer", "&:hover": { bgcolor: "action.hover" } }}>
          <SeverityBadge severity={row.severity} />
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="body2" fontWeight={600} sx={WRAP_ON_PHONE}>
              {row.title}
            </Typography>
            <Typography variant="caption" color="text.secondary" display="block" sx={WRAP_ON_PHONE}>
              {SECTION_LABEL[row.section]} · {row.componentLabel}
            </Typography>
          </Box>
        </Box>
      ))}
      {top.data && top.data.total > rows.length && (
        <Button size="small" sx={{ mt: 1 }} onClick={() => onOpenFindings({ kind: "risk" })}>
          View all {top.data.total} open risks
        </Button>
      )}
    </Paper>
  );
}

// What the last assessment added and removed. Shown only when there was an assessment before to compare with.
function SinceLastAssessment({ overview }: { overview: Overview }) {
  const { sync } = overview;
  const lines: Array<[string, number, "error" | "warning" | "success" | "default"]> = [
    ["New", sync.created, sync.created > 0 ? "error" : "default"],
    ["Reopened", sync.reopened, sync.reopened > 0 ? "warning" : "default"],
    ["Resolved", sync.resolved, sync.resolved > 0 ? "success" : "default"],
    ["Still open", sync.refreshed, "default"],
  ];
  return (
    <Paper sx={{ p: 3, height: "100%" }}>
      <Typography variant="subtitle1" gutterBottom>
        Since the last assessment
      </Typography>
      <Stack spacing={1}>
        {lines.map(([label, count, color]) => (
          <Stack key={label} direction="row" justifyContent="space-between" alignItems="center">
            <Typography variant="body2" color="text.secondary">
              {label}
            </Typography>
            <Chip size="small" label={count} color={color} variant={color === "default" ? "outlined" : "filled"} sx={{ minWidth: 40 }} />
          </Stack>
        ))}
      </Stack>
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1.5 }}>
        Findings of every kind, compared with the assessment before this one.
      </Typography>
    </Paper>
  );
}

function ScoreTrend({ points }: { points: TrendPoint[] }) {
  const last = points[points.length - 1];
  return (
    <Paper sx={{ p: 3, height: "100%" }}>
      <Typography variant="subtitle1" gutterBottom>
        Score over time
      </Typography>
      <ResponsiveContainer width="100%" height={180}>
        <LineChart data={points} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#E9EDF2" vertical={false} />
          <XAxis dataKey="at" tickFormatter={(v) => formatDate(v)} tick={{ fill: MUTED_TEXT, fontSize: 12 }} axisLine={{ stroke: "#D8DEE7" }} />
          <YAxis domain={[0, 100]} tick={{ fill: MUTED_TEXT, fontSize: 12 }} axisLine={false} tickLine={false} width={32} />
          <Tooltip content={<TrendTooltip />} />
          <Line type="monotone" dataKey="score" stroke={POSTURE_STYLE[last.status].color} strokeWidth={2.5} dot={{ r: 3 }} />
        </LineChart>
      </ResponsiveContainer>
    </Paper>
  );
}

type Props = {
  connectionId: string;
  // The latest scan, which the report is built from. Null before the first scan.
  scanId: string | null;
  onOpenFindings: (filter: FindingsFilter) => void;
  onOpenFinding: (id: string) => void;
  onOpenArea: (section: SectionKey) => void;
  onOpenMethodology: () => void;
};

export function DashboardPage({ connectionId, scanId, onOpenFindings, onOpenFinding, onOpenArea, onOpenMethodology }: Props) {
  const health = healthApi(connectionId);
  const overview = useOverview(health);
  const trend = useTrend(health);

  if (overview.isLoading) return <Typography sx={{ p: 4 }}>Loading...</Typography>;
  if (overview.isError || !overview.data) return <Box sx={{ p: 4 }}><Alert severity="error">{errorMessage(overview.error)}</Alert></Box>;

  const data = overview.data;
  const points = trend.data ?? [];
  const { posture } = data;

  const header = (
    <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", mb: 2, gap: 2, flexWrap: "wrap" }}>
      <Box>
        <Typography variant="h6">Overview</Typography>
        {data.assessed && (
          <Typography variant="caption" color="text.secondary">
            Assessed {relativeTime(data.assessedAt)}
            {data.scanAt ? `, from the scan of ${formatDate(data.scanAt)}` : ""}
          </Typography>
        )}
      </Box>
      <Stack direction="row" spacing={1}>
        <AssessButton api={health} />
        <ExportReportButton scanId={scanId} />
      </Stack>
    </Box>
  );

  if (!data.assessed) {
    return (
      <Box sx={{ p: 4 }}>
        {header}
        <Grid container spacing={3}>
          <Grid item xs={12} md={4}>
            <PostureCard overview={data} points={[]} onMethodology={onOpenMethodology} />
          </Grid>
          <Grid item xs={12} md={8}>
            <Paper sx={{ p: 3, height: "100%", display: "flex", flexDirection: "column", justifyContent: "center", gap: 1.5 }}>
              <Typography variant="subtitle1">Not assessed yet</Typography>
              <Typography color="text.secondary">
                An assessment checks the latest scan, and the org's live security settings and permissions, against Salesforce guidance. It runs automatically after every scan. You can also run one now without scanning.
              </Typography>
              <Box>
                <AssessButton api={health} label="Assess now" />
              </Box>
            </Paper>
          </Grid>
        </Grid>
      </Box>
    );
  }

  return (
    <Box sx={{ p: 4 }}>
      {header}
      <Grid container spacing={3}>
        <Grid item xs={12} md={4}>
          <PostureCard overview={data} points={points} onMethodology={onOpenMethodology} />
        </Grid>

        <Grid item xs={12} md={8}>
          <Paper sx={{ p: 3, minHeight: 320, display: "flex", flexDirection: "column", gap: 2 }}>
            <Typography variant="subtitle1">What needs attention</Typography>
            <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "repeat(3, 1fr)" }, gap: 1.5 }}>
              <CountTile label="Act now" value={posture.buckets.actNow} hint="Critical and high risks" color={SEVERITY_HEX.critical} onClick={() => onOpenFindings(BUCKET_FILTER.actNow)} />
              <CountTile label="Plan" value={posture.buckets.plan} hint="Medium and low risks" color={SEVERITY_HEX.medium} onClick={() => onOpenFindings(BUCKET_FILTER.plan)} />
              <CountTile label="Improve" value={posture.buckets.improve} hint="Housekeeping, not scored" color="#9AA5B5" onClick={() => onOpenFindings(BUCKET_FILTER.improve)} />
            </Box>
            <SeveritySplit open={posture.open} onOpen={(s) => onOpenFindings({ kind: "risk", severities: [s] })} />
          </Paper>
        </Grid>

        <Grid item xs={12} md={points.length >= 2 ? 8 : 12}>
          <TopPriorities connectionId={connectionId} overview={data} onOpenFinding={onOpenFinding} onOpenFindings={onOpenFindings} />
        </Grid>
        {points.length >= 2 && (
          <Grid item xs={12} md={4}>
            <SinceLastAssessment overview={data} />
          </Grid>
        )}

        {points.length >= 2 && (
          <Grid item xs={12}>
            <ScoreTrend points={points} />
          </Grid>
        )}

        <Grid item xs={12} sx={{ mt: 1 }}>
          <Typography variant="h6">Details</Typography>
        </Grid>

        <Grid item xs={12}>
          <Paper sx={{ p: 3 }}>
            <Typography variant="subtitle1">Areas</Typography>
            <Typography variant="caption" color="text.secondary" display="block">
              An area's status is its worst open risk, not an average.
            </Typography>
            <Box sx={{ mt: 0.5 }}>
              <AreaList areas={posture.areas} overview={data} onOpen={onOpenArea} />
            </Box>
          </Paper>
        </Grid>

        <Grid item xs={12} md={7}>
          <CoveragePanel overview={data} />
        </Grid>
        <Grid item xs={12} md={5}>
          <Paper sx={{ p: 3, height: "100%" }}>
            <Typography variant="subtitle1" gutterBottom>
              What was measured
            </Typography>
            {data.facts.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                Nothing could be measured yet.
              </Typography>
            ) : (
              <FactsGrid facts={data.facts} />
            )}
          </Paper>
        </Grid>
      </Grid>
    </Box>
  );
}
