import { useMemo, useState } from "react";
import { Box, Stack, Tab, Tabs } from "@mui/material";
import { AreaView } from "./AreaView";
import { FindingDrawer } from "./FindingDrawer";
import { SECTION_KEYS, healthApi, type SectionKey } from "./healthApi";
import { POSTURE_STYLE, SECTION_LABEL, areaState, type FindingsFilter } from "./healthFormat";
import { AssessButton } from "./healthParts";
import { useOverview } from "./healthQueries";
import { MethodologyView } from "./MethodologyView";
import { OverviewView } from "./OverviewView";

export type HealthTab = "overview" | SectionKey | "methodology";

const TABS: Array<{ key: HealthTab; label: string }> = [
  { key: "overview", label: "Overview" },
  ...SECTION_KEYS.map((key) => ({ key, label: SECTION_LABEL[key] })),
  { key: "methodology", label: "Methodology" },
];

type Props = {
  connectionId: string;
  tab: HealthTab;
  onTabChange: (tab: HealthTab) => void;
  onOpenInExplorer: (nodeKey: string) => void;
  onOpenFindings: (filter: FindingsFilter) => void;
};

// Org Health: the posture, each area of the org in turn, and the methodology behind every number. It reads the
// same assessment as the Dashboard. A finding opened from any tab shows in the same drawer; "Open in Graph
// Explorer" hands the node key back to the app shell.
export function HealthPage({ connectionId, tab, onTabChange, onOpenInExplorer, onOpenFindings }: Props) {
  const api = useMemo(() => healthApi(connectionId), [connectionId]);
  const [findingId, setFindingId] = useState<string | null>(null);
  const overview = useOverview(api);
  // A dot shows an area's status (its worst open risk). An area nothing was assessed for gets none, and one only
  // partly assessed gets a hollow ring, since its status rests on some of its checks.
  const dot = (key: HealthTab): { color: string; hollow: boolean } | null => {
    const area = overview.data?.posture.areas.find((a) => a.section === key);
    if (!area || !overview.data) return null;
    const state = areaState(overview.data, area.section);
    return state.none ? null : { color: POSTURE_STYLE[area.status].color, hollow: state.partial };
  };

  return (
    <Box sx={{ p: { xs: 3, md: 4 } }}>
      <Stack gap={2}>
        <Stack direction="row" alignItems="center" justifyContent="space-between" gap={2}>
          <Tabs value={tab} onChange={(_, v: HealthTab) => onTabChange(v)} variant="scrollable" scrollButtons="auto" sx={{ minWidth: 0 }}>
            {TABS.map((t) => {
              const marker = dot(t.key);
              return (
                <Tab
                  key={t.key}
                  value={t.key}
                  label={
                    <Stack direction="row" gap={0.75} alignItems="center">
                      {marker && <Box component="span" aria-hidden sx={{ width: 8, height: 8, borderRadius: "50%", ...(marker.hollow ? { border: `2px solid ${marker.color}` } : { bgcolor: marker.color }), boxSizing: "border-box" }} />}
                      {t.label}
                    </Stack>
                  }
                />
              );
            })}
          </Tabs>
          <AssessButton api={api} />
        </Stack>

        {tab === "overview" && <OverviewView api={api} onOpenArea={onTabChange} onOpenMethodology={() => onTabChange("methodology")} />}
        {tab === "methodology" && <MethodologyView api={api} />}
        {tab !== "overview" && tab !== "methodology" && <AreaView key={tab} api={api} section={tab} onOpenFinding={setFindingId} onOpenFindings={onOpenFindings} />}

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
      </Stack>
    </Box>
  );
}
