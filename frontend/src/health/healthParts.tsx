import { Alert, Box, Button, Chip, CircularProgress, Divider, Link, Paper, Stack, Tooltip, Typography } from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "../explorer/nodeStyle";
import { useToast } from "../toast";
import type { AreaPosture, Fact, FindingKind, HealthApi, Overview, PostureStatus, SectionKey, Severity, TrendPoint } from "./healthApi";
import { POSTURE_STYLE, SECTION_LABEL, SEVERITY_STYLE, areaState, deltaText, formatDate, openRiskText, partialText, relativeTime, trendDelta } from "./healthFormat";
import { useOverview } from "./healthQueries";

// Presentational pieces shared by the Dashboard and Org Health. Everything shown arrives ready-made from the
// server; nothing here computes a score or a severity, which is what keeps the two screens from disagreeing.

// Text plus colour: the colour is never the only signal.
export function SeverityBadge({ severity }: { severity: Severity }) {
  const style = SEVERITY_STYLE[severity];
  return <Chip size="small" label={style.label} sx={{ bgcolor: style.bg, color: style.fg, fontWeight: 600 }} />;
}

// An improvement is not a threat, so it carries no severity colour: its level only orders the list.
export function FindingBadge({ kind, severity }: { kind: FindingKind; severity: Severity }) {
  return kind === "improvement" ? <Chip size="small" variant="outlined" label="Improvement" /> : <SeverityBadge severity={severity} />;
}

export function StatusPill({ status, size = "small" }: { status: PostureStatus; size?: "small" | "medium" }) {
  const style = POSTURE_STYLE[status];
  return (
    <Box sx={{ display: "inline-block", px: size === "small" ? 1.25 : 1.75, py: size === "small" ? 0.4 : 0.6, borderRadius: 999, fontSize: size === "small" ? 11.5 : 13, bgcolor: style.bg, color: style.fg, whiteSpace: "nowrap" }}>
      {style.label}
    </Box>
  );
}

const GAUGE_ARC = "M 20 110 A 80 80 0 0 1 180 110";
const GAUGE_ARC_LENGTH = Math.PI * 80;

// The posture score as the Tech Debt dashboard's semicircle. Not assessed yet: an empty track and a dash.
export function PostureGauge({ score, status }: { score: number | null; status: PostureStatus }) {
  const color = POSTURE_STYLE[status].color;
  return (
    <Box
      component="svg"
      viewBox="0 0 200 128"
      role="img"
      aria-label={score === null ? "Not assessed yet" : `Score ${score} out of 100, ${POSTURE_STYLE[status].label}`}
      sx={{ width: "100%", maxWidth: 230, overflow: "visible" }}
    >
      <path d={GAUGE_ARC} fill="none" stroke="#E9EDF2" strokeWidth={16} strokeLinecap="round" />
      {score !== null && <path d={GAUGE_ARC} fill="none" stroke={color} strokeWidth={16} strokeLinecap="round" strokeDasharray={`${(score / 100) * GAUGE_ARC_LENGTH} ${GAUGE_ARC_LENGTH}`} />}
      <text x="100" y="102" textAnchor="middle" fontFamily="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif" fontSize={46} fontWeight={500} fill="#11151B">
        {score === null ? "—" : score}
      </text>
    </Box>
  );
}

