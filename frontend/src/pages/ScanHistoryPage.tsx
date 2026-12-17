import { useQuery } from "@tanstack/react-query";
import { Box, Paper, Typography, Chip } from "@mui/material";
import { api, Scan } from "../api/client";

const STATUS_COLOR: Record<string, "success" | "warning" | "error" | "default"> = {
  completed: "success",
  completed_with_errors: "warning",
  running: "warning",
  failed: "error",
};

export function ScanHistoryPage({
  connectionId,
  activeScanId,
  onViewScan,
}: {
  connectionId: string;
  activeScanId: string | null;
  onViewScan: (scanId: string) => void;
}) {
  const scans = useQuery({
    queryKey: ["scans", connectionId],
    queryFn: () => api.get<Scan[]>("/scans", { params: { connectionId } }).then((r) => r.data),
  });

  if (scans.isLoading) return <Typography sx={{ p: 4 }}>Loading...</Typography>;

  const rows = scans.data ?? [];

  return (
    <Box sx={{ p: 4 }}>
      <Paper sx={{ p: 3 }}>
        <Typography variant="subtitle1">Scan History</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          Open a scan to browse the components it found. The Dashboard, Findings and Org Health always show the latest assessment.
        </Typography>
        {rows.length === 0 ? (
          <Typography color="text.secondary" sx={{ py: 2 }}>
            No scans yet.
          </Typography>
        ) : (
          rows.map((scan, i) => {
            const isActive = scan.id === activeScanId;
            return (
              <Box
                key={scan.id}
                onClick={() => onViewScan(scan.id)}
                sx={{
                  display: "flex",
                  alignItems: "center",
                  gap: 2,
                  py: 1.5,
                  px: 1,
                  cursor: "pointer",
                  borderRadius: 1,
                  borderBottom: i === rows.length - 1 ? "none" : "1px solid",
                  borderColor: "divider",
                  bgcolor: isActive ? "action.selected" : "transparent",
                  "&:hover": { bgcolor: "action.hover" },
                }}
              >
                <Box sx={{ minWidth: 0, flexGrow: 1 }}>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                    {new Date(scan.startedAt).toLocaleString()}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {scan.finishedAt ? `Finished ${new Date(scan.finishedAt).toLocaleTimeString()}` : "In progress"}
                  </Typography>
                </Box>
                <Chip
                  size="small"
                  label={scan.status}
                  color={STATUS_COLOR[scan.status] ?? "default"}
                  sx={{ textTransform: "capitalize", minWidth: 90 }}
                />
              </Box>
            );
          })
        )}
      </Paper>
    </Box>
  );
}
