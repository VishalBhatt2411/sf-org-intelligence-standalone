import { useState } from "react";
import { Alert, Box, Button, Checkbox, Chip, CircularProgress, FormControlLabel, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from "@mui/material";
import { useQuery } from "@tanstack/react-query";
import { errorMessage } from "../explorer/nodeStyle";
import { useToast } from "../toast";
import { FINDING_STATUSES, SECTION_KEYS, SEVERITIES, type FindingKind, type FindingStatus, type HealthApi, type RemediationFilters, type SectionKey, type Severity } from "./healthApi";
import { ACTIVE_STATUSES, DEFAULT_FILTERS, KIND_LABEL, SECTION_LABEL, SEVERITY_STYLE, STATUS_LABEL, firstDirection, pageRange, remediationParams } from "./healthFormat";
import { FindingsTable } from "./FindingsTable";

function toggle<T>(list: T[] | undefined, value: T): T[] {
  const current = list ?? [];
  return current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
}

function ChipFilter<T extends string>({ label, options, selected, text, onToggle }: { label: string; options: readonly T[]; selected: T[] | undefined; text: (v: T) => string; onToggle: (v: T) => void }) {
  return (
    <Stack direction="row" gap={0.75} alignItems="center" flexWrap="wrap">
      <Typography variant="caption" color="text.secondary" sx={{ minWidth: 64 }}>
        {label}
      </Typography>
      {options.map((o) => (
        <Chip key={o} size="small" label={text(o)} color={selected?.includes(o) ? "primary" : "default"} variant={selected?.includes(o) ? "filled" : "outlined"} onClick={() => onToggle(o)} />
      ))}
    </Stack>
  );
}

type Props = {
  api: HealthApi;
  onOpenFinding: (id: string) => void;
  // Where the list starts, from the Dashboard, an area or a search. The parent remounts the view to change it.
  initial?: RemediationFilters;
  // Hides the section chips on an area's own page, where the section is already fixed.
  lockedSections?: SectionKey[];
  title?: string;
};

// The one list of findings: risks and improvements apart, filtered, sorted and paged on the server, with the same
// counts the Dashboard shows. Opening a row shows it in the finding drawer, where it can be triaged.
export function RemediationView({ api, onOpenFinding, initial = DEFAULT_FILTERS, lockedSections, title = "Findings" }: Props) {
  const notify = useToast();
  const [filters, setFilters] = useState<RemediationFilters>(lockedSections ? { ...initial, sections: lockedSections } : initial);
  const [exporting, setExporting] = useState(false);

  // Changing any filter returns to the first page.
  const change = (patch: Partial<RemediationFilters>) => setFilters((f) => ({ ...f, offset: 0, ...patch }));

  const page = useQuery({ queryKey: ["health", "list", api.key, filters], queryFn: () => api.findings(remediationParams(filters)), placeholderData: (prev) => prev });
  const summary = useQuery({ queryKey: ["health", "overview", api.key], queryFn: () => api.overview() });

  const onSort = (key: string) => change({ sort: key, direction: filters.sort === key ? (filters.direction === "asc" ? "desc" : "asc") : firstDirection(key) });

  async function exportCsv() {
    setExporting(true);
    try {
      const response = await api.exportCsv(remediationParams(filters, { paged: false }));
      const url = URL.createObjectURL(response.data);
      const link = document.createElement("a");
      link.href = url;
      link.download = "org-health-findings.csv";
      link.click();
      URL.revokeObjectURL(url);
      if (response.headers["x-truncated"] === "true") notify(`Export holds the first ${response.headers["x-total-rows"]} rows; narrow the filters to get the rest.`, "warning");
    } catch (e) {
      notify(errorMessage(e), "error");
    } finally {
      setExporting(false);
    }
  }

  const counts = summary.data?.findings;
  const data = page.data;
  return (
    <Stack gap={2}>
      <Stack direction="row" gap={1} flexWrap="wrap" alignItems="center">
        <Typography variant="h6" sx={{ flex: 1 }}>
          {title}
        </Typography>
        <Button size="small" variant="outlined" onClick={exportCsv} disabled={exporting}>
          {exporting ? "Exporting…" : "Export CSV"}
        </Button>
      </Stack>

      <Stack direction="row" gap={1.5} flexWrap="wrap" alignItems="center">
        <ToggleButtonGroup size="small" exclusive value={filters.kind ?? "all"} onChange={(_, value: FindingKind | "all" | null) => value && change({ kind: value === "all" ? undefined : value })} aria-label="Type of finding">
          {(["risk", "improvement"] as const).map((k) => (
            <ToggleButton key={k} value={k} sx={{ textTransform: "none", px: 2 }}>
              {KIND_LABEL[k]}
              {counts ? ` · ${counts.activeByKind[k]}` : ""}
            </ToggleButton>
          ))}
          <ToggleButton value="all" sx={{ textTransform: "none", px: 2 }}>
            Both
          </ToggleButton>
        </ToggleButtonGroup>
        {counts && (
          <>
            <Chip size="small" label={`${counts.overdue} overdue`} color={counts.overdue ? "error" : "default"} variant="outlined" onClick={() => change({ overdue: !filters.overdue })} />
            <Chip size="small" label={`${counts.unassigned} unassigned`} variant="outlined" onClick={() => change({ owner: filters.owner === "unassigned" ? "" : "unassigned" })} />
            <Chip size="small" label={`${counts.riskExpiringSoon} risk expiring soon`} variant="outlined" onClick={() => change({ expiringRisk: !filters.expiringRisk })} />
          </>
        )}
      </Stack>
      {filters.kind === "improvement" && (
        <Typography variant="caption" color="text.secondary">
          Improvements are housekeeping and retired features. Nothing here is a threat today, and none of it lowers the score.
        </Typography>
      )}

      <Box sx={{ bgcolor: "background.paper", border: 1, borderColor: "divider", borderRadius: 2, p: 1.5 }}>
        <Stack gap={1}>
          <ChipFilter label="Status" options={FINDING_STATUSES} selected={filters.statuses} text={(s: FindingStatus) => STATUS_LABEL[s]} onToggle={(s) => change({ statuses: toggle(filters.statuses, s) })} />
          {filters.kind !== "improvement" && <ChipFilter label="Severity" options={SEVERITIES} selected={filters.severities} text={(s: Severity) => SEVERITY_STYLE[s].label} onToggle={(s) => change({ severities: toggle(filters.severities, s) })} />}
          {!lockedSections && <ChipFilter label="Area" options={SECTION_KEYS} selected={filters.sections} text={(s: SectionKey) => SECTION_LABEL[s]} onToggle={(s) => change({ sections: toggle(filters.sections, s) })} />}
          <Stack direction="row" gap={1.5} flexWrap="wrap" alignItems="center">
            <TextField size="small" label="Search" value={filters.search ?? ""} onChange={(e) => change({ search: e.target.value })} />
            <TextField size="small" label="Owner" value={filters.owner ?? ""} onChange={(e) => change({ owner: e.target.value })} helperText="A name, or “unassigned”" />
            <FormControlLabel control={<Checkbox size="small" checked={Boolean(filters.overdue)} onChange={(e) => change({ overdue: e.target.checked })} />} label="Overdue only" />
            <Button size="small" onClick={() => setFilters(lockedSections ? { ...DEFAULT_FILTERS, sections: lockedSections } : DEFAULT_FILTERS)}>
              Reset
            </Button>
          </Stack>
        </Stack>
      </Box>

      {page.isError && <Alert severity="error">{errorMessage(page.error)}</Alert>}
      {page.isLoading ? (
        <CircularProgress size={24} />
      ) : (
        <>
          <FindingsTable rows={data?.rows ?? []} onOpen={onOpenFinding} showSection={!lockedSections} sort={{ key: filters.sort, direction: filters.direction, onChange: onSort }} empty={summary.data && !summary.data.assessed ? "Nothing to show yet: the org has not been assessed. Run an assessment to see findings." : "No findings match these filters."} />
          {data && data.total > 0 && (
            <Stack direction="row" gap={1} alignItems="center" justifyContent="flex-end">
              <Typography variant="caption" color="text.secondary">
                {pageRange(data.total, data.limit, data.offset)}
              </Typography>
              <Button size="small" disabled={filters.offset === 0} onClick={() => setFilters((f) => ({ ...f, offset: Math.max(0, f.offset - f.limit) }))}>
                Previous
              </Button>
              <Button size="small" disabled={filters.offset + filters.limit >= data.total} onClick={() => setFilters((f) => ({ ...f, offset: f.offset + f.limit }))}>
                Next
              </Button>
            </Stack>
          )}
        </>
      )}
      <Typography variant="caption" color="text.secondary">
        Opens on {ACTIVE_STATUSES.map((s) => STATUS_LABEL[s].toLowerCase()).join(", ")} findings; clear the status chips to see resolved, accepted and false-positive ones.
      </Typography>
    </Stack>
  );
}