// The org's score and status. Dashboard and Org Health both render this from the same overview, so what one shows
// the other shows.
export function PostureCard({ overview, points, onMethodology }: { overview: Overview; points: TrendPoint[]; onMethodology?: () => void }) {
  const { posture, assessed } = overview;
  const delta = deltaText(trendDelta(points));
  return (
    <Paper sx={{ p: 3, height: "100%", minHeight: 320, display: "flex", flexDirection: "column" }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between">
        <Typography variant="subtitle1">Org health</Typography>
        {assessed && <StatusPill status={posture.status} />}
      </Stack>
      <Box sx={{ flexGrow: 1, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <PostureGauge score={assessed ? posture.score : null} status={posture.status} />
      </Box>
      <Typography variant="body2" color="text.secondary" sx={{ textAlign: "center", mt: -1 }}>
        {assessed ? `out of 100${delta ? ` · ${delta}` : ""}` : "Not assessed yet"}
      </Typography>
      {assessed && overview.rules.assessed < overview.rules.total && (
        <Typography variant="caption" sx={{ textAlign: "center", mt: 0.5, color: POSTURE_STYLE.warning.fg }}>
          Based on {overview.rules.assessed} of {overview.rules.total} checks
        </Typography>
      )}
      {assessed && posture.reason && (
        <Typography variant="body2" sx={{ textAlign: "center", mt: 1 }}>
          {posture.reason}
        </Typography>
      )}
      <Divider sx={{ mt: 2, mb: 1.5 }} />
      <Stack direction="row" justifyContent="space-between" alignItems="center">
        <Typography variant="caption" color="text.secondary">
          {overview.assessedAt ? `Assessed ${relativeTime(overview.assessedAt)}` : "Run a scan to assess"}
        </Typography>
        {onMethodology && (
          <Link component="button" variant="caption" onClick={onMethodology}>
            How this is calculated
          </Link>
        )}
      </Stack>
    </Paper>
  );
}

// A group count that opens the matching Findings list.
export function CountTile({ label, value, hint, color, onClick }: { label: string; value: number; hint: string; color: string; onClick?: () => void }) {
  return (
    <Box
      component={onClick ? "button" : "div"}
      onClick={onClick}
      sx={{ textAlign: "left", font: "inherit", color: "inherit", bgcolor: "background.paper", border: 1, borderColor: "divider", borderLeft: `4px solid ${color}`, borderRadius: 2, p: 1.5, cursor: onClick ? "pointer" : "default", "&:hover": onClick ? { borderColor: "primary.main", borderLeftColor: color } : undefined }}
    >
      <Typography variant="caption" color="text.secondary">
        {label}
      </Typography>
      <Typography variant="h5" sx={{ lineHeight: 1.2, fontWeight: 600 }}>
        {value}
      </Typography>
      <Typography variant="caption" color="text.secondary">
        {hint}
      </Typography>
    </Box>
  );
}

type AreaListProps = {
  areas: AreaPosture[];
  overview: Pick<Overview, "assessed" | "areaCoverage" | "skipped">;
  onOpen?: (section: SectionKey) => void;
};

// One row per area: its status (the worst open risk, not an average), the open risks by severity and how many
// improvements are waiting. An area nothing was assessed for says so, and what it needed, instead of showing
// "Healthy"; one only partly assessed says how many of its checks ran.
export function AreaList({ areas, overview, onOpen }: AreaListProps) {
  return (
    <Box>
      {areas.map((a, i) => {
        const state = areaState(overview, a.section);
        return (
          <Box
            key={a.section}
            onClick={onOpen ? () => onOpen(a.section) : undefined}
            sx={{ display: "grid", gridTemplateColumns: { xs: "1fr auto", md: "minmax(150px, 220px) 130px minmax(0, 1fr) auto" }, alignItems: "center", gap: 2, py: 1.5, borderTop: i === 0 ? "none" : "1px solid", borderColor: "divider", cursor: onOpen ? "pointer" : "default", "&:hover": onOpen ? { bgcolor: "action.hover" } : undefined }}
          >
            <Typography variant="body2" fontWeight={500}>
              {SECTION_LABEL[a.section]}
            </Typography>
            <Box>{state.none ? <Chip size="small" variant="outlined" label="Not assessed" /> : <StatusPill status={a.status} />}</Box>
            <Typography variant="body2" color="text.secondary" sx={{ display: { xs: "none", md: "block" } }}>
              {state.none ? `Needs ${state.needs.join(", ") || "a scan or a live read"}` : openRiskText(a.open)}
              {state.partial && (
                <Box component="span" sx={{ color: POSTURE_STYLE.warning.fg }}>
                  {` · ${partialText(state)}`}
                </Box>
              )}
            </Typography>
            <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: "nowrap" }}>
              {a.improvements > 0 ? `${a.improvements} improvement${a.improvements === 1 ? "" : "s"}` : ""}
            </Typography>
          </Box>
        );
      })}
    </Box>
  );
}

// What the assessment could and could not see. A check that could not run is never shown as passed.
export function CoveragePanel({ overview }: { overview: Overview }) {
  const missing = overview.skipped;
  const partial = overview.coverage.filter((c) => c.state === "partial");
  // Reported by what was actually read, not by the fact that an assessment ran.
  const liveRead = overview.coverage.some((c) => c.requirement.startsWith("live:") && c.state !== "missing");
  return (
    <Paper sx={{ p: 3 }}>
      <Typography variant="subtitle1" gutterBottom>
        Assessment coverage
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {overview.rules.assessed} of {overview.rules.total} checks ran.
        {overview.scanAt ? ` Code, automation and sharing come from the scan of ${formatDate(overview.scanAt)}.` : " No scan has been read yet."}
        {liveRead ? ` Live settings were read ${relativeTime(overview.assessedAt)}.` : " The org's live settings could not be read this time, so the checks that need them did not run."}
      </Typography>
      {missing.length > 0 && (
        <Stack spacing={0.75} sx={{ mt: 1.5 }}>
          <Typography variant="caption" color="text.secondary">
            NOT ASSESSED
          </Typography>
          {missing.map((m) => (
            <Typography key={m.ruleKey} variant="body2">
              <b>{m.title}</b>
              <Box component="span" color="text.secondary">
                {" "}
                · needs {m.missing.join(", ")}
              </Box>
            </Typography>
          ))}
        </Stack>
      )}
      {partial.length > 0 && (
        <Stack spacing={0.75} sx={{ mt: 1.5 }}>
          <Typography variant="caption" color="text.secondary">
            PARTLY READ
          </Typography>
          {partial.map((c) => (
            <Typography key={c.requirement} variant="body2">
              {c.label}
              {c.note ? <Box component="span" color="text.secondary"> · {c.note}</Box> : null}
            </Typography>
          ))}
        </Stack>
      )}
      {missing.length === 0 && partial.length === 0 && overview.assessed && (
        <Typography variant="body2" sx={{ mt: 1 }}>
          Everything this app checks was readable.
        </Typography>
      )}
    </Paper>
  );
}

export function FactsGrid({ facts }: { facts: Fact[] }) {
  if (facts.length === 0) return null;
  return (
    <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 1.5 }}>
      {facts.map((f) => (
        <Box key={f.label} sx={{ border: 1, borderColor: "divider", borderRadius: 2, p: 1.5, bgcolor: "background.paper" }}>
          <Typography variant="caption" color="text.secondary">
            {f.label}
          </Typography>
          <Typography variant="subtitle1" fontWeight={600}>
            {f.value}
          </Typography>
          {f.detail && (
            <Typography variant="caption" color="text.secondary">
              {f.detail}
            </Typography>
          )}
        </Box>
      ))}
    </Box>
  );
}

// Re-reads the org's live settings and re-applies every check to the latest scan.
// "Assess now" until the first assessment has run, "Re-assess" after. The label follows the shared overview, so
// every screen's button says the same thing.
export function AssessButton({ api, label }: { api: HealthApi; label?: string }) {
  const overview = useOverview(api);
  const text = label ?? (overview.data && !overview.data.assessed ? "Assess now" : "Re-assess");
  const client = useQueryClient();
  const notify = useToast();
  const run = useMutation({
    mutationFn: () => api.assess(),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: ["health"] });
      notify("Assessment updated");
    },
    onError: (e) => notify(errorMessage(e), "error"),
  });
  return (
    <Tooltip title="Reads the org's live settings now and re-applies every check to the latest scan. A new scan is not needed.">
      <span>
        <Button variant="outlined" size="small" disabled={run.isPending} onClick={() => run.mutate()}>
          {run.isPending ? <CircularProgress size={16} /> : text}
        </Button>
      </span>
    </Tooltip>
  );
}

export function ErrorNote({ error }: { error: unknown }) {
  return <Alert severity="error">{errorMessage(error)}</Alert>;
}
