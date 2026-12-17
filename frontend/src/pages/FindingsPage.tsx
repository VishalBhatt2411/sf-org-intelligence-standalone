import { useEffect, useMemo, useState } from "react";
import { Box, Typography } from "@mui/material";
import { FindingDrawer } from "../health/FindingDrawer";
import { healthApi } from "../health/healthApi";
import { filtersFrom, type FindingsFilter } from "../health/healthFormat";
import { RemediationView } from "../health/RemediationView";

export type { FindingsFilter };

// The one list of findings. Risks and improvements are separate views of the same stored findings the Dashboard
// counts, so every number on the Dashboard opens here as a filter and the totals match.
export function FindingsPage({
  connectionId,
  initialFilter,
  onOpenInExplorer,
}: {
  connectionId: string;
  initialFilter?: FindingsFilter;
  onOpenInExplorer: (nodeKey: string) => void;
}) {
  const api = useMemo(() => healthApi(connectionId), [connectionId]);
  const [findingId, setFindingId] = useState<string | null>(initialFilter?.findingId ?? null);
  // A finding picked from outside (the search box) while this page is already open.
  useEffect(() => {
    if (initialFilter?.findingId) setFindingId(initialFilter.findingId);
  }, [initialFilter]);
  // Starting a new search from outside (the Dashboard, the search box) rebuilds the list from that filter.
  const listKey = JSON.stringify({ ...initialFilter, findingId: undefined });
  return (
    <Box sx={{ p: { xs: 3, md: 4 } }}>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Everything the assessment found in the latest scan and the org's live settings. Risks are what could hurt; improvements are housekeeping. Open a finding to see the evidence, why it has its severity and how to fix it.
      </Typography>
      <RemediationView key={listKey} api={api} initial={filtersFrom(initialFilter)} onOpenFinding={setFindingId} />
      <FindingDrawer
        api={api}
        findingId={findingId}
        onClose={() => setFindingId(null)}
        onOpenFinding={setFindingId}
        onOpenInExplorer={(nodeKey) => {
          setFindingId(null);
          onOpenInExplorer(nodeKey);
        }}
      />
    </Box>
  );
}
