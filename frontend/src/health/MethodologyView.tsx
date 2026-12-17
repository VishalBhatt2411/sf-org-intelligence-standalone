import { Alert, Box, Chip, CircularProgress, Link, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from "@mui/material";
import { errorMessage } from "../explorer/nodeStyle";
import type { HealthApi, Methodology, RuleInfo, SectionKey } from "./healthApi";
import { SECTION_LABEL, SEVERITY_STYLE } from "./healthFormat";
import { SeverityBadge } from "./healthParts";
import { useMethodology } from "./healthQueries";

function Rule({ rule, requirements }: { rule: RuleInfo; requirements: Record<string, string> }) {
  return (
    <Box sx={{ py: 1.75, borderTop: "1px solid", borderColor: "divider" }}>
      <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
        <Typography variant="subtitle2">{rule.title}</Typography>
        <Chip size="small" variant="outlined" label={rule.kind === "risk" ? "Risk" : "Improvement"} />
      </Stack>
      <Typography variant="body2" sx={{ mt: 0.5 }}>
        <b>Looks at:</b> {rule.checks}
      </Typography>
      <Typography variant="body2" sx={{ mt: 0.5 }}>
        <b>Why it matters:</b> {rule.why}
      </Typography>
      <Typography variant="body2" sx={{ mt: 0.5 }}>
        <b>Severity:</b> {rule.severity}
      </Typography>
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
        Needs: {rule.requires.map((r) => requirements[r] ?? r).join("; ")}
        {rule.reference ? (
          <>
            {" · "}
            <Link href={rule.reference} target="_blank" rel="noopener noreferrer">
              Salesforce guidance
            </Link>
          </>
        ) : null}
      </Typography>
    </Box>
  );
}

function Body({ m }: { m: Methodology }) {
  const sections = m.sections.map((s) => s.key as SectionKey);
  return (
    <Stack gap={2.5}>
      <Paper sx={{ p: 3 }}>
        <Typography variant="subtitle1" gutterBottom>
          How the score is worked out
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          The score and the status are one calculation over the stored findings. The Dashboard, Org Health and the report all use it, so they always agree.
        </Typography>
        <Box component="ol" sx={{ m: 0, pl: 3 }}>
          {m.score.rule.map((line) => (
            <Typography key={line} component="li" variant="body2" sx={{ mb: 0.5 }}>
              {line}
            </Typography>
          ))}
        </Box>
        <Table size="small" sx={{ mt: 2, maxWidth: 520 }}>
          <TableHead>
            <TableRow>
              <TableCell>Severity</TableCell>
              <TableCell align="right">Points deducted</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {m.severity.map((s) => (
              <TableRow key={s.level}>
                <TableCell>
                  <SeverityBadge severity={s.level} />
                </TableCell>
                <TableCell align="right">{m.score.points[s.level]}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <Typography variant="body2" sx={{ mt: 1.5 }}>
          Healthy is {m.score.bands.healthy} or more, Needs attention is {m.score.bands.needsAttention} to {m.score.bands.healthy - 1}, and At risk is below {m.score.bands.needsAttention}.
        </Typography>
      </Paper>

      <Paper sx={{ p: 3 }}>
        <Typography variant="subtitle1" gutterBottom>
          How severity is decided
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          A check never picks a severity. It states three facts, and the same table rates them, so two findings with the same facts always get the same severity. Each finding shows its three facts under “Why this severity”.
        </Typography>
        <Stack gap={1} sx={{ mb: 2 }}>
          {m.severity.map((s) => (
            <Stack key={s.level} direction="row" gap={1.5} alignItems="flex-start">
              <Box sx={{ minWidth: 76 }}>
                <Chip size="small" label={SEVERITY_STYLE[s.level].label} sx={{ bgcolor: SEVERITY_STYLE[s.level].bg, color: SEVERITY_STYLE[s.level].fg, fontWeight: 600 }} />
              </Box>
              <Typography variant="body2">{s.meaning}</Typography>
            </Stack>
          ))}
        </Stack>
        <Box component="ul" sx={{ m: 0, pl: 3 }}>
          {m.rubric.steps.map((line) => (
            <Typography key={line} component="li" variant="body2" sx={{ mb: 0.5 }}>
              {line}
            </Typography>
          ))}
        </Box>
        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "repeat(3, 1fr)" }, gap: 2, mt: 2 }}>
          {(["impact", "reach", "evidence"] as const).map((group) => (
            <Box key={group}>
              <Typography variant="overline" color="text.secondary">
                {group}
              </Typography>
              {Object.values(m.rubric[group]).map((text) => (
                <Typography key={text} variant="body2" sx={{ mb: 0.5 }}>
                  {text}
                </Typography>
              ))}
            </Box>
          ))}
        </Box>
        <Typography variant="overline" color="text.secondary" display="block" sx={{ mt: 2 }}>
          How the Dashboard groups findings
        </Typography>
        {m.groups.map((g) => (
          <Typography key={g.key} variant="body2" sx={{ mb: 0.5 }}>
            <b>{g.label}</b> · {g.meaning}
          </Typography>
        ))}
      </Paper>

      {sections.map((section) => {
        const rules = m.rules.filter((r) => r.section === section);
        return (
          <Paper key={section} sx={{ p: 3 }}>
            <Typography variant="subtitle1">{SECTION_LABEL[section]}</Typography>
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 0.5 }}>
              {m.sections.find((s) => s.key === section)?.blurb}
            </Typography>
            {rules.map((r) => (
              <Rule key={r.key} rule={r} requirements={m.requirements} />
            ))}
          </Paper>
        );
      })}

      <Paper sx={{ p: 3 }}>
        <Typography variant="subtitle1" gutterBottom>
          What this assessment cannot see
        </Typography>
        <Box component="ul" sx={{ m: 0, pl: 3 }}>
          {m.limits.map((line) => (
            <Typography key={line} component="li" variant="body2" sx={{ mb: 0.5 }}>
              {line}
            </Typography>
          ))}
        </Box>
      </Paper>
    </Stack>
  );
}

// Everything the assessment does, generated from the same rule list the code runs.
export function MethodologyView({ api }: { api: HealthApi }) {
  const methodology = useMethodology(api);
  if (methodology.isLoading) return <CircularProgress size={24} />;
  if (methodology.isError || !methodology.data) return <Alert severity="error">{errorMessage(methodology.error)}</Alert>;
  return <Body m={methodology.data} />;
}
